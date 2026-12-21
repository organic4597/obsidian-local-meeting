import hashlib,json,contextlib,sqlite3,sys,wave
from pathlib import Path
from stage_artifacts import StageArtifacts,digest_file,model_digest,session_lock
from quality import write_atomic

try:
    from .i18n import configure,is_supported,set_language,t
except ImportError:
    from i18n import configure,is_supported,set_language,t


def _diarization_turns(root,config):
    """Read saved diarization turns without launching the speaker model."""
    if config.get('diarizationEnabled',True) is False:
        return None,'local-energy'
    candidates=None
    try:
        ledger=json.loads((root/'postprocess-v1.json').read_text())
        artifact=(ledger.get('stages',{}).get('diarization') or {}).get('artifact')
        if isinstance(artifact,str) and artifact.startswith('postprocess/artifacts/') and '..' not in artifact.split('/'):
            path=(root/artifact).resolve()
            if path.is_relative_to(root):
                data=json.loads(path.read_text())
                event=data.get('event') if isinstance(data,dict) else None
                source=event if isinstance(event,dict) else data
                turns=source.get('turns') if isinstance(source,dict) else None
                if isinstance(turns,list):candidates=turns
    except (OSError,ValueError,TypeError,AttributeError):
        pass
    if candidates is None:
        try:
            saved=json.loads((root/'community-refinement.json').read_text())
            if isinstance(saved.get('turns'),list):candidates=saved['turns']
        except (OSError,ValueError,TypeError,AttributeError):
            candidates=None
    if candidates is None:
        return None,'unavailable'
    digest=hashlib.sha256(json.dumps(candidates,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    return candidates,digest


def _duration_ms(root):
    try:
        with wave.open(str(root/'recording.wav'),'rb') as audio:
            if (audio.getframerate(),audio.getnchannels(),audio.getsampwidth())!=(16000,1,2):
                return None
            return audio.getnframes()/16
    except (OSError,wave.Error):
        return None


def _missed_candidates(root,config,segments,meeting):
    """Locate uncovered speech after diarization (or local energy when diarization is off)."""
    if not config.get('retranscribeAfterStop'):
        return [],'disabled'
    duration=_duration_ms(root)
    if duration is None:
        return [],'no-recording'
    from missed_speech import detect_gaps,energy_intervals
    turns,digest=_diarization_turns(root,config)
    if config.get('diarizationEnabled',True) is False:
        try:
            intervals=energy_intervals(root/'recording.wav')
        except (OSError,ValueError):
            return [],'local-error'
        speech=[{'start':a,'end':b} for a,b in intervals]
        digest='local-energy'
    elif turns is None:
        return [],'no-turns'
    else:
        speech=turns
    additional=[]
    for gap in detect_gaps(segments,speech,meeting=meeting,duration_ms=duration):
        a,b=gap['start'],gap['end']
        neighbors=[s.get('text','') for s in segments if str(s.get('text','')).strip() and s.get('end',0)>=a-2000 and s.get('start',0)<=b+2000]
        additional.append({'id':gap['id'],'start':a,'end':b,'speaker':gap.get('speaker','unknown'),'reason':t('누락 의심 구간'),'neighbors':neighbors,'speechMs':gap['speechMs'],'ratio':gap['ratio'],'windowStart':gap['windowStart'],'windowEnd':gap['windowEnd']})
    return additional,digest


def run(root,args,emit,session=None,locked=False):
    root=Path(root).resolve();cfg=json.loads((root/'pipeline.json').read_text());source=json.loads((root/'transcript.json').read_text())
    language=cfg.get('language','ko')
    if not is_supported(language):language='ko'
    set_language(language)
    from retranscribe import reason,run as rescan
    requested=[]
    try:
        db=sqlite3.connect((root/'queue.sqlite').as_uri()+'?mode=ro',uri=True)
        try:
            row=db.execute("SELECT value FROM quality_meta WHERE key='suspectIds'").fetchone();requested=json.loads(row[0]) if row else []
        finally:db.close()
    except (OSError,sqlite3.Error):pass
    priority=set(requested)
    ids=[s['id'] for s in source['segments'] if s['id'] in priority or reason(s)]
    meeting_path=root/'meeting.json';meeting=None
    try:
        loaded=json.loads(meeting_path.read_text())
        if isinstance(loaded,dict):meeting=loaded
    except (OSError,ValueError):pass
    meeting_segments=meeting.get('segments') if meeting and isinstance(meeting.get('segments'),list) else []
    overlays={s['id']:s for s in meeting_segments if isinstance(s,dict) and isinstance(s.get('id'),str)}
    seen=set()
    segments=[]
    for item in source['segments']:
        ident=item.get('id')
        merged={**item,**overlays.get(ident,{})} if ident in overlays else item
        segments.append(merged);seen.add(ident)
    for item in meeting_segments:
        ident=item.get('id') if isinstance(item,dict) else None
        if isinstance(ident,str) and ident not in seen and isinstance(item.get('start'),(int,float)) and isinstance(item.get('end'),(int,float)):
            segments.append(item);seen.add(ident)
    additional,missed_key=_missed_candidates(root,cfg,segments,meeting)
    def work(out,previous):
        nonlocal session
        if not ids and not additional:return {'items':{},'pending':[],'candidateFile':None}
        if previous:
            write_atomic(out/'retranscription.json',{k:v for k,v in previous.items() if k!='candidateFile'})
        remaining=[ident for ident in ids if not previous or ident not in previous.get('items',{}) or ident in previous.get('pending',[])]
        remaining_additional=[item for item in additional if not previous or item['id'] not in previous.get('items',{}) or item['id'] in previous.get('pending',[])]
        if not remaining and not remaining_additional:
            data=json.loads((out/'retranscription.json').read_text()) if (out/'retranscription.json').exists() else {'items':{},'pending':[]}
        else:
            if session is None:
                with contextlib.redirect_stdout(sys.stderr):
                    from asr_backend import load_asr_backend
                    session=load_asr_backend(args.model,transcript_mode=cfg.get('transcriptMode','clean'))
            context=''
            kwargs={'ids':remaining,'output_root':out}
            if remaining_additional:kwargs['additional']=remaining_additional
            if priority:kwargs['priority_ids']=priority
            if language!='ko':kwargs['language']=language
            data=rescan(root,session,context,**kwargs)
        data['candidateFile']=str((out/'retranscription.json').relative_to(root));return data
    def execute():
        stages=StageArtifacts(root,emit)
        try:model=model_digest(args.model)
        except Exception as e:
            stages.event('rescan',hashlib.sha256(str(args.model).encode()).hexdigest(),'failed',message=str(e));raise
        return stages.run(
            'rescan',
            {'source':digest_file(root/'transcript.json'),'audio':digest_file(root/'recording.wav'),'ids':ids,'additional':[item['id'] for item in additional],'dictionary':cfg.get('dictionary',{}),'model':model,'meeting':digest_file(meeting_path) if meeting_path.exists() else None,'missed':missed_key},
            work,
            lambda x:not x.get('pending'),
            incomplete_message=lambda x:t('재전사 후보 {completed}건 완료 · 남은 {pending}건 (이어서 처리로 계속)',completed=len(x.get('items',{})),pending=len(x.get('pending',[]))),
        )
    if locked:return execute()
    with session_lock(root):return execute()
