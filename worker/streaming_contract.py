"""Versioned streaming transcript contract with generation-based failure recovery.

Pure protocol state for incremental ASR engines: start/ready capability check,
contiguous append frames, monotonic partial revisions, deduplicated finals,
transactional persist+cursor updates, and P1 fallback after two consecutive
engine generations fail. No audio, text or file paths are written here.
"""
from dataclasses import dataclass

PROTOCOL_VERSION = 1
SAMPLE_RATE = 16000
MAX_TEXT = 10000
MAX_APPEND_MS = 32000


class ContractError(ValueError):
    pass


def _int(value, name, minimum=0):
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise ContractError(f'Invalid {name}')
    return value


def _frame_range(start, end):
    _int(start, 'startFrame')
    _int(end, 'endFrame', 1)
    if end <= start:
        raise ContractError('Frame range must move forward')
    return start, end


def start_message(meeting_id, generation=0, *, sample_rate=SAMPLE_RATE, language='ko', protocol=PROTOCOL_VERSION):
    if not isinstance(meeting_id, str) or not meeting_id or len(meeting_id) > 200:
        raise ContractError('Invalid meeting id')
    _int(generation, 'generation')
    if sample_rate != SAMPLE_RATE:
        raise ContractError('Only 16kHz PCM is supported')
    if not isinstance(language, str) or not language or len(language) > 35:
        raise ContractError('Invalid language')
    return {'type': 'start', 'protocol': protocol, 'meetingId': meeting_id, 'generation': generation, 'sampleRate': sample_rate, 'language': language}


def validate_start(message):
    if not isinstance(message, dict) or message.get('type') != 'start':
        raise ContractError('Expected start')
    if message.get('protocol') != PROTOCOL_VERSION:
        raise ContractError('Unsupported protocol')
    start_message(message.get('meetingId'), message.get('generation'), sample_rate=message.get('sampleRate'), language=message.get('language'))
    return message


def ready_message(*, protocol=PROTOCOL_VERSION, incremental=True, word_timestamps=True, max_input_ms=30000, supported_rate=SAMPLE_RATE):
    _int(max_input_ms, 'maxInputMs', 1)
    return {'type': 'ready', 'protocol': protocol, 'incremental': bool(incremental), 'wordTimestamps': bool(word_timestamps), 'maxInputMs': max_input_ms, 'sampleRate': supported_rate}


def validate_ready(message, start):
    validate_start(start)
    if not isinstance(message, dict) or message.get('type') != 'ready':
        raise ContractError('Expected ready')
    if message.get('protocol') != start['protocol'] or message.get('sampleRate') != start['sampleRate']:
        raise ContractError('Engine capabilities do not match')
    if not message.get('incremental') or not isinstance(message.get('wordTimestamps'), bool) or not isinstance(message.get('maxInputMs'), int) or message['maxInputMs'] < MAX_APPEND_MS // 2:
        raise ContractError('Engine does not satisfy incremental contract')
    return message


def append_message(sequence, start_frame, end_frame, samples):
    _int(sequence, 'sequence', 1)
    start_frame, end_frame = _frame_range(start_frame, end_frame)
    _int(samples, 'samples', 1)
    if end_frame - start_frame != samples:
        raise ContractError('PCM sample count does not match frames')
    if (end_frame - start_frame) / 16 > MAX_APPEND_MS:
        raise ContractError('Append exceeds input limit')
    return {'type': 'append', 'sequence': sequence, 'startFrame': start_frame, 'endFrame': end_frame, 'samples': samples}


def partial_message(utterance_id, revision, start_frame, end_frame, text):
    if not isinstance(utterance_id, str) or not utterance_id or len(utterance_id) > 100:
        raise ContractError('Invalid utterance id')
    _int(revision, 'revision', 1)
    start_frame, end_frame = _frame_range(start_frame, end_frame)
    if not isinstance(text, str) or len(text) > MAX_TEXT:
        raise ContractError('Invalid partial text')
    return {'type': 'partial', 'utteranceId': utterance_id, 'revision': revision, 'startFrame': start_frame, 'endFrame': end_frame, 'text': text}


def final_message(meeting_id, utterance_id, revision, start_frame, end_frame, text):
    if not isinstance(meeting_id, str) or not meeting_id:
        raise ContractError('Invalid meeting id')
    payload = partial_message(utterance_id, revision, start_frame, end_frame, text)
    return {**payload, 'type': 'final', 'meetingId': meeting_id}


def control_message(kind):
    if kind not in ('flush', 'close', 'flushed', 'closed'):
        raise ContractError('Unknown control message')
    return {'type': kind}


