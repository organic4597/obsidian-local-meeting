import sys,tempfile,types,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from endpoints import PauseHistory
from streaming_phrase import GrowingPhrase

class LongMeetingTests(unittest.TestCase):
 def test_two_hour_streaming_simulation_leaves_no_pending_audio_or_gaps(self):
  class Backend:
   def __init__(self):self.calls=0;self.max_audio=0
   def transcribe(self,audio,**kw):
    self.calls+=1;self.max_audio=max(self.max_audio,len(audio[0]))
    return types.SimpleNamespace(text='가'*min(200,self.calls),words=[])
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);(root/'pause-hints.u8').write_bytes(bytes(2*3600*50)) # continuous speech frames (50/s)
   hints=PauseHistory(root);backend=Backend();cursor=0.;phrase=None;previews=0;finals=0;ranges=[]
   for chunk in range(1,7201):
    available=float(chunk);stopped=chunk==7200
    while cursor<available-.02:
     plan=hints.plan(cursor,available,stopped)
     if not plan:break
     a,b,consumed,closed=plan
     if b-a<.18:cursor=max(consumed,b);continue
     if phrase is None:phrase=GrowingPhrase(backend,a)
     a=phrase.start;target=phrase.target(b,closed)
     if target is None:break
     if target>phrase.until+1e-5:
      part=np.zeros(round((target-phrase.until)*16000),dtype=np.float32)
      if closed:phrase.append(part,target)
      else:phrase.feed(part,target)
     if closed:
      phrase.finish();ranges.append((a,target));finals+=1;phrase=None;cursor=max(consumed,target)
     else:
      previews+=1
      break
   self.assertEqual(cursor,7200.)
   self.assertEqual(len(ranges),360)
   self.assertTrue(all(abs(ranges[i][0]-ranges[i-1][1])<1e-6 for i in range(1,len(ranges))))
   self.assertEqual(ranges[0][0],0.);self.assertEqual(ranges[-1][1],7200.)
   self.assertEqual(finals,360)
   self.assertLessEqual(backend.max_audio,20*16000+16)
   self.assertLess(backend.calls,3000)
   self.assertGreater(previews,1000)

if __name__=='__main__':unittest.main()
