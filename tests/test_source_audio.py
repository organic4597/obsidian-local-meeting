import json, sys, tempfile, unittest, wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from source_audio import SourceAudioWriter, read_source_manifest, valid_source_pair, source_digest

class SourceAudioTest(unittest.TestCase):
    def test_writes_aligned_sources_and_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            w=SourceAudioWriter(tmp)
            w.append(b'\x01\x00'*160, b'\x02\x00'*160)
            w.append(b'\x03\x00'*160, b'\x04\x00'*160)
            w.close()
            for name, expected in [('microphone',1),('system',2)]:
                with wave.open(str(Path(tmp)/'sources'/f'{name}.wav'),'rb') as audio:
                    self.assertEqual((audio.getnchannels(),audio.getsampwidth(),audio.getframerate(),audio.getnframes()),(1,2,16000,320))
            manifest=read_source_manifest(tmp)
            self.assertTrue(manifest['complete'])
            self.assertEqual(manifest['frames'],320)
            self.assertEqual(manifest['schemaVersion'],1)
            self.assertEqual(manifest['sampleRate'],16000)
            self.assertTrue(valid_source_pair(tmp))
            self.assertEqual(len(source_digest(tmp)),64)

    def test_incomplete_or_mismatched_sources_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            w=SourceAudioWriter(tmp)
            w.append(b'\x01\x00'*160, b'\x02\x00'*160)
            w.abort()
            self.assertFalse(valid_source_pair(tmp))
            self.assertFalse(read_source_manifest(tmp)['complete'])

    def test_mismatched_pcm_lengths_are_rejected_and_manifest_is_not_complete(self):
        with tempfile.TemporaryDirectory() as tmp:
            w=SourceAudioWriter(tmp)
            with self.assertRaises(ValueError):
                w.append(b'\x01\x00'*160, b'\x02\x00'*80)
            self.assertEqual(w.frames,0)
            w.abort()
            self.assertFalse(valid_source_pair(tmp))

    def test_malformed_manifest_returns_none_and_digest_is_order_sensitive(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'sources.json').write_text('{bad json')
            self.assertIsNone(read_source_manifest(root))
            self.assertFalse(valid_source_pair(root))
            w=SourceAudioWriter(root)
            w.append(b'\x01\x00'*160,b'\x02\x00'*160)
            w.close()
            first=source_digest(root)
            with wave.open(str(root/'sources'/'system.wav'),'wb') as audio:
                audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(b'\x03\x00'*160)
            self.assertNotEqual(source_digest(root),first)
