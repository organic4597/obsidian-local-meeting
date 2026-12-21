"""Read local PCM and WAV ranges for the transcription queue."""
from pathlib import Path
import numpy as np

def wav_range(path):
    _, first, last = Path(path).name.split('-')
    first, last = int(first), int(last)
    if not 0 <= first < last:
        raise ValueError('Invalid WAV reference')
    return first, last

def read_pcm(path):
    import wave
    path = Path(path)
    if path.name.startswith('@wav-'):
        first, last = wav_range(path)
        # ContinuousWav always uses a fixed 44-byte header. A concurrent header
        # refresh cannot affect the already committed frames.
        with (path.parent / 'recording.wav').open('rb') as f:
            f.seek(44 + 2 * first)
            data = f.read(2 * (last - first))
        if len(data) != 2 * (last - first):
            raise ValueError('Incomplete WAV range')
        return np.frombuffer(data,dtype='<i2').astype(np.float32)/32768
    if Path(path).suffix=='.pcm':return np.frombuffer(Path(path).read_bytes(),dtype=np.int16).astype(np.float32)/32768
    with wave.open(str(path),'rb') as audio:
        if (audio.getframerate(),audio.getnchannels(),audio.getsampwidth())!=(16000,1,2):raise ValueError('PCM16 16kHz mono required')
        return np.frombuffer(audio.readframes(audio.getnframes()),dtype=np.int16).astype(np.float32)/32768

def slice_recording(root,rows,start,end):
    blocks=[]
    for _,path,a,b,*_ in rows:
        if b/1000<=start or a/1000>=end:continue
        pcm=read_pcm(Path(root)/path)
        lo=max(0,round((start-a/1000)*16000));hi=min(len(pcm),round((end-a/1000)*16000))
        if hi>lo:blocks.append(pcm[lo:hi])
    return np.concatenate(blocks) if blocks else np.zeros(0,dtype=np.float32)
