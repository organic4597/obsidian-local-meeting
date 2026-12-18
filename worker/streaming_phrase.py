"""One bounded contextual ASR phrase. Only final phrases advance the durable cursor."""
from collections import deque
from statistics import median
import numpy as np

try:
    from .i18n import language_code,language_name
except ImportError:
    from i18n import language_code,language_name


class StreamingPhrase:
    """Legacy stateful streaming wrapper for mlx_qwen3_asr.Session."""

    def __init__(self, session, start, context, language='ko'):
        self.session = session
        self.start = start
        self.until = start
        self.rewrites = 0
        self.last_text = ''
        self.last_words = []
        self.state = session.init_streaming(
            context='', language=language_name(language), chunk_size_sec=1., max_context_sec=24., reuse_window_prefix=True
        )

    def step_seconds(self):
        return 1.0

    def feed(self, pcm, end):
        if end < self.until - 1e-5:
            raise ValueError('Streaming audio cannot move backwards')
        if abs(len(pcm) / 16000 - (end - self.until)) > .002:
            raise ValueError('Streaming PCM range is incomplete')
        self.session.feed_audio(pcm, self.state)
        self.until = end
        text = self.state.text.strip()
        if self.last_text and not text.startswith(self.last_text) and len(self.last_text) > 5:
            self.rewrites += 1
        self.last_text = text
        return text

    def finish(self):
        self.session.finish_streaming(self.state)
        self.last_text = self.state.text.strip()
        self.last_words = []
        return self.last_text


class PreviewSchedule:
    """Choose the next preview audio threshold.

    ``p1`` keeps the released 3-4 second cadence. ``adaptive`` derives the
    interval from the median recent inference cost and the remaining display
    deadline. It is opt-in until local measurements confirm both the display
    gap and cumulative inference budgets.
    """

    def __init__(self, mode='p1', *, window=3, max_gap=3.0, min_interval=1.0):
        self.mode = mode if mode in ('p1', 'adaptive') else 'p1'
        self.costs = deque(maxlen=max(1, int(window)))
        self.max_gap = max_gap
        self.min_interval = min_interval
        self.last_cost = 0.0

    def record(self, seconds):
        self.last_cost = max(0.0, float(seconds))
        self.costs.append(self.last_cost)

    def cost(self):
        return median(self.costs) if self.costs else 0.0

    def interval(self, elapsed):
        if elapsed < 1:
            return 1.0
        if self.mode == 'p1':
            # Keep the first preview fast. Leave headroom for concurrent processing.
            if self.last_cost >= .65:
                return 4.0
            return 3.0 if elapsed < 4 or (elapsed < 8 and self.last_cost < .25) else 4.0
        return max(self.min_interval, self.max_gap - self.cost())


class GrowingPhrase:
    """Bounded growing-phrase re-decoder for fast batch-native MLX models (Cohere Transcribe 2).

    Skip superseded previews, retaining every sample for the timestamped final decode.
    """

    def __init__(self, backend, start, transcript_mode='clean', language='ko', scheduler='p1'):
        self.backend = backend
        self.start = start
        self.until = start
        self.transcript_mode = transcript_mode
        self.language = language_code(language)
        self.rewrites = 0
        self.last_text = ''
        self.last_words = []
        self._chunks = []
        self.schedule = PreviewSchedule(scheduler)
        self.last_cost = 0.0

    def step_seconds(self):
        return self.schedule.interval(self.until - self.start)

    def target(self, available, closed):
        if closed:
            return max(self.until, available)
        if available - self.until < self.step_seconds() - 1e-5:
            return None
        # This model re-decodes a whole prefix. Jump directly to the newest
        # available prefix when we have fallen behind, never drop audio.
        if available - self.start >= 20 - 1e-5:
            return None
        return available

    def _buffer(self):
        if not self._chunks:
            return np.zeros(0, dtype=np.float32)
        if len(self._chunks) == 1:
            return self._chunks[0]
        return np.concatenate(self._chunks)

    def append(self, pcm, end):
        if end < self.until - 1e-5:
            raise ValueError('Streaming audio cannot move backwards')
        if abs(len(pcm) / 16000 - (end - self.until)) > .002:
            raise ValueError('Streaming PCM range is incomplete')
        if len(pcm):
            self._chunks.append(np.asarray(pcm, dtype=np.float32))
        self.until = end

    def feed(self, pcm, end):
        import time
        self.append(pcm, end)
        started = time.monotonic()
        buf = self._buffer()
        if not len(buf):
            return self.last_text
        res = self.backend.transcribe(
            (buf, 16000),
            language=self.language,
            word_timestamps=False,
            transcript_mode=self.transcript_mode,
        )
        self.last_cost = time.monotonic() - started
        self.schedule.record(self.last_cost)
        text = res.text.strip()
        if self.last_text and not text.startswith(self.last_text) and len(self.last_text) > 5:
            self.rewrites += 1
        self.last_text = text
        return text

    def finish(self):
        buf = self._buffer()
        if not len(buf):
            self.last_words = []
            return self.last_text
        res = self.backend.transcribe(
            (buf, 16000),
            language=self.language,
            word_timestamps=True,
            transcript_mode=self.transcript_mode,
        )
        self.last_text = res.text.strip()
        self.last_words = list(res.words)
        return self.last_text


def relabel_recent(revisions, turns, processed, emit, session):
    from live_speakers import speaker_at
    # Keep the newest 5 s provisional; this never holds up ASR or advances its cursor.
    recent = revisions.recent(round((processed-120)*1000)) if hasattr(revisions,'recent') else revisions.all()
    for old in recent:
        if old['start'] < (processed - 120) * 1000 or old['end'] > (processed - 5) * 1000:
            continue
        if old.get('speakerLocked'):
            continue
        speaker = speaker_at(turns, old['start'], old['end'])
        value = revisions.put({**old, 'speaker': speaker, 'speakerState': 'overlap' if speaker == 'overlap' else 'unknown'})
        if value:
            emit({'type': 'segment', 'session': session, 'segment': value})
