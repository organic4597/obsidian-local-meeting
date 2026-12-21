import unittest,sys,types
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from streaming_phrase import GrowingPhrase,relabel_recent
from text_worker import committed_cursor
class StreamingTests(unittest.TestCase):
 def test_language_is_forwarded_to_growing_asr(self):
  class Backend:
   def __init__(self):self.calls=[]
   def transcribe(self,audio,**kw):self.calls.append(kw);return types.SimpleNamespace(text='',words=[])
  backend=Backend();phrase=GrowingPhrase(backend,0.,language='en');phrase.feed(np.zeros(16000,dtype=np.float32),1.)
  self.assertEqual(backend.calls[-1]['language'],'en')
 def test_recovery_never_skips_provisional_audio(self):
  self.assertEqual(committed_cursor([{'end':9000,'textState':'provisional'},{'end':3000,'textState':'stable'}],3.),3.)
 def test_speaker_results_update_same_id_without_changing_text(self):
  old={'id':'a','start':0,'end':1000,'speaker':'pending','text':'사용자 확인용','textState':'provisional'}
  class Store:
   def all(self):return [old]
   def put(self,s):return s
  events=[];relabel_recent(Store(),[{'start':0,'end':1000,'speaker':'live_1'}],8.,events.append,'m');self.assertEqual(events[0]['segment']['speaker'],'live_1');self.assertEqual(events[0]['segment']['text'],old['text']);self.assertEqual(events[0]['segment']['id'],'a')

class PreviewScheduleTests(unittest.TestCase):
 def test_p1_schedule_keeps_three_to_four_second_interval(self):
  from streaming_phrase import PreviewSchedule
  schedule=PreviewSchedule('p1')
  self.assertEqual(schedule.interval(0.),1.0)
  schedule.record(.2)
  self.assertEqual(schedule.interval(1.),3.0)
  self.assertEqual(schedule.interval(7.),3.0)
  self.assertEqual(schedule.interval(8.),4.0)
  schedule.record(.8)
  self.assertEqual(schedule.interval(9.),4.0)
 def test_adaptive_schedule_uses_recent_inference_cost_and_display_deadline(self):
  from streaming_phrase import PreviewSchedule
  schedule=PreviewSchedule('adaptive',window=3,max_gap=3.0)
  self.assertEqual(schedule.interval(0.),1.0)
  for cost in (.4,.5,.6):schedule.record(cost)
  self.assertAlmostEqual(schedule.cost(),.5)
  self.assertAlmostEqual(schedule.interval(5.),2.5)
  for cost in (1.3,1.4,1.5):schedule.record(cost)
  self.assertAlmostEqual(schedule.interval(5.),1.6)
  for cost in (2.4,2.5,2.6):schedule.record(cost)
  self.assertEqual(schedule.interval(5.),1.0)
 def test_adaptive_phrase_coalesces_waiting_audio_and_prioritizes_final(self):
  from streaming_phrase import GrowingPhrase
  class Backend:
   def __init__(self):self.calls=0
   def transcribe(self,audio,**kw):
    self.calls+=1
    return types.SimpleNamespace(text='x'*self.calls,words=[])
  backend=Backend();p=GrowingPhrase(backend,0.,scheduler='adaptive')
  self.assertEqual(p.target(1.0,False),1.0)
  p.feed(np.zeros(16000,dtype=np.float32),1.0)
  # Several seconds of audio may accumulate while inference runs; the next call reads only the newest prefix.
  self.assertIsNone(p.target(1.5,False))
  self.assertEqual(p.target(4.0,False),4.0)
  self.assertEqual(p.target(19.5,True),19.5)
  self.assertIsNone(p.target(21.0,False))
