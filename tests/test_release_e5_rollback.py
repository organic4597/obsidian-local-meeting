"""E5 rollback and pre-rollback queue drain verification tests."""
import hashlib
import importlib.util
import json
import shutil
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'worker'))

inst_spec = importlib.util.spec_from_file_location('runtime_installer_e5', ROOT / 'installer/setup_runtime.py')
installer = importlib.util.module_from_spec(inst_spec)
inst_spec.loader.exec_module(installer)


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ReleaseE5RollbackTests(unittest.TestCase):
    def test_drain_pending_queue_then_paired_rollback_preserves_wav_and_edited_note(self):
        import text_worker
        from store import Store
        from quality import RevisionStore

        with tempfile.TemporaryDirectory(prefix='lm-e5-') as tmp:
            base = Path(tmp)
            session = base / 'session'
            (session / 'queue').mkdir(parents=True)
            wav = session / 'recording.wav'
            with wave.open(str(wav), 'wb') as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(16000)
                w.writeframes(bytes(32000))
            wav_hash = _sha(wav)

            import numpy as np
            tone = (np.sin(np.linspace(0, 200, 16000)) * 12000).astype('<i2').tobytes()
            pcm = session / 'queue/audio-000000000000-000000001000.pcm'
            pcm.write_bytes(tone)
            store = Store(session)
            store.add('queue/audio-000000000000-000000001000.pcm', 0, 1000)
            store.close()

            (session / 'pipeline.json').write_text(json.dumps({
                'schemaVersion': 3,
                'workflow': 'text-then-community',
                'diarizationEnabled': False,
                'streamingSTT': True,
                'retranscribeAfterStop': False,
                'dictionary': {'terms': []},
            }))
            note = base / 'meeting.md'
            note.write_text('사용자 수동 편집 메모 (보존 필수)\n', encoding='utf-8')
            note_hash = _sha(note)

            # 1) Drain pending queue on 0.23.0 before rolling back.
            class FakeBackend:
                model_type = 'cohere_asr_v2'
                supports_streaming = True
                supports_native_word_timestamps = False

                def transcribe(self, audio, **kw):
                    return SimpleNamespace(text='복구된 발화', words=[])

            args = SimpleNamespace(
                session=str(session),
                model=str(session),
                resume=True,
                input_wav=None,
                device=None,
                chunk_seconds=2,
                realtime_input=False,
                capture_only=True,
            )
            import asr_backend
            with patch.object(asr_backend, 'load_asr_backend', return_value=FakeBackend()), \
                 patch.dict(sys.modules, {'mlx': None, 'mlx.core': None}):
                rc = text_worker.run(args, lambda e: None)
            self.assertEqual(rc, 0)

            store2 = Store(session)
            self.assertEqual(len(store2.pending_rows()), 0)
            revs = RevisionStore(store2)
            self.assertTrue(any('복구된 발화' in u.get('text', '') for u in revs.all()))
            store2.close()
            transcript_hash = _sha(session / 'transcript.json')

            # 2) Paired plugin + support rollback from 0.23.0 back to 0.22.0.
            runtime = base / 'runtime'
            (runtime / 'support/0.22.0/worker').mkdir(parents=True)
            (runtime / 'support/0.22.0/worker/main.py').write_text('# 0.22.0\n')
            (runtime / 'support/0.23.0/worker').mkdir(parents=True)
            (runtime / 'support/0.23.0/worker/main.py').write_text('# 0.23.0\n')
            plugin = base / 'vault/.obsidian/plugins/local-meeting'
            backup_022 = base / 'backup-0.22.0'
            plugin.mkdir(parents=True)
            backup_022.mkdir(parents=True)
            (plugin / 'manifest.json').write_text(json.dumps({'version': '0.23.0'}))
            (backup_022 / 'manifest.json').write_text(json.dumps({'version': '0.22.0'}))
            (backup_022 / 'main.js').write_text('// 0.22.0\n')
            (backup_022 / 'styles.css').write_text('/* 0.22.0 */\n')
            (backup_022 / 'installation.json').write_text(json.dumps({'version': '0.22.0', 'schemaVersion': 1}))

            # Swap plugin 3 files + receipt from backup pair and remove 0.23.0 support dir.
            for fname in ('manifest.json', 'main.js', 'styles.css'):
                shutil.copy2(backup_022 / fname, plugin / fname)
            shutil.copy2(backup_022 / 'installation.json', runtime / 'installation.json')
            shutil.rmtree(runtime / 'support/0.23.0')

            self.assertEqual(json.loads((plugin / 'manifest.json').read_text())['version'], '0.22.0')
            self.assertEqual(json.loads((runtime / 'installation.json').read_text())['version'], '0.22.0')
            self.assertFalse((runtime / 'support/0.23.0').exists())
            self.assertEqual((runtime / 'support/0.22.0/worker/main.py').read_text(), '# 0.22.0\n')

            # 3) Original WAV, drained transcript, and user-edited note are byte-identical.
            self.assertEqual(_sha(wav), wav_hash)
            self.assertEqual(_sha(session / 'transcript.json'), transcript_hash)
            self.assertEqual(_sha(note), note_hash)

    def test_installing_0_23_support_preserves_existing_0_22_support_tree(self):
        with tempfile.TemporaryDirectory(prefix='lm-e5-keep-') as tmp:
            base = Path(tmp)
            root = base / 'runtime'
            old = root / 'support/0.22.0'
            old.mkdir(parents=True)
            (old / 'marker.txt').write_text('keep-0.22.0\n')
            bundle = base / 'bundle'
            support = bundle / 'support'
            support.mkdir(parents=True)
            (support / 'marker.txt').write_text('new-0.23.0\n')
            digest = hashlib.sha256((support / 'marker.txt').read_bytes()).hexdigest()
            (bundle / 'SUPPORT-SHA256SUMS.txt').write_text(f'{digest}  marker.txt\n')
            with patch.object(installer, 'BUNDLE', bundle):
                installer.install_support(root, '0.23.0')
            self.assertEqual((old / 'marker.txt').read_text(), 'keep-0.22.0\n')
            self.assertEqual((root / 'support/0.23.0/marker.txt').read_text(), 'new-0.23.0\n')


if __name__ == '__main__':
    unittest.main()
