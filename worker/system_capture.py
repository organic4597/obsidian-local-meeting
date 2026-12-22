"""Capture a Core Audio tap plus microphone into the existing durable WAV queue."""
import os, subprocess, threading
from pathlib import Path
from capture import Capture

try:
    from .i18n import t
except ImportError:
    from i18n import t

class SystemCapture(Capture):
    def __init__(self, root, emit, helper, app_pids=None, app_pid=None, watch_app_pid=None, device=None, rate=16000, seconds=8, locale_dir=None, language=None):
        super().__init__(root,emit,device=device,rate=rate,seconds=seconds)
        if locale_dir is None:locale_dirs=[]
        elif isinstance(locale_dir,(str,os.PathLike)):locale_dirs=[locale_dir]
        else:locale_dirs=list(locale_dir)
        self.locale_dirs=[str(path) for path in locale_dirs if path]
        self.language=str(language) if language else ''
        if device is not None: raise RuntimeError(t('시스템 오디오 사용 시 기본 마이크를 선택해 주세요.'))
        if rate != 16000: raise ValueError(t('16kHz 출력이 필요합니다.'))
        if app_pids is not None and not isinstance(app_pids,(list,tuple)):raise ValueError(t('선택한 앱의 프로세스를 확인해 주세요.'))
        raw_pids=list(app_pids) if app_pids is not None else []
        if app_pid is not None:raw_pids.append(app_pid)
        if app_pids is not None and not raw_pids:raise ValueError(t('선택한 앱의 프로세스를 확인해 주세요.'))
        pids=[]
        for value in raw_pids:
            if isinstance(value,bool) or not isinstance(value,int) or value<=0:raise ValueError(t('선택한 앱의 프로세스를 확인해 주세요.'))
            if value not in pids:pids.append(value)
        if len(pids)>64:raise ValueError(t('선택한 앱의 프로세스가 너무 많습니다.'))
        if watch_app_pid is not None and (isinstance(watch_app_pid,bool) or not isinstance(watch_app_pid,int) or watch_app_pid<=0):raise ValueError(t('선택한 앱의 프로세스를 확인해 주세요.'))
        self.helper=str(Path(helper).resolve());self.app_pids=pids or None;self.app_pid=pids[0] if len(pids)==1 else None;self.watch_app_pid=watch_app_pid;self.proc=None;self.reader=None;self.stderr_thread=None;self.source_writer=None
        self.ready=threading.Event();self.stderr=[];self.ending=False
        self.update_diagnostics(deviceSwitches=0,lastDeviceSwitch='',sourceSeparated=False)
    def start(self):
        # Load filtering libraries before the real-time callback begins; importing
        # them concurrently with the ASR model can otherwise exhaust the audio buffer.
        import numpy as np
        from scipy.signal import butter,sosfilt
        self.np=np;self.sosfilt=sosfilt;self.sos=butter(8,7200,fs=48000,output='sos')
        if (self.root/'recording.wav').exists() or (self.root/'sources.json').exists() or list(self.root.glob('audio-*.wav')) or list(self.root.glob('queue/audio-*.pcm')):
            raise RuntimeError(t('기존 세션에는 추가 녹음할 수 없습니다. 새 회의를 시작하세요.'))
        from recording import ContinuousWav
        from source_audio import SourceAudioWriter
        self.recording=ContinuousWav(self.root/'recording.wav',self.rate)
        try:
            self.source_writer=SourceAudioWriter(self.root,self.rate)
            self.update_diagnostics(sourceSeparated=True)
            if self.app_pids:
                args=[self.helper,'--pids',','.join(str(pid) for pid in self.app_pids)]
                if self.watch_app_pid is not None:args+=['--watch-app-pid',str(self.watch_app_pid)]
            else:
                args=[self.helper,'--global']
            if self.language:args+=['--language',self.language]
            for directory in self.locale_dirs:args+=['--locale-dir',directory]
            self.proc=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=0)
            self.stderr_thread=threading.Thread(target=self._stderr,daemon=True);self.stderr_thread.start()
            self.thread=threading.Thread(target=self.write_loop,daemon=True);self.thread.start()
            self.reader=threading.Thread(target=self._read,daemon=True);self.reader.start()
            if not self.ready.wait(15): raise RuntimeError(t('시스템 오디오 시작 시간이 초과됐습니다. 권한과 오디오 장치를 확인하세요.'))
            if self.error or self.proc.poll() is not None:
                self._finish_process()
                raise RuntimeError(self.error or t('시스템 오디오 캡처를 시작하지 못했습니다.'))
            self.update_diagnostics(device=t('기본 마이크 + {device}',device=t('선택한 앱 오디오') if self.app_pids else t('전체 시스템 오디오')))
        except BaseException:
            if self.source_writer:
                try:self.source_writer.abort()
                except Exception:pass
                self.source_writer=None
            self._finish_process();self.stop_event.set()
            if self.thread:self.thread.join(timeout=15)
            elif self.recording:self.recording.close();self.recording=None
            raise
    def _stderr(self):
        for raw in self.proc.stderr:
            line=raw.decode('utf-8','replace').strip()
            if line=='READY 48000 2': self.ready.set()
            elif line.startswith('SWITCHED '):
                with self.diagnostics_lock:
                    self.diagnostics={**self.diagnostics,'deviceSwitches':int(self.diagnostics.get('deviceSwitches',0))+1,'lastDeviceSwitch':line[9:].strip()}
            elif line:self.stderr.append(line)
        self.ready.set()
    def _read(self):
        try:
            np=self.np;sos=self.sos;sosfilt=self.sosfilt;zi_mic=np.zeros((sos.shape[0],2));zi_sys=np.zeros((sos.shape[0],2));received=0;pending=b''
            while True:
                data=self.proc.stdout.read(38400)
                if not data:break
                pending+=data
                count=len(pending)//8*8
                if not count:continue
                frames=np.frombuffer(pending[:count],dtype='<f4').reshape(-1,2);pending=pending[count:]
                if not np.isfinite(frames).all():raise RuntimeError(t('시스템 오디오에 잘못된 샘플이 있습니다.'))
                mic_filtered,zi_mic=sosfilt(sos,frames[:,0],zi=zi_mic)
                sys_filtered,zi_sys=sosfilt(sos,frames[:,1],zi=zi_sys)
                phase=(-received)%3
                mic_pcm=(np.clip(mic_filtered[phase::3],-1,1)*32767).astype('<i2').tobytes()
                sys_pcm=(np.clip(sys_filtered[phase::3],-1,1)*32767).astype('<i2').tobytes()
                mix_pcm=(np.clip(((mic_filtered+sys_filtered)*0.5)[phase::3],-1,1)*32767).astype('<i2').tobytes()
                received+=len(frames)
                if mix_pcm:
                    if self.source_writer is None:raise RuntimeError(t('소스 오디오 저장이 준비되지 않았습니다.'))
                    self.source_writer.append(mic_pcm,sys_pcm)
                    self.callback(mix_pcm,len(mix_pcm)//2,None,None)
            if pending:raise RuntimeError(t('시스템 오디오 데이터가 중간에 끊겼습니다.'))
            if not self.ending:raise RuntimeError(t('시스템 오디오 입력이 예기치 않게 중단됐습니다.'))
            if self.source_writer:self.source_writer.close()
        except BaseException as exc:
            if self.source_writer:
                try:self.source_writer.abort()
                except Exception:pass
            self.error=self.error or str(exc) or t('시스템 오디오 입력을 처리하지 못했습니다.');self.stop_event.set()
    def _finish_process(self):
        proc=self.proc
        if not proc:return
        self.ending=True
        try:
            if proc.stdin:proc.stdin.write(b'stop\n');proc.stdin.flush()
        except (BrokenPipeError,OSError):pass
        finally:
            if proc.stdin:proc.stdin.close()
        try:proc.wait(timeout=10)
        except subprocess.TimeoutExpired:proc.kill();proc.wait();self.error=self.error or t('시스템 오디오 종료 시간이 초과됐습니다.')
        if self.reader:self.reader.join(timeout=5)
        if self.reader and self.reader.is_alive():self.error=self.error or t('시스템 오디오 입력 종료를 확인하지 못했습니다.')
        if self.stderr_thread:self.stderr_thread.join(timeout=2)
        if proc.returncode:
            detail=' '.join(self.stderr)[-500:]
            self.error=(self.error or t('시스템 오디오 캡처 실패'))+(': '+detail if detail else t(' (종료 코드 {code})',code=proc.returncode))
        if proc.stdout:proc.stdout.close()
        if proc.stderr:proc.stderr.close()
        self.proc=None
    def stop(self):
        with self.stop_lock:
            self._finish_process();self.stop_event.set()
            if self.thread:self.thread.join(timeout=15)
            if self.thread and not self.finished.is_set():raise RuntimeError(t('오디오 저장 종료를 확인하지 못했습니다.'))
            if self.error:raise RuntimeError(self.error)
