"""Shared versioned schema for local P2 benchmark reports and candidate judging."""
SCHEMA_VERSION = 'p2-benchmark/v1'

REQUIRED_MEASUREMENTS = (
    ('display', 'firstLatencyMs', 'p95'),
    ('display', 'updateIntervalMs', 'p95'),
    ('display', 'updateIntervalMs', 'max'),
    ('inference', 'cumulativeSeconds'),
    ('quality', 'cer'),
    ('quality', 'silenceFalseFinals'),
    ('integrity', 'wavLost'),
    ('integrity', 'duplicateFinals'),
    ('integrity', 'editLoss'),
    ('integrity', 'autoApplied'),
)


def valid_report(report):
    return isinstance(report, dict) and report.get('schemaVersion') == SCHEMA_VERSION