@dataclass
class SessionState:
    start: dict
    ready: dict
    generation: int = 0


class StreamingSession:
    """Protocol state machine driven by one engine generation at a time."""

    def __init__(self, meeting_id, *, persist=None, language='ko', generation=0):
        self.meeting_id = meeting_id
        self.language = language
        self.persist = persist
        self.generation = generation
        self.start = start_message(meeting_id, generation, language=language)
        self.ready = None
        self.next_sequence = 1
        self.next_frame = None
        self.last_frame = 0
        self.partials = {}
        self.final_ids = set()
        self.final_ranges = []
        self.last_final = None
        self.confirmed_cursor = 0
        self.failures = 0
        self.fallback = False
        self.closed = False

    def handshake(self, ready):
        validate_ready(ready, self.start)
        self.ready = ready
        self.next_sequence = 1
        self.next_frame = None
        return True

    def recover(self, unconfirmed_start_frame):
        """Switch generation after an engine failure; only unconfirmed audio is replayed."""
        if self.closed:
            raise ContractError('Session is closed')
        if self.fallback:
            raise ContractError('Meeting is frozen to P1')
        _int(unconfirmed_start_frame, 'unconfirmedStartFrame')
        if unconfirmed_start_frame < self.confirmed_cursor:
            raise ContractError('Confirmed audio cannot be replayed')
        self.generation += 1
        self.start = start_message(self.meeting_id, self.generation, language=self.language)
        self.ready = None
        self.next_sequence = 1
        self.next_frame = None
        self.last_frame = unconfirmed_start_frame
        self.partials.clear()
        return self.start

    def accepts(self, generation):
        return not self.closed and generation == self.generation and self.ready is not None

    def record_failure(self):
        """Count consecutive generation failures; two consecutive failures freeze this meeting to P1."""
        self.failures += 1
        if self.failures >= 2:
            self.fallback = True
        return self.fallback

    def record_success(self):
        self.failures = 0

    def append(self, sequence, start_frame, end_frame, samples):
        if not self.accepts(self.generation):
            raise ContractError('Engine is not ready')
        message = append_message(sequence, start_frame, end_frame, samples)
        if message['sequence'] != self.next_sequence:
            raise ContractError('Append sequence is out of order')
        if self.next_frame is None:
            if start_frame < self.confirmed_cursor:
                raise ContractError('Confirmed audio cannot be replayed')
        elif start_frame != self.next_frame:
            raise ContractError('Append frames are not contiguous')
        if end_frame - start_frame > self.ready['maxInputMs'] * 16:
            raise ContractError('Append exceeds engine input limit')
        self.next_sequence += 1
        self.next_frame = end_frame
        self.last_frame = end_frame
        return message

    def apply_partial(self, message):
        if not self.accepts(self.generation) or not isinstance(message, dict) or message.get('type') != 'partial':
            raise ContractError('Invalid partial message')
        payload = partial_message(message.get('utteranceId'), message.get('revision'), message.get('startFrame'), message.get('endFrame'), message.get('text'))
        previous = self.partials.get(payload['utteranceId'], 0)
        if payload['revision'] <= previous:
            return None
        self.partials[payload['utteranceId']] = payload['revision']
        return payload

    def apply_final(self, message):
        if not self.accepts(self.generation) or not isinstance(message, dict) or message.get('type') != 'final':
            raise ContractError('Invalid final message')
        payload = final_message(message.get('meetingId'), message.get('utteranceId'), message.get('revision'), message.get('startFrame'), message.get('endFrame'), message.get('text'))
        if payload['meetingId'] != self.meeting_id:
            raise ContractError('Final belongs to another meeting')
        ident = payload['utteranceId']
        if ident in self.final_ids:
            return None
        start, end = payload['startFrame'], payload['endFrame']
        for a, b in self.final_ranges:
            if start < b and end > a:
                raise ContractError('Final overlaps a confirmed utterance')
        if self.persist is not None:
            self.persist(payload, end)
        self.final_ids.add(ident)
        self.final_ranges.append((start, end))
        self.confirmed_cursor = max(self.confirmed_cursor, end)
        self.last_final = payload
        self.partials.pop(ident, None)
        self.record_success()
        return payload

    def flush(self):
        if not self.accepts(self.generation):
            raise ContractError('Engine is not ready')
        return {'type': 'flushed', 'lastFinal': self.last_final, 'cursorFrame': self.confirmed_cursor}

    def close(self):
        self.closed = True
        self.ready = None
        self.partials.clear()
        return control_message('closed')
