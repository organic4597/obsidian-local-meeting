"""Dedicated offline Community-1/MPS process. No ASR, downloads or remote telemetry."""
import os
os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1',PYANNOTE_METRICS_ENABLED='0',DO_NOT_TRACK='1',OTEL_SDK_DISABLED='true')
import argparse,contextlib,gc,hashlib,json,sys,time,wave,resource
from pathlib import Path
from quality import write_atomic
from source_audio import valid_source_pair,source_digest

try:
    from .i18n import configure,is_supported,set_language,t
except ImportError:
    from i18n import configure,is_supported,set_language,t

def bounds(count,mode):
    if not isinstance(count,int) or not 0<=count<=32 or mode not in ('maximum','exact'):raise ValueError(t('화자 수는 0~32명, 방식은 상한 또는 고정이어야 합니다.'))
    return {} if not count else {'num_speakers':count} if mode=='exact' else {'max_speakers':count}

def read_mono_wav(path):
    import numpy as np
    with wave.open(str(path),'rb') as audio:
        if (audio.getframerate(),audio.getnchannels(),audio.getsampwidth())!=(16000,1,2):
            raise ValueError(t('PCM16 16kHz 모노 WAV가 필요합니다.'))
        frames=audio.getnframes();raw=audio.readframes(frames)
    pcm=np.frombuffer(raw,dtype='<i2').astype(np.float32)/32768
    return pcm,frames/16.0

def _speaker_name(prefix,label):
    if prefix in (None,'community','community_'):
        return 'community_'+str(label).removeprefix('SPEAKER_')
    base=str(prefix)
    if not base.endswith('_'):base+='_'
    return base+str(label)

def _infer(pipeline,pcm,options):
    import torch
    with torch.inference_mode():
        output=pipeline({'waveform':torch.from_numpy(pcm).unsqueeze(0),'sample_rate':16000},**options)
        torch.mps.synchronize()
    return output

def _turns_from_output(output,prefix,source,duration):
    turns=[]
    for seg,_,speaker in output.speaker_diarization.itertracks(yield_label=True):
        start=max(0,round(seg.start*1000));end=min(round(duration),round(seg.end*1000))
        if end<=start:continue
        turn={'start':start,'end':end,'speaker':_speaker_name(prefix,speaker)}
        if source is not None:turn['source']=source
        turns.append(turn)
    return turns

def _transcript_spans(root,source):
    path=root/'transcript.json'
    if not path.exists():return None
    try:segments=json.loads(path.read_text()).get('segments',[])
    except (OSError,ValueError,TypeError):return None
    if not any(s.get('source')==source for s in segments if isinstance(s,dict)):return None
    return [(int(s['start']),int(s['end'])) for s in segments if isinstance(s,dict) and s.get('source')==source and str(s.get('text','')).strip()]

def _clip_turns(turns,spans):
    clipped=[]
    for turn in turns:
        for start,end in spans:
            a=max(turn['start'],start);b=min(turn['end'],end)
            if b-a>=120:clipped.append({**turn,'start':a,'end':b})
    clipped.sort(key=lambda t:(t['start'],t['end'],t['speaker']))
    return clipped

