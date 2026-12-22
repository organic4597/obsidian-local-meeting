"""Audio callback -> bounded RAM queue -> durable ranges in one WAV.
Capture and disk writer run independently from the MLX inference thread.
"""
import os,time
import queue
import threading
import wave
from pathlib import Path
from recording import ContinuousWav

try:
    from .i18n import t
except ImportError:
    from i18n import t

class Capture:
    def __init__(self, root, emit, device=None, rate=16000, seconds=8):
        self.root=Path(root)
        self.emit=emit
        self.device=device
        self.rate=rate
        self.seconds=seconds
        self.blocks=queue.Queue(maxsize=100)  # 10 seconds at 100 ms/block
        self.stop_event=threading.Event()
        self.finished=threading.Event()
        self.error=None
        self.stream=None
        self.thread=None
        self.failed_block=None
        self.stop_lock=threading.Lock()
        self.diagnostics_lock=threading.Lock()
        self.recording=None
        self.input_error_limit=5
        self.input_error_window=10.0
        self._input_error_times=[]
        self._callback_samples=0
        self.diagnostics={'device':t('준비 중'),'sampleRate':rate,'channels':1,'rmsDbfs':-120,'peakDbfs':-120,'clippedSamples':0,'samples':0,'inputErrors':0,'lastInputError':'','inputErrorRanges':[]}

    def update_diagnostics(self, **changes):
        with self.diagnostics_lock:
            self.diagnostics={**self.diagnostics,**changes}

    def callback(self, data, frames, timing, status):
        if status:
            now=time.monotonic()
            text=str(status)
            with self.diagnostics_lock:
                count=self.diagnostics.get('inputErrors',0)+1
                start_ms=round(self._callback_samples*1000/self.rate)
                end_ms=round((self._callback_samples+max(0,int(frames)))*1000/self.rate)
                ranges=list(self.diagnostics.get('inputErrorRanges',[]))
                if len(ranges)<50:
                    ranges.append({'startMs':start_ms,'endMs':end_ms,'status':text[:120]})
                self.diagnostics={**self.diagnostics,'inputErrors':count,'lastInputError':text[:300],'inputErrorRanges':ranges}
                self._input_error_times=[at for at in self._input_error_times if now-at<=self.input_error_window]
                self._input_error_times.append(now)
                repeated=len(self._input_error_times)>=self.input_error_limit
            if repeated:
                self.error=t('짧은 시간에 오디오 입력 오류가 반복되어 녹음을 중지했습니다: {status}',status=text)
                self.stop_event.set()
        self._callback_samples+=max(0,int(frames))
        block=bytes(data)
        try:
            self.blocks.put_nowait(block)
        except queue.Full:
            # Keep the first rejected block, then stop. Do not silently drop audio.
            if self.failed_block is None:
                self.failed_block=block
            self.error=t('디스크 기록이 녹음 속도를 따라가지 못해 녹음을 중지했습니다.')
            self.stop_event.set()
            import sounddevice as sd
            raise sd.CallbackStop

    def start(self):
        import sounddevice as sd
        if (self.root/'recording.wav').exists() or list(self.root.glob('audio-*.wav')) or list(self.root.glob('queue/audio-*.pcm')):
            raise RuntimeError(t('기존 세션에는 추가 녹음할 수 없습니다. 새 회의를 시작하세요.'))
        self.recording=ContinuousWav(self.root/'recording.wav',self.rate)
        try:
            device=sd.query_devices(self.device,'input')
            self.update_diagnostics(device=str(device['name']))
            self.stream=sd.RawInputStream(samplerate=self.rate,blocksize=self.rate//10,
                channels=1,dtype='int16',device=self.device,callback=self.callback)
            self.stream.start()
        except BaseException:
            self.recording.close();self.recording=None
            raise
        self.thread=threading.Thread(target=self.write_loop,daemon=True)
        self.thread.start()

    def import_wav(self, path, realtime=False):
        self.update_diagnostics(device=t('로컬 WAV 파일'))
        with wave.open(str(Path(path).resolve()),'rb') as source:
            if (source.getnchannels(),source.getsampwidth(),source.getframerate()) != (1,2,self.rate):
                raise ValueError(t('입력 WAV는 16kHz mono PCM16 형식이어야 합니다.'))
            self.recording=ContinuousWav(self.root/'recording.wav',self.rate)
            try:
                offset=0
                while True:
                    remaining=source.getnframes()-source.tell()
                    # Do not decode a tiny final fragment without preceding context.
                    frames=remaining if remaining <= self.rate*(self.seconds+2) else self.rate*self.seconds
                    pcm=source.readframes(frames)
                    if not pcm:break
                    if realtime and self.stop_event.wait(len(pcm)/(self.rate*2)):break
                    self.recording.append(pcm);self.measure(pcm);offset=self.write_chunk(pcm,offset)
            finally:self.recording.close();self.recording=None;self.finished.set()

    def write_chunk(self, data, offset):
        end=offset+len(data)//2
        start_ms=round(offset*1000/self.rate)
        end_ms=round(end*1000/self.rate)
        if self.recording is not None:
            # Only publish frames after their data and WAV header are durable.
            if end > self.recording.frames:
                raise ValueError('Unwritten audio range')
            self.recording.flush()
            self.emit({'type':'audio','path':f'@wav-{offset}-{end}',
                       'start':offset*1000/self.rate,'end':end*1000/self.rate})
            return end
        # Legacy standalone chunk import (no continuous writer).
        name=f'queue/audio-{start_ms:012d}-{end_ms:012d}.pcm'
        target=self.root/name;target.parent.mkdir(parents=True,exist_ok=True)
        temp=target.with_suffix('.pcm.part')
        with open(temp,'xb') as out:
            out.write(data);out.flush();os.fsync(out.fileno())
        os.replace(temp,target)
        # Queue insertion happens in the consumer's connection, not this thread.
        self.emit({'type':'audio','path':name,'start':start_ms,'end':end_ms})
        return end

    def write_loop(self):
        data=bytearray(); offset=0; limit=self.rate*self.seconds*2
        try:
            if self.recording is None:self.recording=ContinuousWav(self.root/'recording.wav',self.rate)
            while not self.stop_event.is_set() or not self.blocks.empty():
                try: block=self.blocks.get(timeout=.1)
                except queue.Empty: continue
                self.recording.append(block);self.measure(block);data.extend(block)
                if len(data)>=limit:
                    offset=self.write_chunk(bytes(data[:limit]),offset)
                    del data[:limit]
            if self.failed_block:self.recording.append(self.failed_block);data.extend(self.failed_block)
            if data: self.write_chunk(bytes(data),offset)
        except Exception as exc:
            self.error=t('녹음 저장 실패: {error}',error=exc)
            self.stop_event.set()
        finally:
            try:
                if self.recording:self.recording.close();self.recording=None
            except Exception as exc:
                self.error=t('전체 녹음 저장 실패: {error}',error=exc);self.stop_event.set()
            finally:self.finished.set()

    def measure(self,block):
        import array,math
        samples=array.array('h');samples.frombytes(block)
        if not samples:return
        peak=max(abs(v) for v in samples)/32768
        rms=math.sqrt(sum(v*v for v in samples)/len(samples))/32768
        with self.diagnostics_lock:
            self.diagnostics={**self.diagnostics,'peakDbfs':round(20*math.log10(max(peak,1e-6)),1),
                'rmsDbfs':round(20*math.log10(max(rms,1e-6)),1),'samples':self.diagnostics['samples']+len(samples),
                'captureWallTimeMs':round(time.time()*1000),'clippedSamples':self.diagnostics['clippedSamples']+sum(abs(v)>=32760 for v in samples)}

    def stop(self):
        with self.stop_lock:
            if self.stream:
                self.stream.stop(); self.stream.close(); self.stream=None
            self.stop_event.set()
            if self.thread: self.thread.join(timeout=15)
            if not self.finished.is_set() and self.thread:
                raise RuntimeError(t('오디오 저장 종료를 확인하지 못했습니다.'))
            if self.error:raise RuntimeError(self.error)
