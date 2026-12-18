"""Unified MLX ASR backend supporting Cohere Transcribe 2 (default) and legacy Qwen3-ASR."""
from dataclasses import dataclass, field
import json
from pathlib import Path
import numpy as np

LANGUAGE_CODES = {
    'korean': 'ko',
    'ko': 'ko',
    'english': 'en',
    'en': 'en',
    'japanese': 'ja',
    'ja': 'ja',
    'chinese': 'zh',
    'zh': 'zh',
    'auto': 'auto',
}


@dataclass
class WordTiming:
    text: str
    start_time: float
    end_time: float


@dataclass
class AsrResult:
    text: str
    words: list = field(default_factory=list)


def detect_model_type(model_path):
    try:
        config = json.loads((Path(model_path) / 'config.json').read_text())
        model_type = config.get('model_type')
        if isinstance(model_type, str) and model_type:
            return model_type
    except (OSError, ValueError, TypeError):
        pass
    return 'qwen3_asr'


def _normalize_audio(audio):
    if isinstance(audio, tuple) and len(audio) == 2:
        pcm, sample_rate = audio
        return np.asarray(pcm, dtype=np.float32), int(sample_rate)
    if isinstance(audio, (str, Path)):
        return str(audio), 16000
    return np.asarray(audio, dtype=np.float32), 16000


def _extract_cohere_words(result):
    words = []
    for seg in (getattr(result, 'segments', None) or []):
        raw_words = seg.get('words') if isinstance(seg, dict) else getattr(seg, 'words', None)
        for item in (raw_words or []):
            if isinstance(item, dict):
                token = str(item.get('word', ''))
                start = float(item.get('start', 0.0))
                end = float(item.get('end', start))
            else:
                token = str(getattr(item, 'word', ''))
                start = float(getattr(item, 'start', 0.0))
                end = float(getattr(item, 'end', start))
            if token:
                words.append(WordTiming(text=token, start_time=start, end_time=end))
    return words


class CohereTranscribe2Backend:
    model_type = 'cohere_asr_v2'
    supports_native_word_timestamps = True
    supports_streaming = True

    def __init__(self, model_path, transcript_mode='clean'):
        from mlx_audio.stt import load
        self.model_path = str(Path(model_path).resolve())
        self.transcript_mode = transcript_mode if transcript_mode in ('clean', 'verbatim') else 'clean'
        self._model = load(self.model_path)

    def transcribe(self, audio, *, language='ko', context='', max_new_tokens=1024, word_timestamps=False, transcript_mode=None):
        del context  # Cohere Transcribe 2 does not use decoder prompt biasing.
        source, sample_rate = _normalize_audio(audio)
        code = LANGUAGE_CODES.get(str(language).lower(), 'ko')
        mode = transcript_mode if transcript_mode in ('clean', 'verbatim') else self.transcript_mode
        kwargs = {
            'language': code,
            'transcript_mode': mode,
            'word_timestamps': bool(word_timestamps),
            'max_tokens': int(max_new_tokens),
        }
        if not isinstance(source, str):
            kwargs['sample_rate'] = sample_rate
        raw = self._model.generate(source, **kwargs)
        text = str(getattr(raw, 'text', '') or '').strip()
        words = _extract_cohere_words(raw) if word_timestamps else []
        return AsrResult(text=text, words=words)


class Qwen3AsrBackend:
    model_type = 'qwen3_asr'
    supports_native_word_timestamps = False

    def __init__(self, model_path):
        from mlx_qwen3_asr import Session
        self.model_path = str(Path(model_path).resolve())
        self.session = Session(model=self.model_path)
        self.supports_streaming = all(
            hasattr(self.session, name) for name in ('init_streaming', 'feed_audio', 'finish_streaming')
        )

    def transcribe(self, audio, *, language='Korean', context='', max_new_tokens=512, word_timestamps=False, transcript_mode=None):
        del word_timestamps, transcript_mode
        lang = 'Korean' if str(language).lower() in ('ko', 'korean') else str(language)
        raw = self.session.transcribe(audio, language=lang, context=context, max_new_tokens=int(max_new_tokens))
        return AsrResult(text=str(getattr(raw, 'text', '') or '').strip(), words=[])


def load_asr_backend(model_path, *, transcript_mode='clean'):
    model_type = detect_model_type(model_path)
    if model_type == 'cohere_asr_v2':
        import os
        address = os.environ.get('LOCAL_MEETING_WARM_ASR')
        if address:
            from warm_asr import connect
            try:
                return connect(address, model_path, transcript_mode)
            except OSError:
                pass
        return CohereTranscribe2Backend(model_path, transcript_mode=transcript_mode)
    return Qwen3AsrBackend(model_path)
