import sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from source_audio import SourceAudioWriter
from community_pipeline import source_stage_inputs

class SourcePipelineTest(unittest.TestCase):
    def test_source_stage_inputs_include_digest_and_remote_bounds(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            writer=SourceAudioWriter(root)
            writer.append(b'\x01\x00'*160,b'\x02\x00'*160)
            writer.close()
            result=source_stage_inputs(root,{'remoteSpeakerCount':3,'remoteSpeakerCountMode':'exact'})
            self.assertEqual(result['remoteCount'],3)
            self.assertEqual(result['remoteMode'],'exact')
            self.assertEqual(len(result['sources']),64)
    def test_missing_sources_mark_mixed_auto_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            result=source_stage_inputs(Path(tmp),{'sourceSeparated':True,'speakerCount':2})
            self.assertEqual(result,{'sourceFallback':'mixed-auto'})
    def test_plain_mono_session_has_no_source_inputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            result=source_stage_inputs(Path(tmp),{'speakerCount':2})
            self.assertEqual(result,{})
