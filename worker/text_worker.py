"""Local STT with optional isolated rolling Community-1 and full offline refinement."""
import contextlib,hashlib,json,math,queue,resource,sys,threading,time,gc
from pathlib import Path
from capture import Capture
from endpoints import PauseHistory
from quality import RevisionStore,write_atomic
from dictionary import snapshot,validate_term,postprocess
from store import Store

try:
    from .i18n import configure,is_supported,language_code,locale_directories,set_language,t
    from .timing import monotonic_ms
except ImportError:
    from i18n import configure,is_supported,language_code,locale_directories,set_language,t
    from timing import monotonic_ms

def committed_cursor(saved,cursor):
    return max(float(cursor),max((s['end']/1000 for s in saved if s.get('textState')=='stable'),default=0))

def source_cursors(saved,fallback=0):
    cursors={'microphone':float(fallback),'system':float(fallback)}
    seen=False
    for s in saved:
        source=s.get('source')
        if source in cursors:
            seen=True
            if s.get('textState')=='stable':
                cursors[source]=max(cursors[source],s.get('end',0)/1000)
    if not seen:return {name:float(fallback) for name in cursors}
    return cursors

def microphone_asr_audio(pcm):
    import numpy as np
    # Quiet built-in microphones can sit far below system audio. Soft-limit gain
    # improves ASR without clipping peaks or changing the saved source WAV.
    return np.tanh(np.asarray(pcm,dtype=np.float32)*4.0).astype(np.float32)

def live_speakers_enabled(config,*,done,resume,input_wav,realtime):
    if config.get('sourceSeparated') is True:return False
    return bool(config.get('diarizationEnabled',True) is not False and config.get('liveSpeakers') and not done and not resume and (not input_wav or realtime))

def parse_app_pids(value):
    if value is None:return None
    if not isinstance(value,str):raise ValueError(t('선택한 앱의 프로세스 정보가 올바르지 않습니다.'))
    parts=value.split(',')
    if not parts or len(parts)>64:raise ValueError(t('선택한 앱의 프로세스가 너무 많습니다.'))
    pids=[]
    for part in parts:
        token=part.strip()
        if not token or not token.isascii() or not token.isdigit():raise ValueError(t('선택한 앱의 프로세스 정보가 올바르지 않습니다.'))
        pid=int(token)
        if pid<=0 or pid>2147483647:raise ValueError(t('선택한 앱의 프로세스 정보가 올바르지 않습니다.'))
        if pid not in pids:pids.append(pid)
    if not pids:raise ValueError(t('선택한 앱의 프로세스 정보가 올바르지 않습니다.'))
    return pids

