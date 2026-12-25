"""Aligned microphone/system sidecar WAVs plus a local source manifest."""
import hashlib,json,wave
from datetime import datetime,timezone
from pathlib import Path
from recording import ContinuousWav
from quality import write_atomic

try:
    from .i18n import t
except ImportError:
    from i18n import t

SOURCE_NAMES=('microphone','system')
MIXED_NAME='recording.wav'

def _paths(root):
    base=Path(root)
    return base, base/'sources.json', base/'sources'/'microphone.wav', base/'sources'/'system.wav'

class SourceAudioWriter:
    def __init__(self,root,rate=16000):
        self.root,self.manifest_path,self.microphone_path,self.system_path=_paths(root)
        if rate!=16000:raise ValueError(t('16kHz 출력이 필요합니다.'))
        self.rate=rate;self.frames_written=0;self._closed=False
        self.created_at=datetime.now(timezone.utc).isoformat().replace('+00:00','Z')
        self.microphone_path.parent.mkdir(parents=True,exist_ok=True)
        self._write_manifest(False)
        self.microphone=ContinuousWav(self.microphone_path,rate)
        try:self.system=ContinuousWav(self.system_path,rate)
        except BaseException:
            self.microphone.close()
            raise
    @property
    def frames(self):
        return self.frames_written
    def _write_manifest(self,complete):
        write_atomic(self.manifest_path,{
            'schemaVersion':1,
            'sampleRate':self.rate,
            'channels':{'microphone':'sources/microphone.wav','system':'sources/system.wav','mixed':MIXED_NAME},
            'complete':bool(complete),
            'frames':self.frames_written,
            'createdAt':self.created_at,
        })
    def append(self,microphone_pcm,system_pcm):
        if self._closed:raise ValueError(t('이미 닫힌 소스 라이터입니다.'))
        if len(microphone_pcm)%2 or len(system_pcm)%2:raise ValueError('PCM16 sample boundary required')
        if len(microphone_pcm)!=len(system_pcm):raise ValueError(t('마이크와 시스템 PCM 길이가 다릅니다.'))
        if not microphone_pcm:return
        self.microphone.append(microphone_pcm)
        try:self.system.append(system_pcm)
        except BaseException:
            raise
        self.frames_written+=len(microphone_pcm)//2
    def close(self):
        if self._closed:return
        self._closed=True
        error=None
        try:self.microphone.close()
        except BaseException as exc:error=exc
        try:self.system.close()
        except BaseException as exc:
            if error is None:error=exc
        if error is not None:
            try:self._write_manifest(False)
            except Exception:pass
            raise error
        self._write_manifest(True)
    def abort(self):
        if self._closed:return
        self._closed=True
        for audio in (self.microphone,self.system):
            try:audio.close()
            except Exception:pass
        try:self._write_manifest(False)
        except Exception:pass

def read_source_manifest(root):
    try:
        raw=json.loads((Path(root)/'sources.json').read_text())
    except (OSError,ValueError,TypeError):
        return None
    if not isinstance(raw,dict) or raw.get('schemaVersion')!=1 or raw.get('sampleRate')!=16000:return None
    if not isinstance(raw.get('channels'),dict) or not isinstance(raw.get('complete'),bool):return None
    return raw

def _wav_format(path):
    try:
        with wave.open(str(path),'rb') as audio:
            return (audio.getnchannels(),audio.getsampwidth(),audio.getframerate(),audio.getnframes())
    except (OSError,wave.Error,EOFError):
        return None

def valid_source_pair(root):
    manifest=read_source_manifest(root)
    if not manifest or manifest.get('complete') is not True:return False
    frames=manifest.get('frames')
    if type(frames) is not int:return False
    root,_,mic,system=_paths(root)
    infos=[_wav_format(path) for path in (mic,system,root/'recording.wav')]
    if any(info is None for info in infos):return False
    if any(info[:3]!=(1,2,16000) for info in infos):return False
    counts=[info[3] for info in infos]
    if counts[0]<=0 or any(count!=counts[0] for count in counts):return False
    return frames==counts[0]

def source_digest(root):
    _,_,mic,system=_paths(root)
    digest=hashlib.sha256()
    for path in (mic,system):
        with path.open('rb') as file:
            for block in iter(lambda:file.read(1024*1024),b''):digest.update(block)
    return digest.hexdigest()


def _source_path(root, source):
    if source not in SOURCE_NAMES:
        raise ValueError('Unknown source audio track')
    return Path(root) / 'sources' / f'{source}.wav'


def source_frames(root, source):
    """Frames currently durable in a continuously written source WAV."""
    try:
        size = _source_path(root, source).stat().st_size
    except OSError:
        return 0
    return max(0, (size - 44) // 2)


def read_source_pcm(root, source, start, end):
    """Read one source timeline range without waiting for the whole WAV to close."""
    import numpy as np
    path = _source_path(root, source)
    first = round(start * 16000)
    last = round(end * 16000)
    if last <= first:
        return np.zeros(0, dtype=np.float32)
    with path.open('rb') as file:
        file.seek(44 + 2 * first)
        data = file.read(2 * (last - first))
    if len(data) != 2 * (last - first):
        raise ValueError('Incomplete source audio range')
    return np.frombuffer(data, dtype='<i2').astype(np.float32) / 32768
