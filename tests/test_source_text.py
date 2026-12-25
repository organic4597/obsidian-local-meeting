import json, sys, tempfile, threading, time, unittest, wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'worker'))
from asr_backend import AsrResult
from endpoints import PauseHistory
from source_audio import SourceAudioWriter, read_source_pcm, source_frames
from text_worker import source_cursors


class SourceTextHelpers(unittest.TestCase):
    def test_source_frames_and_ranges_are_readable_while_writer_is_open(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            writer = SourceAudioWriter(root, 16000)
            mic = (np.sin(np.linspace(0, 300 * 2 * np.pi, 16000)) * 0.1 * 32767).astype('<i2').tobytes()
            system = (np.sin(np.linspace(0, 440 * 2 * np.pi, 16000)) * 0.2 * 32767).astype('<i2').tobytes()
            writer.append(mic[:16000], system[:16000])
            self.assertEqual(source_frames(root, 'microphone'), 8000)
            self.assertEqual(source_frames(root, 'system'), 8000)
            chunk = read_source_pcm(root, 'system', 0.0, 0.5)
            self.assertEqual(len(chunk), 8000)
            self.assertAlmostEqual(float(np.max(np.abs(chunk))), 0.2, places=2)
            with self.assertRaises(ValueError):
                read_source_pcm(root, 'system', 0.0, 1.0)
            writer.close()

    def test_microphone_pause_history_suppresses_low_frequency_rumble(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            hints = PauseHistory(root, 'pause-hints-microphone.u8')
            rumble = (np.sin(np.linspace(0, 40 * 2 * np.pi, 16000)) * 0.05).astype(np.float32)
            tone = (np.sin(np.linspace(0, 300 * 2 * np.pi, 16000)) * 0.05).astype(np.float32)
            hints.add(rumble, 0, quiet_dbfs=-42, speech_band=True)
            hints.add(tone, 1, quiet_dbfs=-42, speech_band=True)
            pauses = hints.pauses(0, 2, minimum=.5)
            self.assertTrue(any(a < 1 and b <= 1.01 for a, b in pauses))
            self.assertFalse(any(a >= 1 for a, b in pauses))

    def test_source_cursors_use_stable_timestamps_per_track(self):
        saved = [
            {'source': 'microphone', 'end': 2500, 'textState': 'stable'},
            {'source': 'microphone', 'end': 4000, 'textState': 'provisional'},
            {'source': 'system', 'end': 5000, 'textState': 'stable'},
        ]
        self.assertEqual(source_cursors(saved), {'microphone': 2.5, 'system': 5.0})
        self.assertEqual(source_cursors([], 1.5), {'microphone': 1.5, 'system': 1.5})

    def test_adaptive_microphone_threshold_keeps_quiet_speech(self):
        with tempfile.TemporaryDirectory() as tmp:
            hints = PauseHistory(Path(tmp), 'adaptive.u8')
            silence = np.zeros(16000, dtype=np.float32)
            quiet_tone = (np.sin(np.linspace(0, 300 * 2 * np.pi, 16000)) * 0.01).astype(np.float32)
            hints.add(silence, 0, quiet_dbfs=None, speech_band=True)
            hints.add(quiet_tone, 1, quiet_dbfs=None, speech_band=True)
            pauses = hints.pauses(0, 2, minimum=.5)
            self.assertTrue(any(a < .5 and b <= 1.01 for a, b in pauses))
            self.assertFalse(any(a >= 1 for a, b in pauses))

    def test_microphone_soft_gain_boosts_quiet_audio_without_exceeding_full_scale(self):
        from text_worker import microphone_asr_audio
        quiet = (np.sin(np.linspace(0, 300 * 2 * np.pi, 16000)) * 0.01).astype(np.float32)
        boosted = microphone_asr_audio(quiet)
        self.assertGreater(float(np.sqrt(np.mean(boosted ** 2))), float(np.sqrt(np.mean(quiet ** 2))) * 2.5)
        self.assertLessEqual(float(np.max(np.abs(boosted))), 1.0)

    def test_phantom_microphone_turns_are_clipped_to_microphone_transcript_spans(self):
        from community_diarize import _clip_turns, _transcript_spans
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'transcript.json').write_text(json.dumps({'segments': [
                {'source': 'microphone', 'start': 1000, 'end': 2000, 'text': '로컬 발화'},
                {'source': 'microphone', 'start': 3000, 'end': 4000, 'text': ''},
                {'source': 'system', 'start': 0, 'end': 5000, 'text': '온라인 발화'},
            ]}))
            spans = _transcript_spans(root, 'microphone')
            self.assertEqual(spans, [(1000, 2000)])
            turns = [
                {'start': 0, 'end': 5000, 'speaker': 'local_SPEAKER_00', 'source': 'microphone'},
                {'start': 1500, 'end': 1800, 'speaker': 'local_SPEAKER_01', 'source': 'microphone'},
            ]
            clipped = _clip_turns(turns, spans)
            self.assertTrue(clipped)
            self.assertTrue(all(t['start'] >= 1000 and t['end'] <= 2000 for t in clipped))
            (root / 'transcript.json').write_text(json.dumps({'segments': [{'start': 0, 'end': 1000, 'text': 'legacy'}]}))
            self.assertIsNone(_transcript_spans(root, 'microphone'))

    def test_plan_finds_speech_after_a_long_initial_silence_on_stop(self):
        with tempfile.TemporaryDirectory() as tmp:
            hints = PauseHistory(Path(tmp))
            silence = np.zeros(16000, dtype=np.float32)
            tone = (np.sin(np.linspace(0, 300 * 2 * np.pi, 16000)) * 0.05).astype(np.float32)
            for second in range(30):
                hints.add(silence, second)
            hints.add(tone, 30)
            plan = hints.plan(0, 31, True)
            self.assertIsNotNone(plan)
            start, end, consumed, closed = plan
            self.assertGreater(start, 29)
            self.assertGreater(end, 30)
            self.assertTrue(closed)


class BlockingStdin:
    def __iter__(self):
        return self

    def __next__(self):
        while True:
            time.sleep(.05)


class FakeSourceCapture:
    def __init__(self, root, emit, **kwargs):
        self.root = Path(root)
        self.emit = emit
        self.rate = 16000
        self.stop_event = threading.Event()
        self.finished = threading.Event()
        self.error = None
        self.thread = None
        self.writer = None
        self.diagnostics = {
            'device': 'fake source capture', 'sampleRate': 16000, 'channels': 1,
            'rmsDbfs': -20, 'peakDbfs': -6, 'clippedSamples': 0, 'samples': 0,
            'inputErrors': 0, 'lastInputError': '', 'inputErrorRanges': [],
            'deviceSwitches': 0, 'lastDeviceSwitch': '', 'sourceSeparated': True,
            'captureWallTimeMs': 1,
        }

    def start(self):
        self.writer = SourceAudioWriter(self.root, 16000)

        def produce():
            for index in range(4):
                system = (np.sin(np.linspace(0, 440 * 2 * np.pi, 16000)) * 0.2 * 32767).astype('<i2').tobytes()
                if index == 1:
                    mic = (np.sin(np.linspace(0, 300 * 2 * np.pi, 16000)) * 0.01 * 32767).astype('<i2').tobytes()
                else:
                    mic = bytes(32000)
                self.writer.append(mic, system)
                self.emit({'type': 'audio', 'path': f'@wav-{index * 16000}-{(index + 1) * 16000}',
                           'start': index * 1000, 'end': (index + 1) * 1000})
                time.sleep(.01)
            self.stop_event.set()

        self.thread = threading.Thread(target=produce, daemon=True)
        self.thread.start()

    def stop(self):
        if self.finished.is_set():
            return
        if self.writer is not None:
            self.writer.close()
        self.finished.set()


class FakeSourceBackend:
    model_type = 'cohere_asr_v2'
    supports_streaming = True
    supports_native_word_timestamps = False

    def __init__(self):
        self.calls = []

    def transcribe(self, audio, **options):
        pcm = np.asarray(audio[0], dtype=np.float32)
        rms = float(np.sqrt(np.mean(pcm * pcm))) if len(pcm) else 0.0
        self.calls.append(rms)
        return AsrResult('온라인 발화' if rms > .08 else '로컬 발화', [])


class SourceStreamIntegration(unittest.TestCase):
    def test_text_worker_transcribes_microphone_and_system_tracks_separately(self):
        import text_worker
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'session'
            root.mkdir()
            (root / 'pipeline.json').write_text(json.dumps({
                'schemaVersion': 3, 'workflow': 'text-then-community', 'streamingSTT': True,
                'retranscribeAfterStop': False, 'diarizationEnabled': True, 'sourceSeparated': True,
                'dictionary': {'terms': []}, 'language': 'ko',
            }))
            args = SimpleNamespace(
                session=str(root), model=str(root), resume=False, input_wav=None,
                device=None, chunk_seconds=2, realtime_input=False, capture_only=True,
                system_audio_helper='fake-helper', system_audio_pids=None, system_audio_pid=None,
                system_audio_watch_app_pid=None, locale_dir=None,
            )
            events = []
            backend = FakeSourceBackend()
            with patch('system_capture.SystemCapture', FakeSourceCapture), \
                 patch('asr_backend.load_asr_backend', return_value=backend), \
                 patch.object(sys, 'stdin', BlockingStdin()):
                code = text_worker.run(args, events.append)
            self.assertEqual(code, 0)
            saved = json.loads((root / 'transcript.json').read_text())['segments']
            self.assertEqual({s['source'] for s in saved}, {'microphone', 'system'})
            microphone = [s for s in saved if s['source'] == 'microphone']
            system = [s for s in saved if s['source'] == 'system']
            self.assertTrue(microphone and system)
            self.assertEqual(microphone[0]['text'], '로컬 발화')
            self.assertTrue(microphone[0]['id'].startswith('m_'))
            self.assertEqual(system[0]['text'], '온라인 발화')
            self.assertTrue(system[0]['id'].startswith('s_'))
            self.assertGreaterEqual(microphone[0]['start'], 800)
            self.assertLessEqual(microphone[0]['end'], 2200)
            self.assertEqual(system[0]['start'], 0)
            self.assertEqual(system[0]['end'], 4000)
            self.assertTrue(any(event.get('type') == 'segment' and event['segment'].get('source') == 'microphone' for event in events))
            self.assertEqual(events[-1]['type'], 'stopped')
            from store import Store
            store = Store(root)
            try:
                self.assertEqual(store.status()['pending'], 0)
            finally:
                store.close()


if __name__ == '__main__':
    unittest.main()