def run(root,model,count=0,mode='maximum',emit=print,output_root=None,remote_count=0,remote_mode='maximum',locale_dirs=None):
    if locale_dirs:configure(locale_dirs)
    root=Path(root);model=Path(model).resolve()
    config=json.loads((root/'pipeline.json').read_text()) if (root/'pipeline.json').exists() else {}
    language=config.get('language','ko')
    set_language(language if is_supported(language) else 'ko')
    voice_enabled=config.get('voiceProfiles') is True
    source_separated=config.get('sourceSeparated') is True
    source_mode=valid_source_pair(root)
    source_fallback=source_separated and not source_mode
    if source_mode:
        mic_options=bounds(count,mode);remote_options=bounds(remote_count,remote_mode)
        effective_count=count;effective_mode=mode;effective_remote_count=remote_count;effective_remote_mode=remote_mode
    elif source_fallback:
        mic_options=bounds(0,'maximum');remote_options=bounds(0,'maximum')
        effective_count=0;effective_mode='maximum';effective_remote_count=0;effective_remote_mode='maximum'
    else:
        mic_options=bounds(count,mode);remote_options={}
        effective_count=count;effective_mode=mode;effective_remote_count=0;effective_remote_mode='maximum'
    if not (model/'config.yaml').is_file():raise ValueError(t('다운로드된 Community-1 로컬 모델 폴더가 필요합니다.'))
    if source_mode:
        audio_digest=source_digest(root)
    else:
        audio=root/'recording.wav';digest=hashlib.sha256()
        with audio.open('rb') as f:
            for block in iter(lambda:f.read(1024*1024),b''):digest.update(block)
        audio_digest=digest.hexdigest()
    manifest=hashlib.sha256()
    for name in ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz']:
        with (model/name).open('rb') as f:
            for block in iter(lambda:f.read(1024*1024),b''):manifest.update(block)
    manifest_digest=manifest.hexdigest()
    if source_mode:
        pass_id=hashlib.sha256(f'community-mps:source:1:{audio_digest}:{manifest_digest}:{effective_mode}:{effective_count}:{effective_remote_mode}:{effective_remote_count}'.encode()).hexdigest()
    elif source_fallback:
        pass_id=hashlib.sha256(f'community-mps:source-fallback:1:{audio_digest}:{manifest_digest}:{effective_mode}:{effective_count}'.encode()).hexdigest()
    else:
        pass_id=hashlib.sha256(f'community-mps:1:{audio_digest}:{manifest_digest}:{effective_mode}:{effective_count}'.encode()).hexdigest()
    output_root=Path(output_root) if output_root else root;output_root.mkdir(parents=True,exist_ok=True)
    target=output_root/'community-refinement.json'
    legacy=root/'community-refinement.json'
    if not target.exists() and legacy.exists():
        saved=json.loads(legacy.read_text())
        if saved.get('passId')==pass_id and not voice_enabled:write_atomic(target,saved);emit(saved);return saved
    if target.exists():
        saved=json.loads(target.read_text())
        feature_path=root/'voice-features.json';features_valid=False
        if voice_enabled and feature_path.exists():
            try:features_valid=json.loads(feature_path.read_text()).get('passId')==pass_id
            except (ValueError,OSError):pass
        if saved.get('passId')==pass_id and (not voice_enabled or features_valid):emit(saved);return saved
    emit({'type':'status','pending':0,'lag':0,'state':t('회의 종료 후 Community-1/MPS 화자 구분 중')})
    mic_output=None
    timings={'tracks':{}}
    with contextlib.redirect_stdout(sys.stderr):
        import torch
        from pyannote.audio import Pipeline
        if not torch.backends.mps.is_available():raise RuntimeError(t('Metal(MPS) 가속을 사용할 수 없습니다. CPU로 자동 전환하지 않습니다.'))
        torch.set_num_threads(4)
        began=time.monotonic();stage=time.monotonic();pipeline=Pipeline.from_pretrained(str(model));pipeline.to(torch.device('mps'));timings['modelLoadSeconds']=round(time.monotonic()-stage,4)
        if source_mode:
            # Read, infer and release one track before loading the next to avoid holding both float32 buffers.
            stage=time.monotonic();mic_pcm,mic_duration=read_mono_wav(root/'sources'/'microphone.wav');timings['tracks']['microphone']={'readSeconds':round(time.monotonic()-stage,4)}
            stage=time.monotonic();mic_output=_infer(pipeline,mic_pcm,mic_options);timings['tracks']['microphone']['inferenceSeconds']=round(time.monotonic()-stage,4)
            del mic_pcm;mic_turns=_turns_from_output(mic_output,'local_','microphone',mic_duration)
            spans=_transcript_spans(root,'microphone')
            if spans is not None:mic_turns=_clip_turns(mic_turns,spans)
            gc.collect();getattr(torch.mps,'empty_cache',lambda:None)()
            stage=time.monotonic();sys_pcm,sys_duration=read_mono_wav(root/'sources'/'system.wav');timings['tracks']['system']={'readSeconds':round(time.monotonic()-stage,4)}
            stage=time.monotonic();sys_output=_infer(pipeline,sys_pcm,remote_options);timings['tracks']['system']['inferenceSeconds']=round(time.monotonic()-stage,4)
            del sys_pcm;sys_turns=_turns_from_output(sys_output,'remote_','system',sys_duration);del sys_output
            turns=sorted(mic_turns+sys_turns,key=lambda t:(t['start'],t['end'],t['speaker']))
            gc.collect();getattr(torch.mps,'empty_cache',lambda:None)()
        else:
            stage=time.monotonic();pcm,duration=read_mono_wav(audio);timings['tracks']['mixed']={'readSeconds':round(time.monotonic()-stage,4)}
            stage=time.monotonic();output=_infer(pipeline,pcm,mic_options);timings['tracks']['mixed']['inferenceSeconds']=round(time.monotonic()-stage,4)
            del pcm;turns=_turns_from_output(output,'community_',None,duration)
            gc.collect()
        torch.mps.synchronize()
    processing=round(time.monotonic()-began,4);timings['totalSeconds']=processing
    if voice_enabled:
        from voice_features import features_from_output,save_features
        try:
            if source_mode:
                labels=mic_output.speaker_diarization.labels() if mic_output is not None else []
                embeddings=mic_output.speaker_embeddings if mic_output is not None else None
                features=features_from_output(labels,embeddings,mic_turns,manifest_digest,pass_id,root.name,speaker_prefix='local_',strip_speaker_prefix=False)
            else:
                features=features_from_output(output.speaker_diarization.labels(),output.speaker_embeddings,turns,manifest_digest,pass_id,root.name)
            if features is not None:save_features(output_root,features)
        except Exception as e:emit({'type':'status','pending':0,'lag':0,'state':t('화자 특징 수집 실패 · 전사 결과는 보존됨'),'diagnostics':{'voiceProfileError':str(e)}})
    result={'type':'speaker_refinement','session':root.name,'passId':pass_id,'preset':'community-1-mps','turns':turns,'detectedSpeakers':len({t['speaker'] for t in turns}),'processingSeconds':processing,'timings':timings,'speakerCount':effective_count,'speakerCountMode':effective_mode,'peakRssBytes':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}
    if source_mode:
        result.update({
            'remoteSpeakerCount':effective_remote_count,
            'remoteSpeakerCountMode':effective_remote_mode,
            'detectedLocalSpeakers':len({t['speaker'] for t in mic_turns}),
            'detectedRemoteSpeakers':len({t['speaker'] for t in sys_turns}),
        })
    elif source_fallback:
        result['sourceFallback']='mixed-auto'
    write_atomic(target,result);emit(result);return result

