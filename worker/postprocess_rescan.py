import json,contextlib,sys
from pathlib import Path
from stage_artifacts import StageArtifacts,digest_file,model_digest,session_lock

try:
    from .i18n import is_supported,set_language,t
except ImportError:
    from i18n import is_supported,set_language,t

def run(root,args,emit,session=None,locked=False):
    root=Path(root).resolve();cfg=json.loads((root/'pipeline.json').read_text());source=json.loads((root/'transcript.json').read_text())
    language=cfg.get('language','ko')
    if not is_supported(language):language='ko'
    set_language(language)
    from retranscribe import reason,run as rescan
    requested=[]
    try:
        import sqlite3
        db=sqlite3.connect((root/'queue.sqlite').as_uri()+'?mode=ro',uri=True)
        try:
            row=db.execute("SELECT value FROM quality_meta WHERE key='suspectIds'").fetchone();requested=json.loads(row[0]) if row else []
        finally:db.close()
    except (OSError,sqlite3.Error):pass
    ids=[s['id'] for s in source['segments'] if s['id'] in requested or reason(s)]
    def work(out,previous):
        nonlocal session
        if not ids:return {'items':{},'pending':[],'candidateFile':None}
        if session is None:
            with contextlib.redirect_stdout(sys.stderr):
                from asr_backend import load_asr_backend
                session=load_asr_backend(args.model,transcript_mode=cfg.get('transcriptMode','clean'))
        context=''
        if previous:from quality import write_atomic;write_atomic(out/'retranscription.json',{k:v for k,v in previous.items() if k!='candidateFile'})
        remaining=[id for id in ids if not previous or id not in previous.get('items',{}) or id in previous.get('pending',[])]
        data=rescan(root,session,context,ids=remaining,output_root=out) if language=='ko' else rescan(root,session,context,ids=remaining,output_root=out,language=language)
        data['candidateFile']=str((out/'retranscription.json').relative_to(root));return data
    def execute():
        stages=StageArtifacts(root,emit)
        try:model=model_digest(args.model)
        except Exception as e:
            import hashlib
            stages.event('rescan',hashlib.sha256(str(args.model).encode()).hexdigest(),'failed',message=str(e));raise
        return stages.run(
            'rescan',
            {'source':digest_file(root/'transcript.json'),'audio':digest_file(root/'recording.wav'),'ids':ids,'dictionary':cfg.get('dictionary',{}),'model':model},
            work,
            lambda x:not x.get('pending'),
            incomplete_message=lambda x:t('재전사 후보 {completed}건 완료 · 남은 {pending}건 (이어서 처리로 계속)',completed=len(x.get('items',{})),pending=len(x.get('pending',[]))),
        )
    if locked:return execute()
    with session_lock(root):return execute()
