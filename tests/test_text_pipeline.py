import sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from endpoints import PauseHistory
from community_diarize import bounds
from post_alignment import offsets
from text_worker import committed_cursor

class TextPipelineTests(unittest.TestCase):
 def test_recovery_does_not_repeat_a_phrase_committed_before_cursor_update(self):
  self.assertEqual(committed_cursor([{'end':5000,'textState':'stable'},{'end':8000,'textState':'provisional'}],0),5)
  self.assertEqual(committed_cursor([{'end':5000,'textState':'stable'}],6),6)
 def test_participant_limit_is_passed_as_maximum_or_exact_not_just_ui_warning(self):
  self.assertEqual(bounds(7,'maximum'),{'max_speakers':7});self.assertEqual(bounds(7,'exact'),{'num_speakers':7});self.assertEqual(bounds(0,'maximum'),{})
  for count in [-1,33,1.5]:
   with self.assertRaises(ValueError):bounds(count,'maximum')
 def test_text_only_planner_waits_for_pause_and_does_not_request_every_two_seconds(self):
  with tempfile.TemporaryDirectory() as root:
   h=PauseHistory(root);h.add(np.ones(16000*8,np.float32)*.05,0)
   for available in [2,4,6,8]:self.assertFalse(h.plan(0,available)[3])
   h.add(np.zeros(16000,np.float32),8);plan=h.plan(0,9);self.assertTrue(plan[3]);self.assertAlmostEqual(plan[1],8.1);self.assertAlmostEqual(plan[2],8.9)
 def test_continuous_audio_is_bounded_and_stop_keeps_final_tail(self):
  with tempfile.TemporaryDirectory() as root:
   h=PauseHistory(root);h.add(np.ones(16000*25,np.float32)*.05,0)
   self.assertEqual(h.plan(0,25),(0,20,20,True));self.assertEqual(h.plan(20,25,True),(20,25,25,True))
 def test_silence_advances_queue_without_a_transcription_request(self):
  with tempfile.TemporaryDirectory() as root:
   h=PauseHistory(root);h.add(np.zeros(16000*5,np.float32),0);a,b,c,closed=h.plan(0,5,True);self.assertEqual(a,b);self.assertEqual(c,5);self.assertTrue(closed)
 def test_short_live_silence_waits_instead_of_spinning_and_stop_consumes_it(self):
  with tempfile.TemporaryDirectory() as root:
   h=PauseHistory(root);h.add(np.zeros(16000*8,np.float32),0)
   self.assertIsNone(h.plan(7.9,8));self.assertEqual(h.plan(7.9,8,True),(7.9,7.9,8,True))
 def test_aligned_korean_offsets_preserve_original_punctuation_and_spaces(self):
  words=[SimpleNamespace(text='첫',start_time=0,end_time=.5),SimpleNamespace(text='발언',start_time=.6,end_time=1.2)]
  r=offsets('첫 발언.',words,1000,3000);self.assertEqual(r[1]['from'],2);self.assertEqual(r[1]['to'],4);self.assertEqual(r[1]['start'],1600)
  with self.assertRaises(ValueError):offsets('없는 글자',words,1000,3000)

 def test_capture_only_exports_transcript_and_skips_rescan_and_finalize(self):
  import json,types,wave
  from unittest.mock import patch
  import text_worker
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)/'session';root.mkdir()
   (root/'pipeline.json').write_text(json.dumps({'schemaVersion':3,'workflow':'text-then-community','streamingSTT':False,'retranscribeAfterStop':True}))
   wav_path=Path(tmp)/'input.wav'
   with wave.open(str(wav_path),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000)
    samples=(np.sin(np.linspace(0,200,16000))*12000).astype('<i2').tobytes()
    w.writeframes(samples)
   class FakeBackend:
    model_type='cohere_asr_v2';supports_streaming=True;supports_native_word_timestamps=False
    def transcribe(self,audio,**kw):return SimpleNamespace(text='테스트 발언입니다',words=[])
   cleared=[]
   fake_mlx_core=types.ModuleType('mlx.core');fake_mlx_core.clear_cache=lambda:cleared.append(True)
   fake_mlx=types.ModuleType('mlx');fake_mlx.core=fake_mlx_core
   events=[]
   args=SimpleNamespace(session=str(root),model=str(root),resume=False,input_wav=str(wav_path),device=None,chunk_seconds=2,realtime_input=False,capture_only=True)
   with patch('asr_backend.load_asr_backend',return_value=FakeBackend()),patch.dict(sys.modules,{'mlx':fake_mlx,'mlx.core':fake_mlx_core}),patch('community_pipeline.finalize') as mock_finalize,patch('postprocess_rescan.run') as mock_rescan:
    code=text_worker.run(args,events.append)
   self.assertEqual(code,0)
   self.assertEqual(cleared,[True])
   mock_finalize.assert_not_called()
   mock_rescan.assert_not_called()
   self.assertTrue((root/'transcript.json').exists())
   saved=json.loads((root/'transcript.json').read_text())['segments']
   self.assertEqual(len(saved),1)
   self.assertEqual(saved[0]['text'],'테스트 발언입니다')
   self.assertTrue(any(e.get('type')=='postprocess_stage' and e.get('stage')=='asr' and e.get('status')=='succeeded' for e in events))
   self.assertEqual(events[-1]['type'],'stopped')
 def test_pipeline_language_is_used_for_batch_asr(self):
  import json,wave
  from unittest.mock import patch
  from i18n import set_language
  self.addCleanup(set_language,'ko')
  import text_worker
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)/'session';root.mkdir()
   (root/'pipeline.json').write_text(json.dumps({'language':'en','streamingSTT':False,'retranscribeAfterStop':False,'dictionary':{'terms':[]}}))
   wav_path=Path(tmp)/'input.wav'
   with wave.open(str(wav_path),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes((np.sin(np.linspace(0,200,16000))*12000).astype('<i2').tobytes())
   calls=[]
   class FakeBackend:
    model_type='cohere_asr_v2';supports_streaming=True;supports_native_word_timestamps=False
    def transcribe(self,audio,**kw):calls.append(kw);return SimpleNamespace(text='hello',words=[])
   args=SimpleNamespace(session=str(root),model=str(root),resume=False,input_wav=str(wav_path),device=None,chunk_seconds=2,realtime_input=False,capture_only=True)
   with patch('asr_backend.load_asr_backend',return_value=FakeBackend()):code=text_worker.run(args,lambda event:None)
   self.assertEqual(code,0);self.assertTrue(calls);self.assertEqual(calls[0]['language'],'en')
 def test_source_separated_mode_disables_live_speaker_labels(self):
  from text_worker import live_speakers_enabled
  config={'diarizationEnabled':True,'liveSpeakers':True,'sourceSeparated':True}
  self.assertFalse(live_speakers_enabled(config,done=False,resume=False,input_wav=None,realtime=False))
  config['sourceSeparated']=False
  self.assertTrue(live_speakers_enabled(config,done=False,resume=False,input_wav=None,realtime=False))
  self.assertFalse(live_speakers_enabled(config,done=True,resume=False,input_wav=None,realtime=False))
  self.assertFalse(live_speakers_enabled(config,done=False,resume=True,input_wav=None,realtime=False))
  self.assertFalse(live_speakers_enabled(config,done=False,resume=False,input_wav='x.wav',realtime=False))
  self.assertTrue(live_speakers_enabled(config,done=False,resume=False,input_wav='x.wav',realtime=True))
  self.assertFalse(live_speakers_enabled({**config,'diarizationEnabled':False},done=False,resume=False,input_wav=None,realtime=False))
  self.assertFalse(live_speakers_enabled({**config,'liveSpeakers':False},done=False,resume=False,input_wav=None,realtime=False))

 def test_capture_only_without_diarization_still_checks_missed_speech_locally(self):
  import json,types,wave
  from unittest.mock import patch
  import text_worker
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)/'session';root.mkdir()
   (root/'pipeline.json').write_text(json.dumps({'schemaVersion':3,'workflow':'text-then-community','diarizationEnabled':False,'streamingSTT':False,'retranscribeAfterStop':True}))
   wav_path=Path(tmp)/'input.wav'
   with wave.open(str(wav_path),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(bytes(32000))
   class FakeBackend:
    model_type='cohere_asr_v2';supports_streaming=True;supports_native_word_timestamps=False
    def transcribe(self,audio,**kw):return SimpleNamespace(text='',words=[])
   args=SimpleNamespace(session=str(root),model=str(root),resume=False,input_wav=str(wav_path),device=None,chunk_seconds=2,realtime_input=False,capture_only=True)
   with patch('asr_backend.load_asr_backend',return_value=FakeBackend()),patch('postprocess_rescan.run') as mock_rescan,patch('community_pipeline.finalize') as mock_finalize:code=text_worker.run(args,lambda event:None)
   self.assertEqual(code,0);mock_rescan.assert_called_once();mock_finalize.assert_not_called()

 def test_legacy_rescan_runs_after_diarization_in_same_worker(self):
  import json,types,wave
  from unittest.mock import patch
  import text_worker
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)/'session';root.mkdir()
   (root/'pipeline.json').write_text(json.dumps({'schemaVersion':3,'workflow':'text-then-community','diarizationEnabled':True,'streamingSTT':False,'retranscribeAfterStop':True,'dictionary':{'terms':[]}}))
   wav_path=Path(tmp)/'input.wav'
   with wave.open(str(wav_path),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(bytes(32000))
   class FakeBackend:
    model_type='cohere_asr_v2';supports_streaming=True;supports_native_word_timestamps=False
    def transcribe(self,audio,**kw):return SimpleNamespace(text='',words=[])
   order=[]
   args=SimpleNamespace(session=str(root),model=str(root),resume=False,input_wav=str(wav_path),device=None,chunk_seconds=2,realtime_input=False,capture_only=False)
   with patch('asr_backend.load_asr_backend',return_value=FakeBackend()),patch('community_pipeline.finalize',side_effect=lambda *a,**k:order.append('finalize')),patch('postprocess_rescan.run',side_effect=lambda *a,**k:order.append('rescan')):
    code=text_worker.run(args,lambda e:None)
   self.assertEqual(code,0);self.assertEqual(order,['finalize','rescan'])

if __name__=='__main__':unittest.main()