def start_parent_watch(initial_ppid=None,interval=0.5,on_orphan=None):
    """Terminate promptly if parent dies (stdin EOF or reparenting to init)."""
    import threading
    parent=os.getppid() if initial_ppid is None else initial_ppid
    abort=on_orphan or (lambda:os._exit(1))
    def watch_stdin():
        try:
            fd=sys.stdin.fileno()
        except Exception:
            fd=None
        try:
            if fd is not None:
                while os.read(fd,1):pass
            else:
                stream=getattr(sys.stdin,'buffer',sys.stdin)
                while stream.read(1):pass
        except Exception:pass
        abort()
    def watch_ppid():
        while True:
            time.sleep(interval)
            current=os.getppid()
            if current==1 or current!=parent:
                abort();return
    threading.Thread(target=watch_stdin,daemon=True).start()
    threading.Thread(target=watch_ppid,daemon=True).start()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--session',required=True);p.add_argument('--model',required=True);p.add_argument('--count',type=int,default=0);p.add_argument('--output-root');p.add_argument('--mode',choices=['maximum','exact'],default='maximum');p.add_argument('--remote-count',type=int,default=0);p.add_argument('--remote-mode',choices=['maximum','exact'],default='maximum');p.add_argument('--watch-parent',action='store_true');p.add_argument('--language',default='ko');p.add_argument('--locale-dir',action='append',default=[]);args=p.parse_args()
    if args.locale_dir:configure(args.locale_dir)
    set_language(args.language)
    if args.watch_parent:start_parent_watch()
    def emit(event):print(json.dumps(event,ensure_ascii=False),flush=True)
    try:run(args.session,args.model,args.count,args.mode,emit,args.output_root,args.remote_count,args.remote_mode,locale_dirs=args.locale_dir)
    except Exception as e:emit({'type':'error','message':t('Community-1 화자 처리 실패: {error}',error=e)});sys.exit(1)
