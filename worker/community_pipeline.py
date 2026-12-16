"""Launch heavy diarization only after capture and ASR have released their resources."""
import json,subprocess,sys
from pathlib import Path
from source_audio import valid_source_pair,source_digest

try:
    from .i18n import configure,is_supported,language_name,locale_directories,set_language,t
except ImportError:
    from i18n import configure,is_supported,language_name,locale_directories,set_language,t

def _remote_bounds(config):
    count=config.get('remoteSpeakerCount',0)
    if isinstance(count,bool) or not isinstance(count,int) or not 0<=count<=32:count=0
    mode=config.get('remoteSpeakerCountMode','maximum')
    if mode not in ('maximum','exact'):mode='maximum'
    if count==0:mode='maximum'
    return count,mode

def source_stage_inputs(root,config):
    if valid_source_pair(root):
        remote_count,remote_mode=_remote_bounds(config)
        return {'sources':source_digest(root),'remoteCount':remote_count,'remoteMode':remote_mode}
    if config.get('sourceSeparated') is True:return {'sourceFallback':'mixed-auto'}
    return {}

def finalize(root,args,emit):
    if not getattr(args,'community_python',None) or not getattr(args,'community_model',None):raise ValueError(t('Community-1 Python과 로컬 모델 경로를 연결해 주세요.'))
    locale_dirs=getattr(args,'locale_dir',None)
    if locale_dirs:configure(locale_dirs)
    locale_dirs=locale_directories()
    root=Path(root).resolve();config=json.loads((root/'pipeline.json').read_text()) if (root/'pipeline.json').exists() else {}
    language=config.get('language','ko')
    if not is_supported(language):language='ko'
    set_language(language)
    count=getattr(args,'speaker_count',None)
    if count is None:count=config.get('speakerCount',0)
    mode=getattr(args,'speaker_count_mode',None) or config.get('speakerCountMode','maximum')
    remote_count,remote_mode=_remote_bounds(config)
    source_inputs=source_stage_inputs(root,config)
    source_fallback=source_inputs.get('sourceFallback')=='mixed-auto'
    run_count=0 if source_fallback else count
    run_mode='maximum' if source_fallback else mode
    run_remote_count=0 if source_fallback else remote_count
    run_remote_mode='maximum' if source_fallback else remote_mode
    command=[args.community_python,'-u',str(Path(__file__).with_name('community_diarize.py')),'--session',str(root),'--model',args.community_model,'--count',str(run_count),'--mode',run_mode,'--remote-count',str(run_remote_count),'--remote-mode',run_remote_mode,'--language',language]
    for directory in locale_dirs:command+=['--locale-dir',directory]
    from stage_artifacts import StageArtifacts,session_lock,digest_file,model_digest
    import hashlib
    with session_lock(root):
        stages=StageArtifacts(root,emit)
        def fingerprint(path,stage):
            try:return model_digest(path)
            except Exception as e:stages.event(stage,hashlib.sha256(str(path).encode()).hexdigest(),'failed',message=str(e));raise
        audio=digest_file(root/'recording.wav');model=fingerprint(args.community_model,'diarization')
        def diarize(out,previous):
            result=None
            process=subprocess.Popen(command+['--output-root',str(out),'--watch-parent'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=sys.stderr,text=True)
            try:
                for line in process.stdout:
                    if len(line)>8_000_000:process.terminate();raise RuntimeError(t('화자 결과가 너무 큽니다.'))
                    event=json.loads(line)
                    if event.get('type')=='speaker_refinement':result=event
                    else:emit(event)
                code=process.wait()
            finally:
                try:
                    if process.stdin:process.stdin.close()
                except OSError:pass
                if process.poll() is None:
                    process.terminate()
                    try:process.wait(timeout=3)
                    except subprocess.TimeoutExpired:process.kill();process.wait()
            if code or result is None:raise RuntimeError(t('화자 구분이 완료되지 않았습니다. 완료된 결과와 원음은 보존됩니다.'))
            features=out/'voice-features.json'
            return {'event':result,'features':str(features.relative_to(root)) if features.exists() else None}
        data=stages.run('diarization',{'audio':audio,'model':model,'count':run_count,'mode':run_mode,'voiceProfiles':config.get('voiceProfiles'),**source_inputs},diarize)
        result=dict(data['event'])
        if data.get('features'):result['voiceFeaturesArtifact']=data['features']
        native_path=root/'native-alignment.json'
        if config.get('workflow')=='text-then-community':
            if native_path.exists():
                from post_alignment import native_align
                result['alignments']=stages.run('alignment',{'audio':audio,'transcript':digest_file(root/'transcript.json'),'turns':result['turns'],'native':digest_file(native_path)},lambda out,previous:native_align(root,result['turns']) or {},lambda values:all(not v.get('reviewRequired') for v in values.values()))
            elif getattr(args,'aligner_model',None):
                from post_alignment import align
                result['alignments']=stages.run('alignment',{'audio':audio,'transcript':digest_file(root/'transcript.json'),'turns':result['turns'],'model':fingerprint(args.aligner_model,'alignment')},lambda out,previous:align(root,args.aligner_model,emit,result['turns'],out,previous,language=language_name(language)),lambda values:all(not v.get('reviewRequired') for v in values.values()))
        result['applicationId']=hashlib.sha256(json.dumps({'passId':result['passId'],'alignments':result.get('alignments')},sort_keys=True).encode()).hexdigest()
        emit(result)
