import json,sys,tempfile,unittest,wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from p2_report import build_report,summarize_inference

class P2ReportTests(unittest.TestCase):
 def test_inference_summary_handles_provisional_and_final_calls(self):
  summary=summarize_inference([{'provisional':True,'processingSeconds':0.2,'waitMs':10},{'provisional':False,'processingSeconds':0.5,'waitMs':20},{'provisional':True,'processingSeconds':0.4,'waitMs':30}])
  self.assertEqual(summary['calls'],3);self.assertEqual(summary['provisionalCalls'],2);self.assertEqual(summary['finalCalls'],1)
  self.assertAlmostEqual(summary['cumulativeSeconds'],1.1);self.assertAlmostEqual(summary['processingSeconds']['p50'],0.4);self.assertAlmostEqual(summary['waitMs']['p95'],29.)
 def test_session_report_recomputes_metrics_without_transcript_text(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)
   with wave.open(str(root/'recording.wav'),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(bytes(32000*2))
   (root/'metrics.json').write_text(json.dumps({'failed':False,'peak_rss_bytes':123,'inference':[{'provisional':True,'processingSeconds':0.3,'waitMs':5}],'timings':{'startedMs':0,'modelReadyMs':2000,'stoppedMs':4000}}))
   (root/'diagnostics.json').write_text(json.dumps({'previewTiming':{'summary':{'firstDisplayCount':1,'updateIntervalMs':{'p50':1500,'p95':1900,'max':2800}}}}))
   (root/'postprocess/artifacts/diarization/key/attempt').mkdir(parents=True)
   (root/'postprocess/artifacts/diarization/key/attempt/result.json').write_text(json.dumps({'event':{'processingSeconds':2.5,'detectedSpeakers':2,'timings':{'modelLoadSeconds':0.5,'totalSeconds':2.5}}}))
   (root/'postprocess-v1.json').write_text(json.dumps({'schemaVersion':1,'stages':{'diarization':{'artifact':'postprocess/artifacts/diarization/key/attempt/result.json'}}}))
   (root/'transcript.json').write_text(json.dumps({'segments':[{'id':'a','start':0,'end':1000,'text':'비공개 원문','rawText':'비공개 원문','speaker':'community_0'}]}))
   reference={'segments':[{'id':'a','start':0,'end':1000,'referenceText':'비공개 원문','referenceSpeakers':['community_0']}]}
   report=build_report(root,reference)
   self.assertEqual(report['audio']['seconds'],2.0);self.assertEqual(report['audio']['recordingBytes'],64044)
   self.assertEqual(report['inference']['cumulativeSeconds'],0.3)
   self.assertEqual(report['timings']['modelReadyMs'],2000)
   self.assertEqual(report['previewTiming']['updateIntervalMs']['max'],2800)
   self.assertEqual(report['diarization']['detectedSpeakers'],2)
   self.assertEqual(report['accuracy']['CER'],0.0)
   self.assertNotIn('비공개 원문',json.dumps(report,ensure_ascii=False))

if __name__=='__main__':unittest.main()
