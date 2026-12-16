import json
import re
import sys
import tempfile
import types
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'worker'))

from worker.i18n import available_languages, configure, get_language, language_code, language_name, set_language, t


class I18nTests(unittest.TestCase):
    def setUp(self):
        set_language('ko')

    def tearDown(self):
        set_language('ko')

    def test_default_korean_english_and_interpolation(self):
        self.assertEqual(get_language(), 'ko')
        self.assertEqual(t('회의가 없습니다.'), '회의가 없습니다.')
        set_language('en')
        self.assertEqual(get_language(), 'en')
        self.assertEqual(t('회의가 없습니다.'), 'No meeting is loaded.')
        self.assertEqual(t('필요한 항목: {items}', items='Python'), 'Required: Python')

    def test_unknown_locale_and_missing_entry_fall_back_to_korean(self):
        set_language('ja')
        self.assertEqual(get_language(), 'ko')
        self.assertEqual(t('회의가 없습니다.'), '회의가 없습니다.')
        set_language('en')
        self.assertEqual(t('카탈로그에 없는 문장'), '카탈로그에 없는 문장')

    def test_every_worker_t_literal_has_a_nonempty_english_entry(self):
        catalog = json.loads((ROOT / 'worker' / 'locales' / 'en.json').read_text())
        self.assertIsInstance(catalog, dict)
        for key, value in catalog.items():
            self.assertIsInstance(value, str)
            self.assertTrue(value.strip(), key)
        literals = set()
        patterns = (
            r"\bt\(\s*'([^'\\]*(?:\\.[^'\\]*)*)'",
            r'\bt\(\s*"([^"\\]*(?:\\.[^"\\]*)*)"',
        )
        for path in (ROOT / 'worker').glob('*.py'):
            text = path.read_text()
            for pattern in patterns:
                literals.update(re.findall(pattern, text))
        self.assertEqual(sorted(literals - set(catalog)), [])


def write_locale(directory, locale='xx', label='Test', asr=None, messages=None, worker=None):
    payload = {'locale': locale, 'label': label}
    if asr is not None:
        payload['asr'] = asr
    if messages is not None:
        payload['messages'] = messages
    if worker is not None:
        payload['worker'] = worker
    Path(directory, f'{locale}.json').write_text(json.dumps(payload, ensure_ascii=False))


