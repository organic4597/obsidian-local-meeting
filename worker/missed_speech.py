"""Find speech not covered by accepted transcript segments, without changing notes."""
import unicodedata
import wave
from pathlib import Path


def merge_intervals(intervals):
    ordered = sorted((max(0.0, float(a)), float(b)) for a, b in intervals if b > a)
    merged = []
    for a, b in ordered:
        if merged and a <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return merged


def intersect_intervals(a, b):
    a = merge_intervals(a)
    b = merge_intervals(b)
    out = []
    i = j = 0
    while i < len(a) and j < len(b):
        lo = max(a[i][0], b[j][0])
        hi = min(a[i][1], b[j][1])
        if hi > lo:
            out.append((lo, hi))
        if a[i][1] < b[j][1]:
            i += 1
        else:
            j += 1
    return out


def subtract_intervals(base, removed):
    base = merge_intervals(base)
    removed = merge_intervals(removed)
    out = []
    j = 0
    for a, b in base:
        cursor = a
        while j < len(removed) and removed[j][1] <= cursor:
            j += 1
        k = j
        while k < len(removed) and removed[k][0] < b:
            ra, rb = removed[k]
            if ra > cursor:
                out.append((cursor, min(ra, b)))
            cursor = max(cursor, rb)
            if cursor >= b:
                break
            k += 1
        if cursor < b:
            out.append((cursor, b))
    return [(a, b) for a, b in out if b > a]


def protected_intervals(meeting):
    """User-deleted or locked ranges are never proposed again."""
    if not isinstance(meeting, dict):
        return []
    anchors = meeting.get('anchors') or {}
    protected = []
    for segment in meeting.get('segments', []):
        if not isinstance(segment, dict):
            continue
        anchor = anchors.get(segment.get('id')) or {}
        if anchor.get('deleted') or anchor.get('locked') or segment.get('textLocked') or segment.get('speakerLocked'):
            try:
                protected.append((float(segment['start']), float(segment['end'])))
            except (KeyError, TypeError, ValueError):
                pass
    return protected


def speech_from_turns(turns):
    return merge_intervals((turn.get('start', 0), turn.get('end', 0)) for turn in turns if isinstance(turn, dict))


def dominant_speaker(turns, start, end):
    durations = {}
    for turn in turns:
        if not isinstance(turn, dict):
            continue
        speaker = turn.get('speaker')
        if not isinstance(speaker, str):
            continue
        overlap = max(0.0, min(end, turn.get('end', 0)) - max(start, turn.get('start', 0)))
        if overlap > 0:
            durations[speaker] = durations.get(speaker, 0.0) + overlap
    if not durations:
        return 'unknown'
    ranked = sorted(durations.items(), key=lambda item: -item[1])
    if len(ranked) > 1 and ranked[0][1] == ranked[1][1]:
        return 'overlap'
    return ranked[0][0]


def detect_gaps(segments, turns, *, meeting=None, duration_ms=None, min_speech_ms=250, max_speech_ms=24000, min_ratio=0.0):
    """Return uncovered speech candidates with their overlap seconds and window ratio.

    ``turns`` may be diarization turns or local energy intervals (``speaker`` omitted).
    Overlapping turns are merged so repeated activity is counted once.
    """
    speech = merge_intervals((turn.get('start', 0), turn.get('end', 0)) for turn in turns if isinstance(turn, dict))
    if not speech:
        return []
    if duration_ms is None:
        duration_ms = max([b for _, b in speech] + [float(s.get('end', 0)) for s in segments if isinstance(s, dict)] + [0.0])
    coverage = []
    for segment in segments:
        if not isinstance(segment, dict):
            continue
        if str(segment.get('text', '')).strip():
            coverage.append((float(segment.get('start', 0)), float(segment.get('end', 0))))
    windows = subtract_intervals([(0.0, float(duration_ms))], merge_intervals(coverage + protected_intervals(meeting)))
    candidates = []
    for window_start, window_end in windows:
        width = window_end - window_start
        if width <= 0:
            continue
        for start, end in intersect_intervals(speech, [(window_start, window_end)]):
            overlap = end - start
            ratio = overlap / width
            if overlap < min_speech_ms or overlap > max_speech_ms or ratio < min_ratio:
                continue
            a, b = int(round(start)), int(round(end))
            candidates.append({
                'id': f'gap_{a:012d}_{b:012d}', 'start': a, 'end': b,
                'speechMs': int(round(overlap)), 'ratio': round(ratio, 4),
                'windowStart': int(round(window_start)), 'windowEnd': int(round(window_end)),
                'speaker': dominant_speaker(turns, a, b),
            })
    candidates.sort(key=lambda item: (item['start'], item['end']))
    return candidates


def energy_intervals(path, *, threshold_dbfs=-50.0, frame_ms=20, bridge_ms=120, min_speech_ms=200):
    """Local energy-only speech candidate detection used when diarization is disabled."""
    import numpy as np
    path = Path(path)
    threshold = 10 ** (threshold_dbfs / 20)
    width = max(1, 16000 * frame_ms // 1000)
    active = np.empty(0, dtype=bool)
    with wave.open(str(path), 'rb') as audio:
        if (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) != (16000, 1, 2):
            raise ValueError('PCM16 16kHz mono required')
        blocks = []
        while True:
            data = audio.readframes(width * 500)
            if not data:
                break
            samples = np.frombuffer(data, dtype='<i2').astype(np.float32) / 32768
            frames = len(samples) // width
            if frames:
                blocks.append(np.sqrt(np.mean(samples[:frames * width].reshape(frames, width) ** 2, axis=1)) >= threshold)
        if blocks:
            active = np.concatenate(blocks)
    if not len(active):
        return []
    padded = np.r_[False, active, False].astype(np.int8)
    edges = np.flatnonzero(np.diff(padded))
    intervals = [(int(a) * frame_ms, int(b) * frame_ms) for a, b in zip(edges[::2], edges[1::2])]
    bridged = []
    for start, end in intervals:
        if bridged and start - bridged[-1][1] <= bridge_ms:
            bridged[-1] = (bridged[-1][0], end)
        else:
            bridged.append((start, end))
    return [(a, b) for a, b in bridged if b - a >= min_speech_ms]


def normalize_text(text):
    return ''.join(ch for ch in unicodedata.normalize('NFC', text).casefold() if unicodedata.category(ch)[0] in ('L', 'N'))


def is_duplicate_text(text, neighbors):
    normalized = normalize_text(text)
    if not normalized:
        return True
    for neighbor in neighbors:
        other = normalize_text(neighbor)
        if not other:
            continue
        if normalized == other:
            return True
        if len(normalized) >= 2 and normalized in other:
            return True
        if len(other) >= 2 and other in normalized:
            return True
    return False


def acceptable_text(text, neighbors=(), min_chars=2):
    normalized = normalize_text(text)
    if len(normalized) < min_chars:
        return False
    return not is_duplicate_text(text, neighbors)
