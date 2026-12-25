"""Acoustic pause hints only. Never remove samples or replace speaker evidence."""
import math
from pathlib import Path
import numpy as np

class PauseHistory:
    step=.02
    def __init__(self,root,name='pause-hints.u8'):
        self.path=Path(root)/name
        self._band_sos=None;self._band_zi=None;self._band_end=0
        self._band_levels=[]
    def add(self,pcm,start_seconds,quiet_dbfs=-50,speech_band=False):
        # Conservative energy endpoint: quiet frames below the threshold. No claim of
        # neural VAD; the diarizer still supplies speech and speaker evidence.
        width=320;frames=len(pcm)//width
        if not frames:return
        samples=np.asarray(pcm,dtype=np.float32)
        if speech_band:
            from scipy.signal import butter,sosfilt
            start_frame=round(start_seconds*16000)
            if self._band_sos is None:
                self._band_sos=butter(4,[150,5000],btype='bandpass',fs=16000,output='sos')
                self._band_zi=np.zeros((self._band_sos.shape[0],2))
                self._band_end=start_frame
            if start_frame!=self._band_end:
                self._band_zi=np.zeros_like(self._band_zi)
            samples,self._band_zi=sosfilt(self._band_sos,samples,zi=self._band_zi)
            self._band_end=start_frame+len(pcm)
        samples=samples[:frames*width].reshape(frames,width)
        rms=np.sqrt(np.mean(samples**2,axis=1))
        if speech_band and quiet_dbfs is None:
            # Track the microphone noise floor so quiet speech is not discarded
            # just because it is only a few dB above room noise.
            levels=20*np.log10(np.maximum(rms,1e-9))
            self._band_levels=list(np.concatenate([np.asarray(self._band_levels,dtype=np.float32),levels.astype(np.float32)])[-12000:])
            floor=float(np.percentile(self._band_levels,30))
            quiet_dbfs=max(-52.0,min(-36.0,floor+8.0))
        quiet=(rms<10**(quiet_dbfs/20)).astype(np.uint8)
        with self.path.open('r+b' if self.path.exists() else 'w+b') as f:
            f.seek(round(start_seconds/self.step));f.write(quiet.tobytes())
    def pauses(self,start,end,minimum=.9):
        if not self.path.exists():return []
        lo=max(0,math.floor(start/self.step));hi=max(lo,math.floor(end/self.step))
        with self.path.open('rb') as f:f.seek(lo);quiet=np.frombuffer(f.read(hi-lo),np.uint8)
        edges=np.diff(np.r_[False,quiet!=0,False].astype(np.int8))
        return [((lo+a)*self.step,(lo+b)*self.step) for a,b in zip(np.flatnonzero(edges==1),np.flatnonzero(edges==-1)) if (b-a)*self.step>=minimum-1e-6]

    def plan(self,start,available,finished=False,max_seconds=20,silence=.9):
        """Endpoint-only STT plan: (audio start, audio end, consumed until, closed).
        Quiet detection only plans work; the continuous source WAV is never trimmed.
        """
        if available-start<=.02:return None
        lo=max(0,math.floor(start/self.step));hi=math.floor(available/self.step)
        with self.path.open('rb') as f:f.seek(lo);quiet=np.frombuffer(f.read(max(0,hi-lo)),np.uint8)
        speech=np.flatnonzero(quiet==0)
        if not len(speech):
            consumed=available if finished else max(start,available-.15)
            if consumed<=start+1e-6:return None
            return (start,start,consumed,True)
        a=max(start,(lo+int(speech[0]))*self.step-.1)
        pauses=self.pauses(a,min(available,a+max_seconds+silence),silence)
        for x,y in pauses:
            if x>=a+.18 and x<=a+max_seconds:return a,min(x+.1,available),max(x+.1,y-.1),True
        if available>=a+max_seconds+silence:return a,a+max_seconds,a+max_seconds,True
        if finished:
            b=min(available,(lo+int(speech[-1])+1)*self.step+.1,a+max_seconds)
            return a,b,available if b>=available-.15 else b,True
        return a,min(available,a+max_seconds),start,False
