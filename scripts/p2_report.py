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
from p2_schema import SCHEMA_VERSION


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


def _number(value):
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def build_report(root, reference=None):
    root = Path(root)
    metrics = _read(root / 'metrics.json') or {}
    diagnostics = _read(root / 'diagnostics.json') or {}
    preview = (diagnostics.get('previewTiming') or {}).get('summary') if isinstance(diagnostics.get('previewTiming'), dict) else None
    inference = summarize_inference(metrics.get('inference'))
    accuracy = None
    if reference:
        from evaluate_quality import evaluate
        transcript = _read(root / 'transcript.json')
        if transcript is not None:
            try:
                accuracy = evaluate(reference, transcript)
            except (ValueError, KeyError) as error:
                accuracy = {'error': str(error)}
    integrity_raw = metrics.get('integrity') if isinstance(metrics.get('integrity'), dict) else {}
    integrity = {key: _number(integrity_raw.get(key)) for key in ('wavLost', 'duplicateFinals', 'editLoss', 'autoApplied')}
    quality = {
        'cer': accuracy.get('CER') if isinstance(accuracy, dict) and 'error' not in accuracy else None,
        'recognitionCer': accuracy.get('recognitionCER') if isinstance(accuracy, dict) and 'error' not in accuracy else None,
        'silenceFalseFinals': _number(metrics.get('silenceFalseFinals')),
    }
    for key in ('missedSpeechRate', 'falseCandidatesPer10Min'):
        value = _number(metrics.get(key))
        if value is not None:
            quality[key] = value
    display = {
        'firstLatencyMs': preview.get('firstDisplayLatencyMs') if isinstance(preview, dict) else None,
        'updateIntervalMs': preview.get('updateIntervalMs') if isinstance(preview, dict) else None,
    }
    report = {
        'schemaVersion': SCHEMA_VERSION,
        'audio': _audio(root),
        'inference': inference,
        'display': display,
        'quality': quality,
        'integrity': integrity,
        'memory': {'combinedPeakRssBytes': _number(metrics.get('combinedPeakRssBytes'))},
        'recovery': metrics.get('recovery') if isinstance(metrics.get('recovery'), dict) else None,
        'timings': metrics.get('timings') if isinstance(metrics.get('timings'), dict) else None,
        'previewTiming': preview,
        'diarization': _diarization(root),
        'failed': bool(metrics.get('failed', False)),
        'peakRssBytes': metrics.get('peak_rss_bytes'),
        'accuracy': accuracy,
    }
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
