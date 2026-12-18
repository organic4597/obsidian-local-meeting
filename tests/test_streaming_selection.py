import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from compare_streaming import evaluate_candidate

def baseline():
 return {'display':{'firstLatencyMs':{'p95':1500},'updateIntervalMs':{'p95':3500,'max':4200}},'inference':{'cumulativeSeconds':10.0},'quality':{'cer':0.04,'silenceFalseFinals':0,'missedSpeechRate':0.04,'falseCandidatesPer10Min':0}}
def good():
 return {'display':{'firstLatencyMs':{'p95':900},'updateIntervalMs':{'p95':1900,'max':2800}},'inference':{'cumulativeSeconds':11.8},'quality':{'cer':0.044,'silenceFalseFinals':0,'missedSpeechRate':0.025,'falseCandidatesPer10Min':0.5},'integrity':{'wavLost':0,'duplicateFinals':0,'editLoss':0,'autoApplied':0},'memory':{'combinedPeakRssBytes':1000}}

class StreamingSelectionTests(unittest.TestCase):
 def test_complete_candidate_meeting_all_gates_is_adopted(self):
  result=evaluate_candidate(baseline(),good())
  self.assertTrue(result['adopted']);self.assertEqual(result['decision'],'adopt');self.assertEqual(result['reasons'],['all measured gates passed'])
 def test_missing_measurements_hold_instead_of_passing(self):
  candidate=good();del candidate['inference']['cumulativeSeconds']
  result=evaluate_candidate(baseline(),candidate)
  self.assertEqual(result['decision'],'hold');self.assertFalse(result['adopted'])
  self.assertIn('missing measurements',result['reasons'][0])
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

if __name__=='__main__':unittest.main()
