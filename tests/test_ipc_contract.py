import json,unittest
from pathlib import Path

FIXTURE_DIR=Path(__file__).resolve().parent/'fixtures'/'ipc'
ALLOWED_TYPES={'hello','ready','capture_clock','status','segment','config_applied','postprocess_stage','speaker_refinement','error','stopped'}

class IpcContractTests(unittest.TestCase):
    def test_valid_v2_fixtures_are_valid_json_with_protocol_2_shape(self):
        lines=(FIXTURE_DIR/'valid-events-v2.jsonl').read_text(encoding='utf-8').strip().splitlines()
        self.assertGreaterEqual(len(lines),10)
        seen=set()
        for line in lines:
            event=json.loads(line)
            self.assertIn(event['type'],ALLOWED_TYPES)
            seen.add(event['type'])
            if event['type']=='hello':
                self.assertEqual(event['protocol'],2)
            if event['type']=='speaker_refinement':
                self.assertEqual(len({t['speaker'] for t in event['turns']}),event['detectedSpeakers'])
                self.assertEqual(len(event['passId']),64)
            if event['type']=='postprocess_stage':
                self.assertIn(event['stage'],{'asr','rescan','diarization','alignment'})
                self.assertIn(event['status'],{'running','succeeded','failed','waiting_input'})
                if 'artifact' in event:
                    self.assertTrue(event['artifact'].startswith('postprocess/artifacts/'))
                    self.assertNotIn('..',event['artifact'].split('/'))
        self.assertEqual(seen,ALLOWED_TYPES)

if __name__=='__main__':unittest.main()
