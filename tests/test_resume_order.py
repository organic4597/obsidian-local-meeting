import json,sys,tempfile,unittest,wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from store import Store
from quality import RevisionStore

def prepare(root,config):
 with wave.open(str(root/'recording.wav'),'wb') as w:
  w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(bytes(32000))
 store=Store(root);store.add('queue/audio-000000000000-000000001000.pcm',0,1000);store.complete(1,{'segments':[]})
 revs=RevisionStore(store);revs.put({'id':'p1','start':0,'end':1000,'text':'확정 텍스트','speaker':'pending','textState':'stable'});revs.set('cursor',1);revs.export();store.close()
 (root/'pipeline.json').write_text(json.dumps(config))

class ResumeOrderTests(unittest.TestCase):
 def test_completed_resume_diarization_then_rescan_and_transcription_only_skips_finalize(self):
  import main as worker_main
  for enabled,expected in [(True,['finalize','rescan']),(False,['rescan'])]:
   with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp);prepare(root,{'diarizationEnabled':enabled,'retranscribeAfterStop':True})
    order=[]
    args=SimpleNamespace(session=str(root),resume=True,legacy_resume=False,refine_only=False)
    with patch('community_pipeline.finalize',side_effect=lambda *a,**k:order.append('finalize')),patch('postprocess_rescan.run',side_effect=lambda *a,**k:order.append('rescan')),patch('main.emit'),patch('text_worker.run',side_effect=AssertionError('must not load ASR')):
     code=worker_main.main(args)
    self.assertEqual(code,0);self.assertEqual(order,expected)
 def test_rescan_failure_is_reported_without_failing_resume_or_touching_transcript(self):
  import main as worker_main
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);prepare(root,{'diarizationEnabled':False,'retranscribeAfterStop':True})
   transcript=(root/'transcript.json').read_bytes();events=[]
   args=SimpleNamespace(session=str(root),resume=True,legacy_resume=False,refine_only=False)
   with patch('postprocess_rescan.run',side_effect=RuntimeError('optional candidate failure')),patch('main.emit',side_effect=events.append),patch('text_worker.run',side_effect=AssertionError('must not load ASR')):
    code=worker_main.main(args)
   self.assertEqual(code,0);self.assertEqual((root/'transcript.json').read_bytes(),transcript)
   self.assertTrue(any(e.get('diagnostics',{}).get('retranscriptionError')=='optional candidate failure' for e in events))
 def test_completed_resume_without_retranscribe_flag_only_finalizes(self):
  import main as worker_main
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);prepare(root,{'diarizationEnabled':True,'retranscribeAfterStop':False})
   args=SimpleNamespace(session=str(root),resume=True,legacy_resume=False,refine_only=False)
   with patch('community_pipeline.finalize') as finalize,patch('postprocess_rescan.run') as rescan,patch('main.emit'),patch('text_worker.run',side_effect=AssertionError('must not load ASR')):
    self.assertEqual(worker_main.main(args),0)
   finalize.assert_called_once();rescan.assert_not_called()

if __name__=='__main__':unittest.main()
