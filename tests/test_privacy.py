import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'worker'))
from privacy import secure_session_tree


class RecordingPrivacyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_secure_session_tree_migrates_modes_and_skips_symlinks(self):
        session = self.root / '11111111-1111-1111-1111-111111111111'
        nested = session / 'queue'
        nested.mkdir(parents=True)
        recording = session / 'recording.wav'
        chunk = nested / 'audio-000000000000-000000001000.pcm'
        recording.write_bytes(b'audio')
        chunk.write_bytes(b'chunk')
        outside = self.root / 'outside.txt'
        outside.write_text('keep')
        outside_dir = self.root / 'outside-dir'
        outside_dir.mkdir()
        outside_child = outside_dir / 'keep.txt'
        outside_child.write_text('keep')
        os.chmod(session, 0o755)
        os.chmod(nested, 0o755)
        os.chmod(recording, 0o644)
        os.chmod(chunk, 0o644)
        os.chmod(outside, 0o644)
        os.chmod(outside_dir, 0o755)
        os.chmod(outside_child, 0o644)
        os.symlink(outside, session / 'linked.txt')
        os.symlink(outside_dir, session / 'linked-dir')

        self.assertTrue(secure_session_tree(session))
        self.assertEqual(stat.S_IMODE(session.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(nested.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(recording.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(chunk.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(outside.stat().st_mode), 0o644)
        self.assertEqual(stat.S_IMODE(outside_dir.stat().st_mode), 0o755)
        self.assertEqual(stat.S_IMODE(outside_child.stat().st_mode), 0o644)
        self.assertFalse(secure_session_tree(self.root / 'missing'))

    def test_worker_umask_and_new_wav_are_private(self):
        session = self.root / 'session'
        code = (
            'import json,os,stat,sys;'
            f'sys.path.insert(0,{str(ROOT / "worker")!r});'
            'import main;'
            'mask=os.umask(0);os.umask(mask);'
            'from recording import ContinuousWav;'
            f'os.mkdir({str(session)!r},0o777);'
            f'out=ContinuousWav({str(session / "recording.wav")!r});out.append(b"\\0\\0"*160);out.close();'
            f'print(json.dumps({{"umask":mask,"dir":stat.S_IMODE(os.stat({str(session)!r}).st_mode),'
            f'"file":stat.S_IMODE(os.stat({str(session / "recording.wav")!r}).st_mode)}}))'
        )
        result = subprocess.run([sys.executable, '-c', code], check=True, capture_output=True, text=True)
        modes = json.loads(result.stdout)
        self.assertEqual(modes, {'umask': 0o077, 'dir': 0o700, 'file': 0o600})


if __name__ == '__main__':
    unittest.main()
