"""Monotonic timing helpers for local benchmark traces. Records numbers only, never text or paths."""
import time


def monotonic_ms():
    return time.monotonic() * 1000.0


def clock_offset(round_trip_start_ms, round_trip_end_ms, worker_monotonic_ms):
    """Estimate renderer_clock - worker_clock and the round-trip sample cost."""
    if round_trip_end_ms < round_trip_start_ms:
        raise ValueError('Round-trip timing moved backwards')
    rtt = round_trip_end_ms - round_trip_start_ms
    offset = (round_trip_start_ms + round_trip_end_ms) / 2 - worker_monotonic_ms
    return offset, rtt


def percentile(values, quantile):
    ordered = sorted(float(v) for v in values)
    if not ordered:
        return None
    if not 0 <= quantile <= 1:
        raise ValueError('Quantile must be between 0 and 1')
    position = (len(ordered) - 1) * quantile
    lower = int(position)
    upper = min(len(ordered) - 1, lower + 1)
    fraction = position - lower
    return ordered[lower] + (ordered[upper] - ordered[lower]) * fraction


def summarize_display(events, offset_ms=0.0):
    """Summarize display events after skipping unchanged content and separating background updates.

    Each event has kind ('first-display' or 'update'), at (monotonic ms), and
    optional hidden, audioMs and recordingMs values. Events with hidden=True
    are counted separately and excluded from foreground interval statistics.
    """
    normalized = []
    for event in events:
        if not isinstance(event, dict) or event.get('kind') not in ('first-display', 'update'):
            continue
        at = event.get('at')
        if not isinstance(at, (int, float)):
            continue
        normalized.append({**event, 'at': float(at) + offset_ms})
    normalized.sort(key=lambda item: item['at'])
    background = [event for event in normalized if event.get('hidden')]
    foreground = [event for event in normalized if not event.get('hidden')]
    first = [event for event in foreground if event['kind'] == 'first-display']
    intervals = []
    previous = None
    for event in foreground:
        if event['kind'] != 'update':
            continue
        if previous is not None:
            intervals.append(max(0.0, event['at'] - previous))
        previous = event['at']
    lags = [max(0.0, float(event['recordingMs']) - float(event['audioMs'])) for event in foreground if isinstance(event.get('recordingMs'), (int, float)) and isinstance(event.get('audioMs'), (int, float))]
    return {
        'firstDisplayCount': len(first),
        'foregroundUpdates': sum(event['kind'] == 'update' for event in foreground),
        'backgroundUpdates': len(background),
        'updateIntervalMs': {'count': len(intervals), 'p50': percentile(intervals, .5), 'p95': percentile(intervals, .95), 'max': max(intervals) if intervals else None},
        'displayLagMs': {'count': len(lags), 'p50': percentile(lags, .5), 'p95': percentile(lags, .95), 'max': max(lags) if lags else None},
    }
