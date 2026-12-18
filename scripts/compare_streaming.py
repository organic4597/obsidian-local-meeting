#!/usr/bin/env python3
"""Evaluate local benchmark reports against the P2 acceptance table.

Reports contain measurements plus options; missing required measurements never
pass. A candidate that only improves previews may be accepted only with a P1
final decode and a combined memory measurement inside the limit.
"""
import argparse
import json
from pathlib import Path


def _number(report, *path):
    value = report
    for key in path:
        if not isinstance(value, dict) or key not in value:
            return None
        value = value[key]
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _ratio_reduction(baseline, candidate):
    if baseline is None or candidate is None or baseline <= 0:
        return None
    return (baseline - candidate) / baseline


def _gate(checks, name, passed, detail):
    checks.append({'name': name, 'passed': bool(passed), 'detail': detail})


def evaluate_candidate(baseline, candidate, options=None):
    options = options or {}
    checks = []
    required = [
        ('display', 'firstLatencyMs', 'p95'),
        ('display', 'updateIntervalMs', 'p95'),
        ('display', 'updateIntervalMs', 'max'),
        ('inference', 'cumulativeSeconds'),
    ]
    missing = ['.'.join(path) for path in required if _number(candidate, *path) is None]
    for path in [('display', 'firstLatencyMs', 'p95'), ('display', 'updateIntervalMs', 'p95'), ('display', 'updateIntervalMs', 'max'), ('inference', 'cumulativeSeconds')]:
        if _number(baseline, *path) is None and '.'.join(path) not in missing:
            missing.append('baseline.' + '.'.join(path))
    if missing:
        return {'decision': 'hold', 'adopted': False, 'reasons': ['missing measurements: ' + ', '.join(missing)], 'checks': checks}

    integrity = candidate.get('integrity', {})
    failures = {key: integrity.get(key) for key in ('wavLost', 'duplicateFinals', 'editLoss', 'autoApplied') if isinstance(integrity.get(key), (int, float)) and integrity[key] > 0}
    _gate(checks, 'integrity', not failures, 'zero loss, duplicate finals and unapproved changes' if not failures else f'failures: {failures}')

    first = _number(candidate, 'display', 'firstLatencyMs', 'p95')
    base_first = _number(baseline, 'display', 'firstLatencyMs', 'p95')
    first_ok = first is not None and first <= 1000 and base_first is not None and first <= base_first * .7
    _gate(checks, 'first-display', first_ok, f'p95={first}ms, baseline={base_first}ms (need <=1000ms and >=30% lower)')

    update_p95 = _number(candidate, 'display', 'updateIntervalMs', 'p95')
    update_max = _number(candidate, 'display', 'updateIntervalMs', 'max')
    _gate(checks, 'continuous-update', update_p95 <= 2000 and update_max <= 3000, f'p95={update_p95}ms, max={update_max}ms (need p95<=2000, max<=3000)')

    inference = _number(candidate, 'inference', 'cumulativeSeconds')
    base_inference = _number(baseline, 'inference', 'cumulativeSeconds')
    inference_ok = inference is not None and base_inference is not None and base_inference > 0 and inference <= base_inference * 1.2
    _gate(checks, 'inference-budget', inference_ok, f'candidate={inference}s, baseline={base_inference}s (allowed <=1.2x)')

    cer = _number(candidate, 'quality', 'cer')
    base_cer = _number(baseline, 'quality', 'cer')
    cer_ok = cer is not None and base_cer is not None and cer - base_cer <= .005
    _gate(checks, 'korean-quality', cer_ok, f'CER delta={None if cer is None or base_cer is None else cer - base_cer} (allowed <=0.5pp)')
    false_finals = _number(candidate, 'quality', 'silenceFalseFinals')
    _gate(checks, 'silence', false_finals == 0, f'silence false finals={false_finals} (must be 0)')

    if 'missedSpeechRate' in (baseline.get('quality') or {}) or 'missedSpeechRate' in (candidate.get('quality') or {}):
        base_missed = _number(baseline, 'quality', 'missedSpeechRate')
        missed = _number(candidate, 'quality', 'missedSpeechRate')
        if missed is None or base_missed is None:
            _gate(checks, 'missed-speech', False, 'missing missed speech measurements')
        else:
            reduction = _ratio_reduction(base_missed, missed)
            ok = (base_missed == 0 and missed == 0) or (reduction is not None and reduction >= .3)
            false_candidates = _number(candidate, 'quality', 'falseCandidatesPer10Min')
            _gate(checks, 'missed-speech', ok and false_candidates is not None and false_candidates <= 1, f'relative reduction={reduction}, false candidates/10min={false_candidates}')

    if options.get('previewOnlyFallback'):
        _gate(checks, 'final-quality-fallback', bool(options.get('finalUsesP1')), 'preview-only candidate must use P1 for final decode')
        combined = _number(candidate, 'memory', 'combinedPeakRssBytes')
        limit = _number(options, 'memoryLimitBytes')
        _gate(checks, 'combined-memory', combined is not None and limit is not None and combined <= limit, f'combined={combined}, limit={limit}')

    recovery = candidate.get('recovery', {})
    if options.get('requireRecovery'):
        ok = recovery.get('forcedKill') == 'pass' and recovery.get('sleepWake') == 'pass' and recovery.get('reconnect') == 'pass' and recovery.get('duplicateResponse') == 'pass'
        _gate(checks, 'recovery', ok, 'forced kill, sleep, reconnect and duplicate response must pass')

    failed = [check['name'] for check in checks if not check['passed']]
    adopted = not failed and bool(checks)
    return {'decision': 'adopt' if adopted else 'reject', 'adopted': adopted, 'reasons': [f"{c['name']}: {c['detail']}" for c in checks if not c['passed']] or ['all measured gates passed'], 'checks': checks}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--baseline', required=True)
    parser.add_argument('--candidate', required=True)
    parser.add_argument('--options')
    parser.add_argument('--output')
    args = parser.parse_args()
    baseline = json.loads(Path(args.baseline).read_text())
    candidate = json.loads(Path(args.candidate).read_text())
    options = json.loads(Path(args.options).read_text()) if args.options else {}
    result = evaluate_candidate(baseline, candidate, options)
    encoded = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        Path(args.output).write_text(encoded + '\n')
    print(encoded)


if __name__ == '__main__':
    main()
