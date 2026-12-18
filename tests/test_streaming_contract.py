import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from streaming_contract import (ContractError,PROTOCOL_VERSION,StreamingSession,append_message,final_message,partial_message,ready_message,start_message,validate_ready)

class StreamingContractTests(unittest.TestCase):
 def session(self,persist=None):
  s=StreamingSession('meeting-1',persist=persist)
  s.handshake(ready_message())
  return s
 def test_start_ready_rejects_protocol_or_capability_mismatch_before_audio(self):
  start=start_message('meeting-1',0)
  validate_ready(ready_message(),start)
  with self.assertRaises(ContractError):validate_ready(ready_message(protocol=2),start)
  with self.assertRaises(ContractError):validate_ready(ready_message(incremental=False),start)
  with self.assertRaises(ContractError):validate_ready(ready_message(max_input_ms=1000),start)
  with self.assertRaises(ContractError):start_message('meeting-1',0,sample_rate=8000)
  with self.assertRaises(ContractError):append_message(1,0,16000*40,16000*40)
 def test_append_requires_contiguous_frames_and_sample_count(self):
  s=self.session()
  self.assertTrue(s.handshake(ready_message()))
  with self.assertRaises(ContractError):s.append(1,0,160,159)
  with self.assertRaises(ContractError):s.append(2,0,160,160)
  s.append(1,0,160,160)
  with self.assertRaises(ContractError):s.append(2,160,320,159)
  with self.assertRaises(ContractError):s.append(3,161,321,160)
  s.append(2,160,320,160)
 def test_partial_revisions_only_show_increasing_revision_per_utterance(self):
  s=self.session()
  first=s.apply_partial(partial_message('u1',1,0,160,'안'))
  self.assertEqual(first['text'],'안')
  self.assertIsNone(s.apply_partial(partial_message('u1',1,0,160,'같은 개정')))
  self.assertEqual(s.apply_partial(partial_message('u1',2,0,320,'안녕'))['text'],'안녕')
  self.assertIsNone(s.apply_partial(partial_message('u1',1,0,320,'낮은 개정')))
  self.assertEqual(s.apply_partial(partial_message('u2',1,320,480,'다음'))['text'],'다음')
 def test_final_commit_is_transactional_and_deduplicated_by_id_and_range(self):
  calls=[]
  def persist(payload,cursor):
   calls.append((payload['utteranceId'],cursor))
   if payload['utteranceId']=='fail':raise RuntimeError('disk full')
  s=self.session(persist)
  s.append(1,0,1000,1000)
  with self.assertRaises(RuntimeError):s.apply_final(final_message('meeting-1','fail',1,0,500,'저장 실패'))
  self.assertEqual(s.confirmed_cursor,0);self.assertEqual(s.final_ids,set())
  committed=s.apply_final(final_message('meeting-1','u1',1,0,500,'확정 발언'))
  self.assertEqual(committed['text'],'확정 발언');self.assertEqual(s.confirmed_cursor,500);self.assertEqual(calls[-1],('u1',500))
  self.assertIsNone(s.apply_final(final_message('meeting-1','u1',2,0,500,'중복')))
  self.assertEqual(len(calls),2)
  with self.assertRaises(ContractError):s.apply_final(final_message('meeting-1','u2',1,400,900,'겹침'))
  with self.assertRaises(ContractError):s.apply_final(final_message('other','u3',1,500,900,'다른 회의'))
  self.assertEqual(s.flush()['lastFinal']['utteranceId'],'u1')
  self.assertTrue(s.apply_final(final_message('meeting-1','u3',1,500,900,'다음 발언')))
  self.assertEqual(s.confirmed_cursor,900)
 def test_generation_switch_discards_stale_events_and_two_consecutive_failures_freeze_recovery(self):
  s=self.session()
  s.append(1,0,160,160)
  start=s.recover(0)
  self.assertEqual(start['generation'],1)
  self.assertFalse(s.accepts(0));self.assertFalse(s.accepts(1))
  with self.assertRaises(ContractError):s.apply_partial(partial_message('u1',1,0,160,'이전 세대'))
  with self.assertRaises(ContractError):s.append(1,160,320,160)
  s.handshake(ready_message());self.assertTrue(s.accepts(1));s.append(1,0,160,160)
  self.assertEqual(s.apply_partial(partial_message('u1',1,0,160,'새 세대'))['text'],'새 세대')
  self.assertFalse(s.record_failure())
  s.record_success()
  self.assertEqual(s.failures,0)
  self.assertFalse(s.record_failure())
  self.assertTrue(s.record_failure())
  self.assertTrue(s.fallback)
  with self.assertRaises(ContractError):s.recover(0)

if __name__=='__main__':unittest.main()
