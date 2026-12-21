import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from timing import clock_offset,percentile,summarize_display

class TimingTests(unittest.TestCase):
 def test_clock_offset_uses_round_trip_midpoint(self):
  offset,rtt=clock_offset(1000.,1060.,5000.)
  self.assertEqual(offset,-3970.);self.assertEqual(rtt,60.)
  with self.assertRaises(ValueError):clock_offset(10.,9.,0.)
 def test_percentile_handles_empty_and_interpolation(self):
  self.assertIsNone(percentile([],.5))
  self.assertAlmostEqual(percentile([10,20,30,40],.5),25.)
  self.assertAlmostEqual(percentile([10,20,30,40],.95),38.5)
  with self.assertRaises(ValueError):percentile([1],1.5)
 def test_display_summary_separates_background_and_ignores_unchanged_content(self):
  events=[
   {'kind':'first-display','at':100,'audioMs':1000,'recordingMs':1800},
   {'kind':'update','at':1200,'audioMs':2000,'recordingMs':3000},
   {'kind':'update','at':2200,'audioMs':4000,'recordingMs':4500},
   {'kind':'update','at':2400,'audioMs':4000,'recordingMs':5000,'hidden':True},
   {'kind':'update','at':3000,'audioMs':5000,'recordingMs':5600},
  ]
  summary=summarize_display(events)
  self.assertEqual(summary['firstDisplayCount'],1)
  self.assertEqual(summary['foregroundUpdates'],3)
  self.assertEqual(summary['backgroundUpdates'],1)
  self.assertEqual(summary['updateIntervalMs']['count'],2)
  self.assertEqual(summary['updateIntervalMs']['max'],1000.)
  self.assertAlmostEqual(summary['updateIntervalMs']['p95'],990.)
  self.assertEqual(summary['displayLagMs']['count'],4)
  self.assertGreater(summary['displayLagMs']['p50'],0)
  shifted=summarize_display(events,offset_ms=50.)
  self.assertEqual(shifted['updateIntervalMs']['max'],summary['updateIntervalMs']['max'])

if __name__=='__main__':unittest.main()