class RuntimeLocaleTests(unittest.TestCase):
    def tearDown(self):
        configure([])
        set_language('ko')

    def test_worker_discovers_locale_file_asr_metadata_and_fallbacks(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_locale(
                tmp,
                asr={'code': 'xx', 'name': 'Xx'},
                messages={'회의가 없습니다.': 'No meetings (messages)', '메시지만 있음': 'Messages only'},
                worker={'회의가 없습니다.': 'No meetings (worker)'},
            )
            configure([tmp])
            self.assertEqual(available_languages()[:2], ['ko', 'en'])
            self.assertIn('xx', available_languages())
            set_language('xx')
            self.assertEqual(get_language(), 'xx')
            self.assertEqual(language_name('xx'), 'Xx')
            self.assertEqual(language_code('xx'), 'xx')
            self.assertEqual(t('회의가 없습니다.'), 'No meetings (worker)')
            self.assertEqual(t('메시지만 있음'), 'Messages only')
            self.assertEqual(t('필요한 항목: {items}', items='Python'), 'Required: Python')
            set_language('zz')
            self.assertEqual(get_language(), 'ko')

    def test_invalid_locale_files_are_ignored(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'xx.json').write_text(json.dumps({'locale': 'yy', 'label': 'Wrong'}))
            (root / 'aa.json').write_text(json.dumps({'locale': 'aa', 'label': ''}))
            (root / 'bb.json').write_text(json.dumps({'locale': 'bb', 'label': 'Bad', 'messages': []}))
            (root / 'cc.json').write_text('{broken')
            configure([tmp])
            for code in ('xx', 'yy', 'aa', 'bb', 'cc'):
                self.assertNotIn(code, available_languages())
            set_language('xx')
            self.assertEqual(get_language(), 'ko')

    def test_first_configured_locale_directory_wins(self):
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            write_locale(first, messages={'회의가 없습니다.': 'First'})
            write_locale(second, messages={'회의가 없습니다.': 'Second'})
            configure([first, second])
            set_language('xx')
            self.assertEqual(t('회의가 없습니다.'), 'First')


class FakeStreamingSession:
    def __init__(self):
        self.options = None

    def init_streaming(self, **kwargs):
        self.options = kwargs
        return types.SimpleNamespace(text='')

    def feed_audio(self, pcm, state):
        return state

    def finish_streaming(self, state):
        return state


class FakeGrowingBackend:
    def __init__(self):
        self.calls = []

    def transcribe(self, audio, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(text='hello', words=[])


class AsrLanguageTests(unittest.TestCase):
    def setUp(self):
        set_language('ko')

    def tearDown(self):
        set_language('ko')

    def test_streaming_phrase_maps_locale_to_asr_language_name(self):
        from streaming_phrase import StreamingPhrase
        session = FakeStreamingSession()
        StreamingPhrase(session, 0.0, '', language='en')
        self.assertEqual(session.options['language'], 'English')
        session = FakeStreamingSession()
        StreamingPhrase(session, 0.0, '')
        self.assertEqual(session.options['language'], 'Korean')

    def test_growing_phrase_passes_locale_to_transcribe(self):
        from streaming_phrase import GrowingPhrase
        backend = FakeGrowingBackend()
        phrase = GrowingPhrase(backend, 0.0, language='en')
        phrase.feed(np.zeros(16000, dtype=np.float32), 1.0)
        self.assertEqual(backend.calls[-1]['language'], 'en')
        phrase.finish()
        self.assertEqual(backend.calls[-1]['language'], 'en')

    def test_runtime_locale_asr_metadata_reaches_streaming_and_batch_decoders(self):
        from streaming_phrase import GrowingPhrase, StreamingPhrase
        with tempfile.TemporaryDirectory() as tmp:
            write_locale(tmp, asr={'code': 'xx-asr', 'name': 'Xx ASR'})
            configure([tmp])
            try:
                session = FakeStreamingSession()
                StreamingPhrase(session, 0.0, '', language='xx')
                self.assertEqual(session.options['language'], 'Xx ASR')
                backend = FakeGrowingBackend()
                phrase = GrowingPhrase(backend, 0.0, language='xx')
                phrase.feed(np.zeros(16000, dtype=np.float32), 1.0)
                self.assertEqual(backend.calls[-1]['language'], 'xx-asr')
            finally:
                configure([])

    def _run_text_worker(self, config, locale_dirs=None):
        import text_worker
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'session'
            root.mkdir()
            (root / 'pipeline.json').write_text(json.dumps(config))
            wav_path = Path(tmp) / 'input.wav'
            with wave.open(str(wav_path), 'wb') as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(16000)
                samples = (np.sin(np.linspace(0, 200, 16000)) * 12000).astype('<i2').tobytes()
                wav.writeframes(samples)
            calls = []

            class FakeBackend:
                model_type = 'qwen3_asr'
                supports_streaming = False
                supports_native_word_timestamps = False

                def transcribe(self, audio, **kwargs):
                    calls.append(kwargs)
                    return SimpleNamespace(text='hello', words=[])

            events = []
            args = SimpleNamespace(
                session=str(root), model=str(root), resume=False, input_wav=str(wav_path),
                device=None, chunk_seconds=2, realtime_input=False, capture_only=True,
                locale_dir=locale_dirs or [],
            )
            with patch('asr_backend.load_asr_backend', return_value=FakeBackend()):
                code = text_worker.run(args, events.append)
            return code, calls, json.loads((root / 'pipeline.json').read_text())

    def test_text_worker_uses_pipeline_language_for_batch_asr(self):
        code, calls, config = self._run_text_worker({
            'language': 'en', 'streamingSTT': False, 'retranscribeAfterStop': False,
            'dictionary': {'terms': []},
        })
        self.assertEqual(code, 0)
        self.assertTrue(calls)
        self.assertEqual(calls[0]['language'], 'en')
        self.assertEqual(config['language'], 'en')

    def test_text_worker_uses_runtime_locale_asr_code_from_pipeline_language(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_locale(tmp, asr={'code': 'xx-asr', 'name': 'Xx ASR'})
            code, calls, config = self._run_text_worker({
                'language': 'xx', 'streamingSTT': False, 'retranscribeAfterStop': False,
                'dictionary': {'terms': []},
            }, [tmp])
            self.assertEqual(code, 0)
            self.assertTrue(calls)
            self.assertEqual(calls[0]['language'], 'xx-asr')
            self.assertEqual(config['language'], 'xx')

    def test_text_worker_legacy_session_without_language_uses_korean(self):
        code, calls, config = self._run_text_worker({
            'streamingSTT': False, 'retranscribeAfterStop': False,
            'dictionary': {'terms': []},
        })
        self.assertEqual(code, 0)
        self.assertTrue(calls)
        self.assertEqual(calls[0]['language'], 'ko')
        self.assertNotIn('language', config)

    def test_retranscribe_uses_requested_language_for_both_decodes(self):
        from retranscribe import run
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'transcript.json').write_text(json.dumps({
                'segments': [{'id': 'a', 'start': 1000, 'end': 2000, 'text': 'hello', 'suspect': True}],
            }))
            with wave.open(str(root / 'recording.wav'), 'wb') as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(16000)
                wav.writeframes(bytes(32000 * 4))
            session = FakeGrowingBackend()
            run(root, session, language='en')
            self.assertEqual([call['language'] for call in session.calls], ['en', 'en'])

    def test_forced_alignment_receives_language_name(self):
        import post_alignment
        calls = []
        fake_module = types.ModuleType('mlx_qwen3_asr.forced_aligner')

        class FakeAligner:
            def __init__(self, path):
                pass

            def align(self, pcm, text, language):
                calls.append(language)
                return []

        fake_module.ForcedAligner = FakeAligner
        fake_package = types.ModuleType('mlx_qwen3_asr')
        fake_package.forced_aligner = fake_module
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root = Path(tmp)
            (root / 'transcript.json').write_text(json.dumps({
                'segments': [{'id': 'a', 'start': 0, 'end': 1000, 'text': 'hello'}],
            }))
            with wave.open(str(root / 'recording.wav'), 'wb') as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(16000)
                wav.writeframes(bytes(32000))
            Path(model, 'config.json').write_text('{}')
            with patch.dict(sys.modules, {
                'mlx_qwen3_asr': fake_package,
                'mlx_qwen3_asr.forced_aligner': fake_module,
            }):
                post_alignment.align(root, model, lambda event: None, language='English')
        self.assertEqual(calls, ['English'])

    def test_community_pipeline_passes_runtime_locale_asr_name_to_alignment(self):
        import community_pipeline
        captured = {}

        def fake_align(root, model, emit, turns=None, output_root=None, previous=None, language='Korean'):
            captured['language'] = language
            return {}

        class FakeStages:
            def __init__(self, root, emit):
                pass

            def event(self, *args, **kwargs):
                pass

            def run(self, stage, inputs, work, complete=lambda data: True, incomplete_message=None):
                if stage == 'diarization':
                    return {'event': {'passId': 'p', 'turns': []}, 'features': None}
                return work(Path(tmp) / 'alignment', None)

        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model, tempfile.TemporaryDirectory() as locales:
            write_locale(locales, asr={'code': 'xx', 'name': 'Xx ASR'})
            root = Path(tmp)
            (root / 'recording.wav').write_bytes(b'audio')
            (root / 'transcript.json').write_text(json.dumps({'segments': []}))
            (root / 'pipeline.json').write_text(json.dumps({
                'language': 'xx', 'workflow': 'text-then-community',
            }))
            Path(model, 'config.json').write_text('{}')
            args = SimpleNamespace(
                community_python='python', community_model=model,
                speaker_count=0, speaker_count_mode='maximum', aligner_model=model,
                locale_dir=[locales],
            )
            with patch('stage_artifacts.StageArtifacts', FakeStages), \
                 patch('post_alignment.align', side_effect=fake_align):
                community_pipeline.finalize(root, args, lambda event: None)
        self.assertEqual(captured['language'], 'Xx ASR')

    def test_community_pipeline_passes_english_to_alignment(self):
        import community_pipeline
        captured = {}

        def fake_align(root, model, emit, turns=None, output_root=None, previous=None, language='Korean'):
            captured['language'] = language
            return {}

        class FakeStages:
            def __init__(self, root, emit):
                pass

            def event(self, *args, **kwargs):
                pass

            def run(self, stage, inputs, work, complete=lambda data: True, incomplete_message=None):
                if stage == 'diarization':
                    return {'event': {'passId': 'p', 'turns': []}, 'features': None}
                return work(Path(tmp) / 'alignment', None)

        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root = Path(tmp)
            (root / 'recording.wav').write_bytes(b'audio')
            (root / 'transcript.json').write_text(json.dumps({'segments': []}))
            (root / 'pipeline.json').write_text(json.dumps({
                'language': 'en', 'workflow': 'text-then-community',
            }))
            Path(model, 'config.json').write_text('{}')
            args = SimpleNamespace(
                community_python='python', community_model=model,
                speaker_count=0, speaker_count_mode='maximum', aligner_model=model,
            )
            with patch('stage_artifacts.StageArtifacts', FakeStages), \
                 patch('post_alignment.align', side_effect=fake_align):
                community_pipeline.finalize(root, args, lambda event: None)
        self.assertEqual(captured['language'], 'English')


if __name__ == '__main__':
    unittest.main()