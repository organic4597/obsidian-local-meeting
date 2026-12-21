import json,sys,tempfile,unittest,wave
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from missed_speech import detect_gaps,energy_intervals,acceptable_text,is_duplicate_text,subtract_intervals,merge_intervals

class MissedSpeechTests(unittest.TestCase):
 def test_overlapping_turns_are_counted_once_and_empty_segments_become_candidates(self):
  turns=[{'start':1000,'end':3000,'speaker':'a'},{'start':1500,'end':3500,'speaker':'b'},{'start':5000,'end':6000,'speaker':'a'}]
  segments=[{'id':'s1','start':0,'end':1000,'text':'기존 발언'},{'id':'s2','start':3500,'end':5000,'text':'   '}]
  found=detect_gaps(segments,turns,duration_ms=7000,min_speech_ms=250)
  self.assertEqual([(c['start'],c['end']) for c in found],[(1000,3500),(5000,6000)])
  self.assertEqual(found[0]['speechMs'],2500)
  self.assertEqual(found[0]['ratio'],round(2500/6000,4))
 def test_deleted_or_locked_ranges_are_never_proposed(self):
  turns=[{'start':0,'end':10000,'speaker':'a'}]
  meeting={'segments':[{'id':'u1','start':0,'end':2000,'text':'x','textLocked':True},{'id':'u2','start':4000,'end':6000,'text':'y'},{'id':'u3','start':8000,'end':10000,'text':'z'}],'anchors':{'u2':{'deleted':True},'u3':{'locked':True}}}
  found=detect_gaps([],turns,meeting=meeting,duration_ms=10000)
  self.assertEqual([(c['start'],c['end']) for c in found],[(2000,4000),(6000,8000)])
 def test_short_backchannel_interval_can_be_kept_and_long_speech_is_capped(self):
  turns=[{'start':0,'end':300,'speaker':'a'},{'start':1000,'end':26000,'speaker':'a'}]
  short=detect_gaps([],turns,duration_ms=30000,min_speech_ms=200,max_speech_ms=24000)
  self.assertEqual([(c['start'],c['end']) for c in short],[(0,300)])
  default=detect_gaps([],turns,duration_ms=30000)
  self.assertEqual([(c['start'],c['end']) for c in default],[(0,300)])
 def test_local_energy_detection_finds_tone_without_any_speaker_model(self):
  with tempfile.TemporaryDirectory() as tmp:
   path=Path(tmp)/'recording.wav'
   tone=(np.sin(np.linspace(0,200,16000))*12000).astype('<i2').tobytes()
   silence=bytes(16000*2*2)
   with wave.open(str(path),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(silence+tone+silence)
   found=energy_intervals(path)
   self.assertEqual(len(found),1);self.assertAlmostEqual(found[0][0]/1000,2.0,delta=.1);self.assertAlmostEqual(found[0][1]/1000,3.0,delta=.1)
 def test_copied_neighbor_text_and_weak_results_are_rejected(self):
  self.assertTrue(is_duplicate_text('네 알겠습니다',['네 알겠습니다.']))
  self.assertTrue(is_duplicate_text('알겠습니다',['네, 알겠습니다']))
  self.assertFalse(is_duplicate_text('다음 주 화요일',['네 알겠습니다']))
  self.assertFalse(acceptable_text('네',['다른 말']))
  self.assertFalse(acceptable_text('',[]))
  self.assertTrue(acceptable_text('좋습니다',['다른 말']))
 def test_interval_helpers_merge_and_subtract(self):
  self.assertEqual(merge_intervals([(0,2),(1,3),(5,6)]),[(0,3),(5,6)])
  self.assertEqual(subtract_intervals([(0,10)],[(2,4),(6,8)]),[(0,2),(4,6),(8,10)])

if __name__=='__main__':unittest.main()
