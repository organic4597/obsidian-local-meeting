import json, sys, tempfile, unittest, wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from source_audio import SourceAudioWriter
from community_pipeline import source_stage_inputs, finalize

class SourcePipelineTest(unittest.TestCase):
    def write_recording(self,root,frames=160):
        with wave.open(str(Path(root)/'recording.wav'),'wb') as audio:
            audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(b'\0\0'*frames)
    def test_source_stage_inputs_include_digest_and_remote_bounds(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            self.write_recording(root)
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
    def test_fallback_stage_inputs_use_effective_zero_maximum_bounds(self):
        captured={}
        class FakeStages:
            def __init__(self,root,emit): self.root=Path(root)
            def event(self,*args,**kwargs): pass
            def run(self,stage,inputs,work,complete=lambda data:True,incomplete_message=None):
                captured.update(inputs)
                return {'event':{'type':'speaker_refinement','session':self.root.name,'passId':'a'*64,'preset':'community-1-mps','turns':[],'detectedSpeakers':0,'processingSeconds':0},'features':None}
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp)
            (root/'recording.wav').write_bytes(b'audio')
            (root/'pipeline.json').write_text(json.dumps({'sourceSeparated':True,'speakerCount':2,'speakerCountMode':'exact','remoteSpeakerCount':3,'remoteSpeakerCountMode':'exact'}))
            (Path(model)/'config.json').write_text('{}')
            args=SimpleNamespace(community_python='python',community_model=model,speaker_count=2,speaker_count_mode='exact',aligner_model=None)
            with patch('stage_artifacts.StageArtifacts',FakeStages):
                finalize(root,args,lambda event:None)
            self.assertEqual(captured['count'],0)
            self.assertEqual(captured['mode'],'maximum')
            self.assertEqual(captured['sourceFallback'],'mixed-auto')
