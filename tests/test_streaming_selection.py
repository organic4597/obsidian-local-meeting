import json,sys,tempfile,unittest,wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from compare_streaming import evaluate_candidate
from p2_schema import SCHEMA_VERSION

def baseline():
 return {'schemaVersion':SCHEMA_VERSION,'display':{'firstLatencyMs':{'p95':1500},'updateIntervalMs':{'p95':3500,'max':4200}},'inference':{'cumulativeSeconds':10.0},'quality':{'cer':0.04,'silenceFalseFinals':0,'missedSpeechRate':0.04,'falseCandidatesPer10Min':0},'integrity':{'wavLost':0,'duplicateFinals':0,'editLoss':0,'autoApplied':0}}
def good():
 return {'schemaVersion':SCHEMA_VERSION,'display':{'firstLatencyMs':{'p95':900},'updateIntervalMs':{'p95':1900,'max':2800}},'inference':{'cumulativeSeconds':11.8},'quality':{'cer':0.044,'silenceFalseFinals':0,'missedSpeechRate':0.025,'falseCandidatesPer10Min':0.5},'integrity':{'wavLost':0,'duplicateFinals':0,'editLoss':0,'autoApplied':0},'memory':{'combinedPeakRssBytes':1000}}

class StreamingSelectionTests(unittest.TestCase):
 def test_complete_candidate_meeting_all_gates_is_adopted(self):
  result=evaluate_candidate(baseline(),good())
  self.assertTrue(result['adopted']);self.assertEqual(result['decision'],'adopt');self.assertEqual(result['reasons'],['all measured gates passed'])
 def test_missing_measurements_hold_instead_of_passing(self):
  candidate=good();del candidate['inference']['cumulativeSeconds']
  result=evaluate_candidate(baseline(),candidate)
  self.assertEqual(result['decision'],'hold');self.assertFalse(result['adopted'])
  self.assertIn('missing measurements',result['reasons'][0])
 def test_missing_integrity_fields_hold_instead_of_being_treated_as_zero(self):
  for key in ('wavLost','duplicateFinals','editLoss','autoApplied'):
   candidate=good();del candidate['integrity'][key]
   result=evaluate_candidate(baseline(),candidate)
   self.assertEqual(result['decision'],'hold',key);self.assertFalse(result['adopted'])
  candidate=good();candidate.pop('integrity')
  self.assertEqual(evaluate_candidate(baseline(),candidate)['decision'],'hold')
 def test_schema_version_is_required(self):
  candidate=good();candidate['schemaVersion']='old'
  self.assertEqual(evaluate_candidate(baseline(),candidate)['decision'],'hold')
  candidate=good();candidate.pop('schemaVersion')
  self.assertEqual(evaluate_candidate(baseline(),candidate)['decision'],'hold')
 def test_any_data_loss_or_inference_or_quality_regression_rejects(self):
  for mutate in [lambda c:c['integrity'].update(wavLost=1),lambda c:c['inference'].update(cumulativeSeconds=12.1),lambda c:c['display']['updateIntervalMs'].update(max=3001),lambda c:c['display']['firstLatencyMs'].update(p95=1051),lambda c:c['quality'].update(cer=0.0451),lambda c:c['quality'].update(silenceFalseFinals=1),lambda c:c['quality'].update(missedSpeechRate=0.03)]:
   candidate=good();mutate(candidate);result=evaluate_candidate(baseline(),candidate)
   self.assertFalse(result['adopted']);self.assertEqual(result['decision'],'reject')
 def test_preview_only_candidate_requires_p1_final_and_combined_memory_limit(self):
  candidate=good();opts={'previewOnlyFallback':True,'finalUsesP1':False,'memoryLimitBytes':1500}
  self.assertFalse(evaluate_candidate(baseline(),candidate,opts)['adopted'])
  opts['finalUsesP1']=True
  self.assertTrue(evaluate_candidate(baseline(),candidate,opts)['adopted'])
  opts['memoryLimitBytes']=900
  self.assertFalse(evaluate_candidate(baseline(),candidate,opts)['adopted'])
 def test_recovery_gate_requires_all_fault_injection_passes(self):
  candidate=good();candidate['recovery']={'forcedKill':'pass','sleepWake':'pass','reconnect':'fail','duplicateResponse':'pass'}
  self.assertFalse(evaluate_candidate(baseline(),candidate,{'requireRecovery':True})['adopted'])
  candidate['recovery']['reconnect']='pass'
  self.assertTrue(evaluate_candidate(baseline(),candidate,{'requireRecovery':True})['adopted'])
 def test_unmodified_p2_report_output_feeds_directly_into_compare(self):
  from p2_report import build_report
  def session(root,duration,inference_seconds,first_p95,update_p95,update_max,cer_text_i):
   root.mkdir(parents=True)
   with wave.open(str(root/'recording.wav'),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(bytes(32000*duration))
   (root/'metrics.json').write_text(json.dumps({'failed':False,'inference':[{'provisional':True,'processingSeconds':inference_seconds,'waitMs':5}],'silenceFalseFinals':0,'integrity':{'wavLost':0,'duplicateFinals':0,'editLoss':0,'autoApplied':0}}))
   (root/'diagnostics.json').write_text(json.dumps({'previewTiming':{'summary':{'firstDisplayCount':1,'updateIntervalMs':{'count':2,'p50':update_p95,'p95':update_p95,'max':update_max},'firstDisplayLatencyMs':{'count':1,'p50':first_p95,'p95':first_p95,'max':first_p95}}}}))
   text='정확한 전사입니다'[:(cer_text_i or 10)]
   (root/'transcript.json').write_text(json.dumps({'segments':[{'id':'a','start':0,'end':1000,'text':text,'rawText':text,'speaker':'community_0'}]}))
   return {'segments':[{'id':'a','start':0,'end':1000,'referenceText':'정확한 전사입니다','referenceSpeakers':['community_0']}]}
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)
   baseline_ref=session(root/'base',2,10.0,1500,3500,4200,10)
   candidate_ref=session(root/'cand',2,11.8,900,1900,2800,10)
   baseline_report=build_report(root/'base',baseline_ref)
   candidate_report=build_report(root/'cand',candidate_ref)
   result=evaluate_candidate(baseline_report,candidate_report)
   self.assertEqual(result['decision'],'adopt',result['reasons'])
   self.assertEqual(baseline_report['schemaVersion'],SCHEMA_VERSION)
   # Missing integrity measurement from a raw session report must hold, not adopt.
   text=json.dumps(candidate_report);candidate_report['integrity'].pop('wavLost')
   self.assertEqual(evaluate_candidate(baseline_report,candidate_report)['decision'],'hold')

if __name__=='__main__':unittest.main()