def run(args,emit):
    origin=monotonic_ms();phases={'startedMs':0.0,'recordingStartMs':None,'firstVoicedMs':None,'firstVoicedAudioMs':None,'modelReadyMs':None,'stoppedMs':None}
    locale_dirs=getattr(args,'locale_dir',None)
    if locale_dirs:configure(locale_dirs)
    root=Path(args.session).resolve();store=Store(root);store.recover();revisions=RevisionStore(store)
    config_path=root/'pipeline.json';config=json.loads(config_path.read_text())
    language=config.get('language','ko')
    if not is_supported(language):language='ko'
    set_language(language)
    asr_language=language_code(language)
    dictionary=config.get('dictionary',snapshot([]));dictionary=snapshot([validate_term(t) for t in dictionary.get('terms',[])],dictionary.get('project',''),root.name,dictionary.get('enabled',True))
    transcript_mode=config.get('transcriptMode','clean')
    if transcript_mode not in ('clean','verbatim'):transcript_mode='clean'
    config={**config,'workflow':'text-then-community','geometry':{'silenceSeconds':.9,'maxPhraseSeconds':20,'quietDbfs':-50},'asrGuardVersion':1,'dictionaryPromptHints':False,'transcriptMode':transcript_mode,'asrModel':Path(args.model).name,'sourceHash':hashlib.sha256(Path(__file__).read_bytes()).hexdigest()};write_atomic(config_path,config)
    if args.resume:
        from recording import ensure_recording
        ensure_recording(root)
    emit({'type':'hello','session':root.name,'protocol':2,'features':['dictionary','revisions','ack','text-only','community-after-stop']})
    emit({'type':'postprocess_stage','session':root.name,'stage':'asr','inputKey':hashlib.sha256(config_path.read_bytes()).hexdigest(),'status':'running'})
    for s in revisions.all():emit({'type':'segment','session':root.name,'segment':s})
    saved=revisions.all();rows=store.rows();done=args.resume and bool(rows) and not store.status()['pending'] and all(s.get('textState')=='stable' for s in saved) and revisions.get('cursor',0)>=max(r[3] for r in rows)/1000
    streaming=bool(config.get('streamingSTT'));phrase=None;last_labels=0.
    audio=queue.Queue();inbox=queue.Queue()
    if getattr(args,'system_audio_helper',None) and not args.resume and not args.input_wav:
        from system_capture import SystemCapture
        app_pids=parse_app_pids(getattr(args,'system_audio_pids',None))
        cap=SystemCapture(root,audio.put,helper=args.system_audio_helper,app_pids=app_pids,app_pid=getattr(args,'system_audio_pid',None),watch_app_pid=getattr(args,'system_audio_watch_app_pid',None),device=args.device,seconds=1 if streaming else args.chunk_seconds,locale_dir=locale_directories(),language=language)
    else:cap=Capture(root,audio.put,device=args.device,seconds=1 if streaming else args.chunk_seconds)
    source_streams=config.get('sourceSeparated') is True and bool(getattr(args,'system_audio_helper',None)) and not args.resume and not args.input_wav
    hints=None if source_streams else PauseHistory(root);streams=None
    realtime=getattr(args,'realtime_input',False);stopped=args.resume or bool(args.input_wav) and not realtime;session=None;failed=False;times=[];arrivals={};fed=set();cursor=committed_cursor(saved,revisions.get('cursor',0));pending_dictionary=None;live=None
    available=max((r[3]/1000 for r in rows),default=0)
    diarization_enabled=config.get('diarizationEnabled',True) is not False
    if live_speakers_enabled(config,done=done,resume=args.resume,input_wav=args.input_wav,realtime=realtime):
        from live_speakers import LiveSpeakers
        try:live=LiveSpeakers(args,root,language=language)
        except (OSError,ValueError):emit({'type':'status',**store.status(),'state':t('화자 분석 준비 실패 · 텍스트 전사 계속')})
    def commands():
        for line in sys.stdin:
            try:
                if len(line)>1_000_000:raise ValueError(t('너무 큰 명령'))
                c=json.loads(line)
                if c.get('type') not in ('stop','retry','dictionary','ack','resend','suspect'):raise ValueError(t('지원하지 않는 명령'))
                if c['type']=='stop':
                    try:cap.stop()
                    finally:inbox.put(c)
                else:inbox.put(c)
            except Exception:emit({'type':'error','message':t('워커 명령을 읽지 못했습니다.')})
        try:cap.stop()
        except Exception:pass
        finally:inbox.put({'type':'stop'})
    try:
        if not done:
            phases['recordingStartMs']=round(monotonic_ms()-origin,2)
            if args.input_wav and realtime:
                def replay():
                    try:cap.import_wav(args.input_wav,realtime=True)
                    except Exception as e:cap.error=str(e);cap.finished.set()
                cap.thread=threading.Thread(target=replay,daemon=True);cap.thread.start()
            elif args.input_wav:cap.import_wav(args.input_wav)
            elif not stopped:cap.start()
            threading.Thread(target=commands,daemon=True).start()
            def clocks():
                previous=None
                while not cap.finished.is_set():
                    d=cap.diagnostics
                    if d.get('captureWallTimeMs') and d.get('samples')!=previous:
                        previous=d['samples'];emit({'type':'capture_clock','session':root.name,'samples':d['samples'],'rate':d['sampleRate'],'wallTimeMs':d['captureWallTimeMs']})
                    cap.finished.wait(.5)
            threading.Thread(target=clocks,daemon=True).start()
            emit({'type':'status',**store.status(),'state':t('STT 모델 로딩 중 / 오디오 저장 중'),'diagnostics':cap.diagnostics})
            with contextlib.redirect_stdout(sys.stderr):
                from asr_backend import load_asr_backend
                session=load_asr_backend(str(Path(args.model).resolve()),transcript_mode=transcript_mode)
            phases['modelReadyMs']=round(monotonic_ms()-origin,2)
            config={**config,'asrModelType':session.model_type,'nativeWordTimestamps':session.supports_native_word_timestamps};write_atomic(config_path,config)
            from pcm import read_pcm,slice_recording
            from source_audio import read_source_pcm,source_frames
            context=''
            if streaming and not session.supports_streaming:raise RuntimeError(t('설치된 STT 라이브러리에 스트리밍 API가 없습니다. 실행 환경을 업데이트해 주세요.'))
            if source_streams:
                cursors=source_cursors(saved,0)
                streams={name:{'cursor':cursors[name],'phrase':None,'prefix':'m_' if name=='microphone' else 's_','hints':PauseHistory(root,'pause-hints-'+name+'.u8'),'quiet_dbfs':None if name=='microphone' else -50,'speech_band':name=='microphone'} for name in ('microphone','system')}
            emit({'type':'ready','session':root.name})
            while True:
                while not inbox.empty():
                    c=inbox.get()
                    if c['type']=='stop':cap.stop();stopped=True
                    elif c['type']=='ack':
                        if isinstance(c.get('id'),str) and isinstance(c.get('revision'),int) and c['revision']>0:revisions.ack(c['id'],c['revision'])
                    elif c['type']=='suspect':
                        ids=revisions.get('suspectIds',[]);ident=c.get('id');
                        if isinstance(ident,str):revisions.set('suspectIds',list(dict.fromkeys([*ids,ident]))[-500:])
                    elif c['type']=='resend':
                        for s in revisions.all():emit({'type':'segment','session':root.name,'segment':s})
                    elif c['type']=='retry':
                        failed=False;phrase=None;store.retry()
                        if streams:
                            for state in streams.values():state['phrase']=None
                    elif c['type']=='dictionary':
                        d=c['snapshot'];pending_dictionary=(snapshot([validate_term(t) for t in d.get('terms',[])],d.get('project',''),root.name,d.get('enabled',True)),available)
                if cap.stop_event.is_set() and not stopped:cap.stop();stopped=True
                if realtime and cap.finished.is_set():
                    if cap.error:raise RuntimeError(cap.error)
                    stopped=True
                while not audio.empty():
                    item=audio.get();store.add(item['path'],item['start'],item['end']);arrivals[item['path']]=monotonic_ms();available=max(available,item['end']/1000)
                rows=store.pending_rows()
                if rows:
                    available=max(available,rows[-1][3]/1000)
                fed.intersection_update(r[1] for r in rows)
                if source_streams:
                    for r in rows:
                        if r[1] not in fed:
                            if any(source_frames(root,name)<round(r[3]/1000*16000) for name in streams):continue
                            for name,state in streams.items():
                                chunk=read_source_pcm(root,name,r[2]/1000,r[3]/1000)
                                state['hints'].add(chunk,r[2]/1000,quiet_dbfs=state['quiet_dbfs'],speech_band=state['speech_band'])
                                if phases['firstVoicedMs'] is None:
                                    from asr_guard import audible
                                    if audible(chunk):phases['firstVoicedMs']=round(monotonic_ms()-origin,2);phases['firstVoicedAudioMs']=round(r[2],2)
                            fed.add(r[1])
                    horizon=min(available,min(source_frames(root,name) for name in streams)/16000)
                    did_work=False
                    for name,state in streams.items():
                        if failed:break
                        while not failed and state['cursor']<horizon-.02:
                            plan=state['hints'].plan(state['cursor'],horizon,stopped)
                            if not plan:break
                            a,b,consumed,closed=plan
                            if not closed and not streaming:break
                            if max(consumed,b)<=state['cursor']+1e-6:break
                            if pending_dictionary and a>=pending_dictionary[1]-.01:
                                dictionary=pending_dictionary[0];pending_dictionary=None;context='';config['dictionary']=dictionary;write_atomic(config_path,config);write_atomic(root/'dictionary-snapshot.json',dictionary);emit({'type':'config_applied','session':root.name,'revision':dictionary['revision'],'afterSample':round(a*16000)})
                            if b-a>=.18:
                                began=time.monotonic();wait_started=min((arrivals.get(r[1],began*1000) for r in rows if r[2]/1000<b and r[3]/1000>a),default=began*1000)
                                try:
                                    from asr_guard import audible
                                    chunk=read_source_pcm(root,name,a,b)
                                    if state['phrase'] is None and not audible(chunk):
                                        state['cursor']=max(consumed,b);did_work=True;continue
                                    native_words=[];phrase=state['phrase']
                                    if streaming:
                                        from streaming_phrase import GrowingPhrase
                                        if phrase is None:
                                            phrase=GrowingPhrase(session,a,transcript_mode=transcript_mode,language=language,scheduler=config.get('previewScheduler','p1'))
                                            state['phrase']=phrase
                                        a=phrase.start
                                        target=phrase.target(b,closed)
                                        if target is None:break
                                        with contextlib.redirect_stdout(sys.stderr):
                                            if target>phrase.until+1e-5:
                                                part=read_source_pcm(root,name,phrase.until,target)
                                                if name=='microphone':part=microphone_asr_audio(part)
                                                if closed:phrase.append(part,target)
                                                else:raw=phrase.feed(part,target)
                                            else:raw=phrase.last_text
                                            if closed:
                                                raw=phrase.finish();native_words=list(getattr(phrase,'last_words',[]) or [])
                                        b=target
                                    else:
                                        pcm=read_source_pcm(root,name,a,b)
                                        if name=='microphone':pcm=microphone_asr_audio(pcm)
                                        with contextlib.redirect_stdout(sys.stderr):
                                            result=session.transcribe((pcm,16000),language=asr_language,context=context,max_new_tokens=min(512,max(24,math.ceil((b-a)*40))),word_timestamps=bool(closed and session.supports_native_word_timestamps),transcript_mode=transcript_mode)
                                        raw=result.text.strip();native_words=list(getattr(result,'words',[]) or [])
                                    from asr_guard import audible,hint_echo
                                    rejected='dictionary-echo' if hint_echo(raw,dictionary) else 'near-silence' if not audible(read_source_pcm(root,name,a,b)) else ''
                                    suppressed=raw if rejected else ''
                                    if rejected:raw='';native_words=[]
                                    text,changes=postprocess(raw,dictionary)
                                    seg_id=f"{state['prefix']}{round(a*16000):012d}"
                                    entry={'source':name,'seconds':round(b-a,3),'processingSeconds':round(monotonic_ms()/1000-began,4),'provisional':not closed,'kind':'provisional' if not closed else 'final','utteranceId':seg_id,'audioStartMs':round(a*1000),'audioEndMs':round(b*1000),'waitMs':round(max(0.0,began*1000-wait_started),2),'startedMs':round(began*1000-origin,2),'finishedMs':round(monotonic_ms()-origin,2)}
                                    times.append(entry)
                                    alignment=None
                                    if closed and session.supports_native_word_timestamps and text.strip():
                                        from post_alignment import offsets as map_word_offsets
                                        try:
                                            mapped=map_word_offsets(text,native_words,round(a*1000),round(b*1000)) if native_words else []
                                            alignment={'text':text,'words':mapped} if mapped else {'text':text,'words':[],'reviewRequired':True}
                                        except ValueError:
                                            alignment={'text':text,'words':[],'reviewRequired':True}
                                    segment={'id':seg_id,'start':round(a*1000),'end':round(b*1000),'text':text,'rawText':raw,'speaker':'pending','speakerState':'unknown','source':name,'reviewReasons':[],'asrSuppression':rejected,'suppressedRawText':suppressed,'streamRewrites':phrase.rewrites if phrase else 0,'textState':'stable' if closed else 'provisional','dictionaryRevision':dictionary['revision'],'suggestions':changes}
                                    known=revisions.db.execute('SELECT 1 FROM utterances WHERE id=?',(seg_id,)).fetchone()
                                    value=revisions.put(segment,alignment) if text.strip() or known else None
                                    if closed:entry['savedMs']=round(monotonic_ms()-origin,2)
                                    if value:emit({'type':'segment','session':root.name,'segment':value})
                                    if not closed:did_work=True;continue
                                    state['phrase']=None
                                except Exception as e:failed=True;emit({'type':'error','message':t('전사 실패. 원음은 보존됩니다: {error}',error=e)});break
                            state['cursor']=max(consumed,b);did_work=True
                    if not failed:
                        min_cursor=min(s['cursor'] for s in streams.values())
                        if rows and rows[0][3]<=min_cursor*1000+.001:
                            store.complete_through(min_cursor*1000+.001)
                        if stopped:
                            for state in streams.values():
                                if 0<horizon-state['cursor']<=.02:state['cursor']=horizon
                            min_cursor=min(s['cursor'] for s in streams.values())
                        revisions.set('cursor',min_cursor)
                        revisions.set('sourceCursors',{name:s['cursor'] for name,s in streams.items()})
                        if stopped:store.complete_through(horizon*1000+1)
                    emit({'type':'status',**store.status(),'state':t('남은 텍스트 전사 중') if stopped else t('녹음 중 · 텍스트 전사'),'pendingAudioSeconds':round(max(0,horizon-min(s['cursor'] for s in streams.values())),2),'diagnostics':{**cap.diagnostics,'updatePolicy':'streaming-1s' if streaming else 'endpoint-only','diarizationRealtime':False,'sourceTracks':list(streams)}})
                    if stopped and (failed or all(s['cursor']>=horizon-.02 for s in streams.values())):break
                    if stopped and not did_work:raise RuntimeError(t('남은 전사 범위를 확인하지 못했습니다. 원음을 보존합니다.'))
                    if not did_work:
                        try:inbox.put(inbox.get(timeout=.2))
                        except queue.Empty:pass
                    continue
                for r in rows:
                    if r[1] not in fed:
                        chunk=read_pcm(root/r[1]);hints.add(chunk,r[2]/1000);fed.add(r[1])
                        if phases['firstVoicedMs'] is None:
                            from asr_guard import audible
                            if audible(chunk):phases['firstVoicedMs']=round(monotonic_ms()-origin,2);phases['firstVoicedAudioMs']=round(r[2],2)
                did_work=False;turns=[];horizon=available
                if live:
                    live.update(available);processed,turns,live_error=live.snapshot()
                    if processed>last_labels and turns:
                        from streaming_phrase import relabel_recent
                        relabel_recent(revisions,turns,processed,emit,root.name);last_labels=processed
                while not failed and cursor<horizon-.02:
                    plan=hints.plan(cursor,horizon,stopped)
                    if not streaming and live and turns:
                        from live_speakers import change_boundary
                        boundary=change_boundary(turns,round(cursor*1000),round(horizon*1000))
                        if boundary is not None and (not plan or boundary/1000<plan[1]):plan=(cursor,boundary/1000,boundary/1000,True)
                    if not plan:break
                    a,b,consumed,closed=plan
                    if not closed and not streaming:break
                    if max(consumed,b)<=cursor+1e-6:break
                    if pending_dictionary and a>=pending_dictionary[1]-.01:
                        dictionary=pending_dictionary[0];pending_dictionary=None;context='';config['dictionary']=dictionary;write_atomic(config_path,config);write_atomic(root/'dictionary-snapshot.json',dictionary);emit({'type':'config_applied','session':root.name,'revision':dictionary['revision'],'afterSample':round(a*16000)})
                    if b-a>=.18:
                        began=time.monotonic();wait_started=min((arrivals.get(r[1],began*1000) for r in rows if r[2]/1000<b and r[3]/1000>a),default=began*1000)
                        try:
                            from asr_guard import audible
                            if phrase is None and not audible(slice_recording(root,rows,a,b)):
                                cursor=max(consumed,b);revisions.set('cursor',cursor);did_work=True;continue
                            native_words=[]
                            if streaming:
                                from streaming_phrase import GrowingPhrase
                                if phrase is None:
                                    phrase=GrowingPhrase(session,a,transcript_mode=transcript_mode,language=language,scheduler=config.get('previewScheduler','p1'))
                                a=phrase.start
                                target=phrase.target(b,closed)
                                if target is None:break
                                with contextlib.redirect_stdout(sys.stderr):
                                    if target>phrase.until+1e-5:
                                        part=slice_recording(root,rows,phrase.until,target)
                                        if closed:
                                            phrase.append(part,target)
                                        else:
                                            raw=phrase.feed(part,target)
                                    else:
                                        raw=phrase.last_text
                                    if closed:
                                        raw=phrase.finish()
                                        native_words=list(getattr(phrase,'last_words',[]) or [])
                                b=target
                            else:
                                pcm=slice_recording(root,rows,a,b)
                                with contextlib.redirect_stdout(sys.stderr):
                                    result=session.transcribe((pcm,16000),language=asr_language,context=context,max_new_tokens=min(512,max(24,math.ceil((b-a)*40))),word_timestamps=bool(closed and session.supports_native_word_timestamps),transcript_mode=transcript_mode)
                                raw=result.text.strip()
                                native_words=list(getattr(result,'words',[]) or [])
                            from asr_guard import audible,hint_echo
                            rejected='dictionary-echo' if hint_echo(raw,dictionary) else 'near-silence' if not audible(slice_recording(root,rows,a,b)) else ''
                            suppressed=raw if rejected else ''
                            if rejected:raw='';native_words=[]
                            text,changes=postprocess(raw,dictionary)
                            seg_id=f'u_{round(a*16000):012d}'
                            entry={'seconds':round(b-a,3),'processingSeconds':round(monotonic_ms()/1000-(began),4),'provisional':not closed,'kind':'provisional' if not closed else 'final','utteranceId':seg_id,'audioStartMs':round(a*1000),'audioEndMs':round(b*1000),'waitMs':round(max(0.0,began*1000-wait_started),2),'startedMs':round(began*1000-origin,2),'finishedMs':round(monotonic_ms()-origin,2)}
                            times.append(entry)
                            speaker='pending'
                            if live and turns:
                                from live_speakers import speaker_at
                                speaker=speaker_at(turns,round(a*1000),round(b*1000))
                            alignment=None
                            if closed and session.supports_native_word_timestamps and text.strip():
                                from post_alignment import offsets as map_word_offsets
                                try:
                                    mapped=map_word_offsets(text,native_words,round(a*1000),round(b*1000)) if native_words else []
                                    alignment={'text':text,'words':mapped} if mapped else {'text':text,'words':[],'reviewRequired':True}
                                except ValueError:
                                    alignment={'text':text,'words':[],'reviewRequired':True}
                            s={'id':seg_id,'start':round(a*1000),'end':round(b*1000),'text':text,'rawText':raw,'speaker':speaker,'speakerState':'overlap' if speaker=='overlap' else 'unknown','reviewReasons':['실시간 잠정 화자 · 종료 후 재분석'] if live else [],'asrSuppression':rejected,'suppressedRawText':suppressed,'streamRewrites':phrase.rewrites if phrase else 0,'textState':'stable' if closed else 'provisional','dictionaryRevision':dictionary['revision'],'suggestions':changes}
                            value=revisions.put(s,alignment)
                            if closed:entry['savedMs']=round(monotonic_ms()-origin,2)
                            if value:emit({'type':'segment','session':root.name,'segment':value})
                            if not closed:did_work=True;continue
                            phrase=None
                        except Exception as e:failed=True;emit({'type':'error','message':t('전사 실패. 원음은 보존됩니다: {error}',error=e)});break
                    cursor=max(consumed,b);revisions.set('cursor',cursor);did_work=True
                if not failed:
                    if rows and rows[0][3] <= cursor*1000+.001:
                        store.complete_through(cursor*1000+.001)
                    if stopped and 0 < available-cursor <= .02:
                        cursor=available
                        revisions.set('cursor',cursor)
                        store.complete_through(cursor*1000+.001)
                emit({'type':'status',**store.status(),'state':t('남은 텍스트 전사 중') if stopped else t('녹음 중 · 텍스트 전사'),'pendingAudioSeconds':round(max(0,available-cursor),2),'diagnostics':{**cap.diagnostics,'updatePolicy':'streaming-1s' if streaming else 'endpoint-only','diarizationRealtime':bool(live),'liveSpeakerLagSeconds':round(max(0,available-live.processed),1) if live else None,'liveSpeakerError':live.error if live else ''}})
                if stopped and (failed or cursor>=available-.02):break
                if stopped and not did_work:raise RuntimeError(t('남은 전사 범위를 확인하지 못했습니다. 원음을 보존합니다.'))
                if not did_work:
                    try:inbox.put(inbox.get(timeout=.2))
                    except queue.Empty:pass
            if failed:
                from stage_artifacts import digest_file
                emit({'type':'postprocess_stage','session':root.name,'stage':'asr','inputKey':digest_file(root/'pipeline.json'),'status':'failed','message':t('전사 실패 · 원음을 보존했습니다.')})
            if not failed:
                revisions.export_alignment(config['asrModel'],config.get('asrModelType'))
                revisions.export()
                from stage_artifacts import digest_file
                emit({'type':'postprocess_stage','session':root.name,'stage':'asr','inputKey':digest_file(root/'transcript.json'),'status':'succeeded'})
            if not failed and session and config.get('retranscribeAfterStop') and config.get('diarizationEnabled',True) is False:
                try:
                    emit({'type':'status',**store.status(),'state':t('의심 구간 재전사 후보 생성 중')})
                    from postprocess_rescan import run as post_rescan
                    post_rescan(root,args,emit,session)
                except Exception as e:emit({'type':'status',**store.status(),'state':t('재전사 후보 보류 · 처리 단계에서 다시 시도 가능'),'diagnostics':{**cap.diagnostics,'retranscriptionError':str(e)}})
    except BaseException as e:
        failed=True
        emit({'type':'postprocess_stage','session':root.name,'stage':'asr','inputKey':hashlib.sha256(str(root).encode()).hexdigest(),'status':'failed','message':str(e)})
        raise
    finally:
        phases['stoppedMs']=round(monotonic_ms()-origin,2)
        from worker_cleanup import cleanup
        def drain():
            errors=[]
            while not audio.empty():
                item=audio.get()
                try:store.add(item['path'],item['start'],item['end'])
                except Exception as e:errors.append(str(e))
            if errors:raise RuntimeError('; '.join(errors))
        def mark_cleanup_error(error):
            nonlocal failed
            failed=True
        errors=cleanup([(t('오디오 종료'),lambda:cap.stop() if not stopped else None),(t('화자 종료'),lambda:live.close() if live else None),(t('큐 등록'),drain),(t('전사 체크포인트'),revisions.export),(t('메트릭'),lambda:write_atomic(root/'metrics.json',{'schemaVersion':3,'failed':failed,'inference':times,'timings':phases,'diarizationRealtime':bool(live),'audio_end_ms':max((r[3] for r in store.rows()),default=0),'peak_rss_bytes':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,'diagnostics':cap.diagnostics})),(t('DB 종료'),store.close)],mark_cleanup_error)
        if errors:failed=True;emit({'type':'error','message':t('정리 단계 오류 · 원음으로 복구 가능: {errors}',errors='; '.join(errors))})
        if hasattr(session,'close'):
            session.close()
        phrase=None;session=None;gc.collect()
        if not done:
            try:
                import mlx.core as mx
                mx.clear_cache()
            except Exception:pass
    if not failed and diarization_enabled and not getattr(args,'capture_only',False):
        try:
            from community_pipeline import finalize
            finalize(root,args,emit)
        except Exception as e:failed=True;emit({'type':'error','message':str(e)})
    if not failed and config.get('retranscribeAfterStop') and diarization_enabled and not getattr(args,'capture_only',False):
        try:
            emit({'type':'status','pending':0,'lag':0,'state':t('의심 구간 재전사 후보 생성 중')})
            from postprocess_rescan import run as post_rescan
            post_rescan(root,args,emit)
        except Exception as e:
            emit({'type':'status','pending':0,'lag':0,'state':t('재전사 후보 보류 · 처리 단계에서 다시 시도 가능'),'diagnostics':{'retranscriptionError':str(e)}})
    emit({'type':'stopped','session':root.name});return 1 if failed else 0
