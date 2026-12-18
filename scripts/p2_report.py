#!/usr/bin/env python3
"""Recompute a local P2 baseline report from one session directory.

Only numeric metrics and counts are included: no transcript text or file paths.
"""
import argparse
import json
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'worker'))
sys.path.insert(0, str(ROOT / 'scripts'))
from timing import percentile


def _read(path):
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return None


def summarize_inference(entries):
    entries = [entry for entry in entries or [] if isinstance(entry, dict)]
    groups = {'provisional': [], 'final': []}
    for entry in entries:
        key = 'final' if entry.get('kind') == 'final' or entry.get('provisional') is False else 'provisional'
        seconds = entry.get('processingSeconds')
        if isinstance(seconds, (int, float)):
            groups[key].append(float(seconds))
    all_seconds = groups['provisional'] + groups['final']
    waits = [float(entry['waitMs']) for entry in entries if isinstance(entry.get('waitMs'), (int, float))]
    return {
        'calls': len(entries),
        'provisionalCalls': len(groups['provisional']),
        'finalCalls': len(groups['final']),
        'cumulativeSeconds': round(sum(all_seconds), 4),
        'processingSeconds': {'p50': percentile(all_seconds, .5), 'p95': percentile(all_seconds, .95), 'max': max(all_seconds) if all_seconds else None},
        'provisionalSeconds': {'p50': percentile(groups['provisional'], .5), 'p95': percentile(groups['provisional'], .95)},
        'finalSeconds': {'p50': percentile(groups['final'], .5), 'p95': percentile(groups['final'], .95)},
        'waitMs': {'p50': percentile(waits, .5), 'p95': percentile(waits, .95)},
    }


def _audio(root):
    path = root / 'recording.wav'
    if not path.exists():
        return {'seconds': None, 'recordingBytes': 0, 'sessionBytes': 0}
    try:
        with wave.open(str(path), 'rb') as audio:
            seconds = audio.getnframes() / audio.getframerate()
    except (OSError, wave.Error, ZeroDivisionError):
        seconds = None
    session_bytes = sum(item.stat().st_size for item in root.rglob('*') if item.is_file())
    return {'seconds': round(seconds, 3) if seconds is not None else None, 'recordingBytes': path.stat().st_size, 'sessionBytes': session_bytes}


def _diarization(root):
    ledger = _read(root / 'postprocess-v1.json') or {}
    artifact = (ledger.get('stages', {}).get('diarization') or {}).get('artifact')
    if not isinstance(artifact, str) or not artifact.startswith('postprocess/artifacts/') or '..' in artifact.split('/'):
        return None
    result = _read(root / artifact)
    if not isinstance(result, dict):
        return None
    event = result.get('event') if isinstance(result.get('event'), dict) else {}
    processing = event.get('processingSeconds', result.get('processingSeconds'))
    if not isinstance(processing, (int, float)):
        return None
    timings = event.get('timings') if isinstance(event.get('timings'), dict) else {}
    return {
        'processingSeconds': processing,
        'detectedSpeakers': event.get('detectedSpeakers'),
        'timings': {key: value for key, value in timings.items() if isinstance(value, (int, float))},
    }


def build_report(root, reference=None):
    root = Path(root)
    metrics = _read(root / 'metrics.json') or {}
    diagnostics = _read(root / 'diagnostics.json') or {}
    report = {
        'schemaVersion': 1,
        'audio': _audio(root),
        'inference': summarize_inference(metrics.get('inference')),
        'timings': metrics.get('timings') if isinstance(metrics.get('timings'), dict) else None,
        'previewTiming': (diagnostics.get('previewTiming') or {}).get('summary') if isinstance(diagnostics.get('previewTiming'), dict) else None,
        'diarization': _diarization(root),
        'failed': bool(metrics.get('failed', False)),
        'peakRssBytes': metrics.get('peak_rss_bytes'),
        'accuracy': None,
    }
    if reference:
        from evaluate_quality import evaluate
        transcript = _read(root / 'transcript.json')
        if transcript is not None:
            try:
                report['accuracy'] = evaluate(reference, transcript)
            except (ValueError, KeyError) as error:
                report['accuracy'] = {'error': str(error)}
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--session', required=True)
    parser.add_argument('--reference')
    parser.add_argument('--output')
    args = parser.parse_args()
    reference = _read(args.reference) if args.reference else None
    report = build_report(args.session, reference)
    encoded = json.dumps(report, ensure_ascii=False, indent=2)
    if args.output:
        Path(args.output).write_text(encoded + '\n')
    print(encoded)


if __name__ == '__main__':
    main()
