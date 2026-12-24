import json
import os
import socket
import sys
import tempfile
import threading
import types
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'worker'))

import asr_backend
import post_alignment
import text_worker
import warm_asr
from streaming_phrase import GrowingPhrase


class FakeCohereModel:
    def __init__(self):
        self.calls = []

    def generate(self, audio, **kwargs):
        self.calls.append(kwargs)
        words = [{'word': '테스트', 'start': 0.0, 'end': 0.4}, {'word': '발언입니다.', 'start': 0.45, 'end': 0.95}]
        return SimpleNamespace(
            text='테스트 발언입니다.',
            segments=[{'start': 0.0, 'end': 1.0, 'text': '테스트 발언입니다.', 'words': words if kwargs.get('word_timestamps') else []}],
        )


class AsrBackendTests(unittest.TestCase):
    def test_load_asr_backend_uses_warm_engine_with_transcript_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            model = root / 'model'
            model.mkdir()
            (model / 'config.json').write_text(json.dumps({'model_type': 'cohere_asr_v2'}))
            private = root / 'private'
            private.mkdir()
            private.chmod(0o700)
            address = str(private / 'asr')
            server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            server.bind(address)
            server.listen(1)
            accepted = []

            def accept_one():
                conn, _ = server.accept()
                accepted.append(conn)
                conn.sendall(b'1')

            thread = threading.Thread(target=accept_one, daemon=True)
            thread.start()
            try:
                with patch.dict(os.environ, {'LOCAL_MEETING_WARM_ASR': address}):
                    backend = asr_backend.load_asr_backend(str(model), transcript_mode='verbatim')
                self.assertIsInstance(backend, warm_asr.WarmBackend)
                self.assertEqual(backend.mode, 'verbatim')
                backend.close()
            finally:
                server.close()
                for conn in accepted:
                    conn.close()
                thread.join(timeout=2)

    def test_detect_model_type_requires_cohere_and_rejects_other_models(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(asr_backend.detect_model_type(root), '')
            (root / 'config.json').write_text(json.dumps({'model_type': 'qwen3_asr'}))
            self.assertEqual(asr_backend.detect_model_type(root), 'qwen3_asr')
            with self.assertRaises(ValueError):
                asr_backend.load_asr_backend(root)
            (root / 'config.json').write_text(json.dumps({'model_type': 'cohere_asr_v2'}))
            self.assertEqual(asr_backend.detect_model_type(root), 'cohere_asr_v2')

    def test_cohere_backend_normalizes_language_and_extracts_words(self):
        fake = FakeCohereModel()
        fake_stt = types.ModuleType('mlx_audio.stt')
        fake_stt.load = lambda path: fake
        fake_pkg = types.ModuleType('mlx_audio')
        fake_pkg.stt = fake_stt
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / 'config.json').write_text(json.dumps({'model_type': 'cohere_asr_v2'}))
            with patch.dict(sys.modules, {'mlx_audio': fake_pkg, 'mlx_audio.stt': fake_stt}):
                backend = asr_backend.load_asr_backend(tmp, transcript_mode='clean')
                res = backend.transcribe((np.zeros(16000, dtype=np.float32), 16000), language='Korean', word_timestamps=True)
        self.assertEqual(backend.model_type, 'cohere_asr_v2')
        self.assertTrue(backend.supports_native_word_timestamps)
        self.assertEqual(res.text, '테스트 발언입니다.')
        self.assertEqual(len(res.words), 2)
        self.assertEqual(res.words[0].text, '테스트')
        self.assertEqual(fake.calls[0]['language'], 'ko')
        self.assertEqual(fake.calls[0]['sample_rate'], 16000)

    def test_growing_phrase_uses_adaptive_cadence_and_timestamps_only_on_finish(self):
        fake = FakeCohereModel()
        fake_stt = types.ModuleType('mlx_audio.stt')
        fake_stt.load = lambda path: fake
        fake_pkg = types.ModuleType('mlx_audio')
        fake_pkg.stt = fake_stt
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / 'config.json').write_text(json.dumps({'model_type': 'cohere_asr_v2'}))
            with patch.dict(sys.modules, {'mlx_audio': fake_pkg, 'mlx_audio.stt': fake_stt}):
                backend = asr_backend.load_asr_backend(tmp)
        phrase = GrowingPhrase(backend, 0.0, transcript_mode='clean')
        self.assertEqual(phrase.step_seconds(), 1.0)
        phrase.feed(np.zeros(16000, dtype=np.float32), 1.0)
        self.assertFalse(fake.calls[-1]['word_timestamps'])
        phrase.feed(np.zeros(16000 * 8, dtype=np.float32), 9.0)
        self.assertEqual(phrase.step_seconds(), 4.0)
        self.assertFalse(fake.calls[-1]['word_timestamps'])
        final_text = phrase.finish()
        self.assertEqual(final_text, '테스트 발언입니다.')
        self.assertTrue(fake.calls[-1]['word_timestamps'])
        self.assertEqual(len(phrase.last_words), 2)

    def test_cohere_text_worker_writes_native_alignment_reused_without_forced_aligner(self):
        fake = FakeCohereModel()
        fake_stt = types.ModuleType('mlx_audio.stt')
        fake_stt.load = lambda path: fake
        fake_pkg = types.ModuleType('mlx_audio')
        fake_pkg.stt = fake_stt
        fake_mlx_core = types.ModuleType('mlx.core')
        fake_mlx_core.clear_cache = lambda: None
        fake_mlx = types.ModuleType('mlx')
        fake_mlx.core = fake_mlx_core
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'session'
            root.mkdir()
            model_dir = Path(tmp) / 'cohere-model'
            model_dir.mkdir()
            (model_dir / 'config.json').write_text(json.dumps({'model_type': 'cohere_asr_v2'}))
            (root / 'pipeline.json').write_text(json.dumps({
                'schemaVersion': 3,
                'workflow': 'text-then-community',
                'streamingSTT': True,
                'transcriptMode': 'clean',
                'retranscribeAfterStop': False,
            }))
            wav_path = Path(tmp) / 'input.wav'
            with wave.open(str(wav_path), 'wb') as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(16000)
                samples = (np.sin(np.linspace(0, 200, 16000)) * 12000).astype('<i2').tobytes()
                w.writeframes(samples)
            events = []
            args = SimpleNamespace(
                session=str(root),
                model=str(model_dir),
                resume=False,
                input_wav=str(wav_path),
                device=None,
                chunk_seconds=2,
                realtime_input=False,
                capture_only=True,
            )
            with patch.dict(sys.modules, {'mlx_audio': fake_pkg, 'mlx_audio.stt': fake_stt, 'mlx': fake_mlx, 'mlx.core': fake_mlx_core}):
                code = text_worker.run(args, events.append)
            self.assertEqual(code, 0)
            self.assertTrue((root / 'native-alignment.json').exists())
            self.assertEqual(len(fake.calls), 1)
            self.assertTrue(fake.calls[0]['word_timestamps'])
            turns = [{'start': 0, 'end': 500, 'speaker': 's1'}, {'start': 500, 'end': 1000, 'speaker': 's2'}]
            reused = post_alignment.native_align(root, turns)
            self.assertIsNotNone(reused)
            self.assertEqual(len(reused), 1)
            seg_entry = next(iter(reused.values()))
            self.assertEqual(seg_entry['text'], '테스트 발언입니다.')
            self.assertEqual(len(seg_entry['words']), 2)
            self.assertEqual(seg_entry['words'][0]['from'], 0)
            self.assertEqual(seg_entry['words'][0]['to'], 3)

    def test_diarization_disabled_skips_community_finalize_and_keeps_native_alignment(self):
        fake = FakeCohereModel()
        fake_stt = types.ModuleType('mlx_audio.stt')
        fake_stt.load = lambda path: fake
        fake_pkg = types.ModuleType('mlx_audio')
        fake_pkg.stt = fake_stt
        fake_mlx_core = types.ModuleType('mlx.core')
        fake_mlx_core.clear_cache = lambda: None
        fake_mlx = types.ModuleType('mlx')
        fake_mlx.core = fake_mlx_core
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'session'
            root.mkdir()
            model_dir = Path(tmp) / 'cohere-model'
            model_dir.mkdir()
            (model_dir / 'config.json').write_text(json.dumps({'model_type': 'cohere_asr_v2'}))
            (root / 'pipeline.json').write_text(json.dumps({
                'schemaVersion': 3,
                'workflow': 'text-then-community',
                'diarizationEnabled': False,
                'streamingSTT': True,
                'transcriptMode': 'clean',
                'retranscribeAfterStop': False,
            }))
            wav_path = Path(tmp) / 'input.wav'
            with wave.open(str(wav_path), 'wb') as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(16000)
                samples = (np.sin(np.linspace(0, 200, 16000)) * 12000).astype('<i2').tobytes()
                w.writeframes(samples)
            events = []
            args = SimpleNamespace(
                session=str(root),
                model=str(model_dir),
                resume=False,
                input_wav=str(wav_path),
                device=None,
                chunk_seconds=2,
                realtime_input=False,
                capture_only=False,
            )
            with patch.dict(sys.modules, {'mlx_audio': fake_pkg, 'mlx_audio.stt': fake_stt, 'mlx': fake_mlx, 'mlx.core': fake_mlx_core}), \
                 patch('community_pipeline.finalize') as mock_finalize:
                code = text_worker.run(args, events.append)
            self.assertEqual(code, 0)
            mock_finalize.assert_not_called()
            self.assertTrue((root / 'transcript.json').exists())
            self.assertTrue((root / 'native-alignment.json').exists())


if __name__ == '__main__':
    unittest.main()
