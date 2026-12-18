import json, sys, tempfile, types, unittest, wave
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from source_audio import SourceAudioWriter
from community_diarize import run

class Segment:
    def __init__(self,start,end): self.start=start; self.end=end
class Diarization:
    def itertracks(self,yield_label=True):
        yield Segment(0,1),None,'SPEAKER_00'
    def labels(self): return ['SPEAKER_00']
class Output:
    speaker_diarization=Diarization()
    speaker_embeddings=None
class FakePipeline:
    def to(self,device): return self
    def __call__(self,payload,**options): return Output()

class FakeInference:
    def __enter__(self): return self
    def __exit__(self,*args): return False
class FakeTensor:
    def __init__(self,value): self.value=value
    def unsqueeze(self,axis): return self
def fake_torch():
    module=types.ModuleType('torch')
    module.backends=types.SimpleNamespace(mps=types.SimpleNamespace(is_available=lambda:True))
    module.mps=types.SimpleNamespace(synchronize=lambda:None)
    module.set_num_threads=lambda count:None
    module.device=lambda name:name
    module.inference_mode=lambda:FakeInference()
    module.from_numpy=lambda value:FakeTensor(value)
    return module
@contextmanager
def fake_runtime(pipeline):
    pyannote=types.ModuleType('pyannote');pyannote.__path__=[]
    audio=types.ModuleType('pyannote.audio')
    class Pipeline:
        @staticmethod
        def from_pretrained(model): return pipeline
    audio.Pipeline=Pipeline;pyannote.audio=audio
    with patch.dict(sys.modules,{'torch':fake_torch(),'pyannote':pyannote,'pyannote.audio':audio}):
        yield

class SourceDiarizationTest(unittest.TestCase):
    def create_model(self,model):
        for name in ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz']:
            p=Path(model)/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b'x')
    def create_recording(self,root,frames=16000):
        with wave.open(str(Path(root)/'recording.wav'),'wb') as w:
            w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\0\0'*frames)
    def create_sources(self,root,frames=16000):
        writer=SourceAudioWriter(root)
        writer.append(b'\x01\x00'*frames,b'\x02\x00'*frames)
        writer.close()
    def test_local_and_remote_turns_keep_source_identity(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp);self.create_model(model);self.create_recording(root);self.create_sources(root)
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False}))
            with fake_runtime(FakePipeline()):
                result=run(root,model,count=1,mode='exact',remote_count=2,remote_mode='exact',emit=lambda _:None)
            speakers={t['speaker'] for t in result['turns']}
            self.assertEqual(speakers,{'local_SPEAKER_00','remote_SPEAKER_00'})
            self.assertEqual({t['source'] for t in result['turns']},{'microphone','system'})
            self.assertEqual(result['speakerCount'],1)
            self.assertEqual(result['remoteSpeakerCount'],2)

    def test_source_fallback_uses_auto_count_for_mixed_audio(self):
        class RecordingPipeline(FakePipeline):
            def __init__(self): self.options=[]
            def __call__(self,payload,**options): self.options.append(options); return Output()
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp);self.create_model(model);self.create_recording(root)
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False,'sourceSeparated':True,'speakerCount':2}))
            pipeline=RecordingPipeline()
            with fake_runtime(pipeline):
                result=run(root,model,count=2,mode='exact',emit=lambda _:None)
            self.assertEqual(pipeline.options,[{}])
            self.assertEqual(result['sourceFallback'],'mixed-auto')
            self.assertEqual(result['speakerCount'],0)

    def test_partial_source_failure_does_not_emit_final_result(self):
        class FailingPipeline(FakePipeline):
            def __init__(self): self.calls=0
            def __call__(self,payload,**options):
                self.calls+=1
                if self.calls==2: raise RuntimeError('remote failed')
                return Output()
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp);self.create_model(model);self.create_recording(root);self.create_sources(root)
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False}))
            with fake_runtime(FailingPipeline()):
                with self.assertRaises(RuntimeError): run(root,model,count=1,mode='exact',emit=lambda _:None)
            self.assertFalse((root/'community-refinement.json').exists())

    def test_source_options_are_applied_to_each_source(self):
        class RecordingPipeline(FakePipeline):
            def __init__(self): self.options=[]
            def __call__(self,payload,**options): self.options.append(options); return Output()
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp);self.create_model(model);self.create_recording(root);self.create_sources(root)
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False}))
            pipeline=RecordingPipeline()
            with fake_runtime(pipeline):
                result=run(root,model,count=1,mode='exact',remote_count=2,remote_mode='exact',emit=lambda _:None)
            self.assertEqual(pipeline.options,[{'num_speakers':1},{'num_speakers':2}])
            self.assertEqual(result['detectedLocalSpeakers'],1)
            self.assertEqual(result['detectedRemoteSpeakers'],1)

    def test_separated_tracks_are_loaded_sequentially_and_timed(self):
        import community_diarize
        events=[]
        class RecordingPipeline(FakePipeline):
            def __call__(self,payload,**options): events.append('infer'); return Output()
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp);self.create_model(model);self.create_recording(root);self.create_sources(root)
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False}))
            original=community_diarize.read_mono_wav
            def reading(path):
                events.append('read-'+Path(path).name);return original(path)
            with fake_runtime(RecordingPipeline()), patch('community_diarize.read_mono_wav',side_effect=reading):
                result=run(root,model,count=1,mode='exact',emit=lambda _:None)
            self.assertEqual(events,['read-microphone.wav','infer','read-system.wav','infer'])
            self.assertIn('modelLoadSeconds',result['timings'])
            self.assertEqual(set(result['timings']['tracks']),{'microphone','system'})
            for track in result['timings']['tracks'].values():
                self.assertIn('readSeconds',track);self.assertIn('inferenceSeconds',track)

    def test_source_voice_features_never_include_remote_speakers(self):
        class MicDiarization(Diarization):
            def itertracks(self,yield_label=True): yield Segment(0,4),None,'SPEAKER_00'
            def labels(self): return ['SPEAKER_00']
        class RemoteDiarization(Diarization):
            def itertracks(self,yield_label=True): yield Segment(0,4),None,'SPEAKER_01'
            def labels(self): return ['SPEAKER_01']
        class MicOutput(Output):
            speaker_diarization=MicDiarization();speaker_embeddings=[[1.0]*256]
        class RemoteOutput(Output):
            speaker_diarization=RemoteDiarization();speaker_embeddings=[[2.0]*256]
        class SplitPipeline(FakePipeline):
            def __init__(self): self.calls=0
            def __call__(self,payload,**options):
                self.calls+=1;return MicOutput() if self.calls==1 else RemoteOutput()
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp);self.create_model(model);self.create_recording(root,64000);self.create_sources(root,64000)
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':True}))
            with fake_runtime(SplitPipeline()):
                result=run(root,model,count=1,mode='exact',emit=lambda _:None)
            features=json.loads((root/'voice-features.json').read_text())
            self.assertEqual(features['passId'],result['passId'])
            self.assertEqual([item['cluster'] for item in features['items']],['local_SPEAKER_00'])
            self.assertEqual({item['cluster'] for item in features['items']},{t['speaker'] for t in result['turns'] if t.get('source')=='microphone'})
            self.assertAlmostEqual(features['items'][0]['vector'][0],1.0/16.0,places=5)
