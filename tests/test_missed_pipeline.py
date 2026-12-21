import json,sys,tempfile,types,unittest,wave
from pathlib import Path
from types import SimpleNamespace
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
import postprocess_rescan
from retranscribe import run as rescan
from quality import write_atomic

class FakeSession:
 def __init__(self,answers=None):self.calls=[];self.answers=answers or {}
 def transcribe(self,audio,**kw):
  length=len(audio[0]);self.calls.append(length)
  return SimpleNamespace(text=self.answers.get(length,'문맥 후보'))

def write_wav(path,seconds=6):
 with wave.open(str(path),'wb') as w:
  w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(bytes(32000*seconds))

class MissedPipelineTests(unittest.TestCase):
 def test_missed_pipeline_uses_diarization_after_asr_and_filters_duplicate_neighbor(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);model=root/'model';model.mkdir();(model/'config.json').write_text('{}')
   (root/'pipeline.json').write_text(json.dumps({'retranscribeAfterStop':True,'dictionary':{}}))
   (root/'transcript.json').write_text(json.dumps({'segments':[{'id':'s1','start':0,'end':1000,'text':'기존 발언'},{'id':'s2','start':3000,'end':5000,'text':''},{'id':'s3','start':6000,'end':7000,'text':'기존 발언2'}]}))
   (root/'community-refinement.json').write_text(json.dumps({'turns':[{'start':0,'end':1000,'speaker':'community_0'},{'start':1500,'end':2500,'speaker':'community_1'},{'start':5000,'end':5800,'speaker':'community_0'}]}))
   write_wav(root/'recording.wav',7)
   session=FakeSession({16000:'누락된 응답',12800:'기존 발언2',72000:'문맥',64000:'문맥'})
   events=[]
   result=postprocess_rescan.run(root,SimpleNamespace(model=str(model)),events.append,session)
   self.assertEqual(events[-1]['status'],'succeeded')
   gap_ids=[ident for ident in result['items'] if ident.startswith('gap_')]
   self.assertEqual(len(gap_ids),1)
   item=result['items'][gap_ids[0]]
   self.assertEqual(item['text'],'누락된 응답');self.assertEqual(item['kind'],'gap');self.assertEqual(item['speaker'],'community_1');self.assertEqual(item['reason'],'누락 의심 구간')
   self.assertEqual(len(result['filtered']),1)
   self.assertTrue(Path(root/result['candidateFile']).exists())
   self.assertEqual(sorted(session.calls),[12800,16000,64000,72000])
 def test_disabled_diarization_uses_local_energy_without_speaker_turns(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);model=root/'model';model.mkdir();(model/'config.json').write_text('{}')
   (root/'pipeline.json').write_text(json.dumps({'retranscribeAfterStop':True,'diarizationEnabled':False,'dictionary':{}}))
   (root/'transcript.json').write_text(json.dumps({'segments':[{'id':'s1','start':0,'end':1000,'text':'기존'}]}))
   tone=(np.sin(np.linspace(0,200,16000))*12000).astype('<i2').tobytes();silence=bytes(32000)
   with wave.open(str(root/'recording.wav'),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(tone+silence+tone+silence)
   session=FakeSession({16000:'에너지 구간 발언',8000:'문맥',48000:'문맥',40000:'문맥'})
   events=[]
   result=postprocess_rescan.run(root,SimpleNamespace(model=str(model)),events.append,session)
   self.assertEqual(events[-1]['status'],'succeeded')
   self.assertTrue(any(item.get('kind')=='gap' and item.get('speaker')=='unknown' for item in result['items'].values()))
 def test_locked_meeting_range_produces_no_candidate(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);model=root/'model';model.mkdir();(model/'config.json').write_text('{}')
   (root/'pipeline.json').write_text(json.dumps({'retranscribeAfterStop':True,'dictionary':{}}))
   (root/'transcript.json').write_text(json.dumps({'segments':[{'id':'s1','start':0,'end':6000,'text':''}]}))
   (root/'meeting.json').write_text(json.dumps({'segments':[{'id':'s1','start':0,'end':6000,'text':'','textLocked':True}],'anchors':{}}))
   (root/'community-refinement.json').write_text(json.dumps({'turns':[{'start':0,'end':6000,'speaker':'community_0'}]}))
   write_wav(root/'recording.wav',6)
   session=FakeSession();events=[]
   result=postprocess_rescan.run(root,SimpleNamespace(model=str(model)),events.append,session)
   self.assertEqual(session.calls,[])
   self.assertEqual(result['items'],{})
 def test_user_marked_suspects_are_processed_before_other_candidates(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);(root/'transcript.json').write_text(json.dumps({'segments':[{'id':'a','start':0,'end':1000,'text':'원문','suspect':True},{'id':'b','start':1000,'end':2000,'text':'원문','suspect':True}]}));write_wav(root/'recording.wav',2)
   session=FakeSession({16000:'후보',32000:'후보',64000:'후보',96000:'후보'})
   result=rescan(root,session,priority_ids=['b'],limit=1,output_root=root/'out')
   self.assertEqual(set(result['items']),{'b'});self.assertEqual(result['pending'],['a'])

if __name__=='__main__':unittest.main()
