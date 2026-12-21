import json,os,sys,tempfile,time,unittest,wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from system_capture import SystemCapture

class SystemCaptureTest(unittest.TestCase):
    def helper(self,root,body):
        path=Path(root)/'fake-helper'
        path.write_text('#!'+sys.executable+'\n'+body)
        path.chmod(0o700);return path
    def test_mixes_both_sources_into_one_durable_pcm_and_queue(self):
        with tempfile.TemporaryDirectory() as tmp:
            h=self.helper(tmp,"""import struct,sys
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
block=struct.pack('<ff',.2,.4)*4800
for i in range(10):sys.stdout.buffer.write(block);sys.stdout.buffer.flush()
sys.stdin.readline()
""")
            events=[];c=SystemCapture(tmp,events.append,h,app_pid=123,seconds=2);c.start()
            deadline=time.monotonic()+5
            while c.diagnostics['samples']<16000 and time.monotonic()<deadline:time.sleep(.02)
            c.stop()
            with wave.open(str(Path(tmp)/'recording.wav'),'rb') as w:
                self.assertEqual((w.getnchannels(),w.getsampwidth(),w.getframerate(),w.getnframes()),(1,2,16000,16000))
                import numpy as np
                values=np.frombuffer(w.readframes(w.getnframes()),dtype='<i2')
                self.assertAlmostEqual(float(values[1000:].mean())/32767,.3,places=2)
            self.assertEqual(len(events),1)
            from pcm import read_pcm
            self.assertEqual(len(read_pcm(Path(tmp)/events[0]['path'])),16000)
            self.assertFalse(list(Path(tmp).rglob('*.pcm')))
    def test_diagnostics_report_16khz_output_samples_and_capture_wall_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            h=self.helper(tmp,"""import struct,sys
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
block=struct.pack('<ff',.2,.4)*4800
sys.stdout.buffer.write(block);sys.stdout.buffer.flush()
if sys.stdin.readline().strip()!='more':sys.exit(1)
sys.stdout.buffer.write(block);sys.stdout.buffer.flush()
sys.stdin.readline()
""")
            c=SystemCapture(tmp,lambda _:None,h,app_pid=123,seconds=2)
            c.start()
            deadline=time.monotonic()+5
            while c.diagnostics['samples']<1600 and time.monotonic()<deadline:time.sleep(.01)
            self.assertEqual(c.diagnostics['samples'],1600)
            first_wall=c.diagnostics['captureWallTimeMs']
            self.assertGreater(first_wall,0)
            c.proc.stdin.write(b'more\n');c.proc.stdin.flush()
            while c.diagnostics['samples']<3200 and time.monotonic()<deadline:time.sleep(.01)
            c.stop()
            self.assertEqual(c.diagnostics['sampleRate'],16000)
            self.assertEqual(c.diagnostics['samples'],3200)
            wall=c.diagnostics['captureWallTimeMs']
            self.assertGreaterEqual(wall,first_wall)
            self.assertAlmostEqual(wall,time.time()*1000,delta=5000)
    def test_unexpected_helper_exit_stops_and_preserves_wav(self):
        with tempfile.TemporaryDirectory() as tmp:
            h=self.helper(tmp,"""import sys,time
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush();time.sleep(.2);sys.exit(2)
""")
            c=SystemCapture(tmp,lambda _:None,h);c.start()
            self.assertTrue(c.stop_event.wait(5))
            with self.assertRaises(RuntimeError):c.stop()
            with wave.open(str(Path(tmp)/'recording.wav'),'rb') as w:self.assertEqual(w.getframerate(),16000)
    def test_nondefault_microphone_is_rejected_before_recording(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(RuntimeError):SystemCapture(tmp,lambda _:None,'/missing',device=2)
            self.assertFalse((Path(tmp)/'recording.wav').exists())
    def test_worker_messages_follow_selected_language(self):
        from i18n import set_language
        with tempfile.TemporaryDirectory() as tmp:
            set_language('en')
            try:
                c=SystemCapture(tmp,lambda _:None,'/missing')
                self.assertEqual(c.diagnostics['device'],'Preparing')
                with self.assertRaises(RuntimeError) as caught:SystemCapture(tmp,lambda _:None,'/missing',device=2)
                self.assertIn('default microphone',str(caught.exception))
            finally:
                set_language('ko')
    def test_invalid_app_id_does_not_fall_back_to_global_capture(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):SystemCapture(tmp,lambda _:None,'/missing',app_pid=0)
            self.assertFalse((Path(tmp)/'recording.wav').exists())
    def test_device_switch_event_preserves_continuous_wav_and_records_diagnostics(self):
        with tempfile.TemporaryDirectory() as tmp:
            h=self.helper(tmp,"""import struct,sys
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
block=struct.pack('<ff',.2,.2)*4800
for _ in range(5):sys.stdout.buffer.write(block);sys.stdout.buffer.flush()
sys.stderr.write('SWITCHED 180 AirPods Pro\\n');sys.stderr.flush()
for _ in range(5):sys.stdout.buffer.write(block);sys.stdout.buffer.flush()
sys.stdin.readline()
""")
            events=[];c=SystemCapture(tmp,events.append,h,seconds=2);c.start()
            deadline=time.monotonic()+5
            while c.diagnostics['samples']<16000 and time.monotonic()<deadline:time.sleep(.02)
            c.stop()
            self.assertEqual(c.diagnostics['deviceSwitches'],1)
            self.assertIn('AirPods Pro',c.diagnostics['lastDeviceSwitch'])
            with wave.open(str(Path(tmp)/'recording.wav'),'rb') as w:
                self.assertEqual(w.getnframes(),16000)
    def test_multiple_app_pids_are_forwarded_to_helper(self):
        with tempfile.TemporaryDirectory() as tmp:
            marker=Path(tmp)/'args.json'
            h=self.helper(tmp,f"""import json,sys
open({str(marker)!r},'w').write(json.dumps(sys.argv[1:]))
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
sys.stdin.readline()
""")
            c=SystemCapture(tmp,lambda _:None,h,app_pids=[101,102],seconds=2)
            c.start()
            deadline=time.monotonic()+5
            while not marker.exists() and time.monotonic()<deadline:time.sleep(.02)
            c.stop()
            args=json.loads(marker.read_text())
            self.assertEqual(args[:2],['--pids','101,102'])
    def test_locale_language_and_directories_are_forwarded_to_helper(self):
        with tempfile.TemporaryDirectory() as tmp:
            marker=Path(tmp)/'args.json'
            h=self.helper(tmp,f"""import json,sys
open({str(marker)!r},'w').write(json.dumps(sys.argv[1:]))
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
sys.stdin.readline()
""")
            c=SystemCapture(tmp,lambda _:None,h,app_pids=[101,102],seconds=2,language='xx',locale_dir=[tmp,'/second/locale'])
            c.start()
            deadline=time.monotonic()+5
            while not marker.exists() and time.monotonic()<deadline:time.sleep(.02)
            c.stop()
            self.assertEqual(json.loads(marker.read_text()),[
                '--pids','101,102','--language','xx',
                '--locale-dir',tmp,'--locale-dir','/second/locale',
            ])
    def test_watch_app_pid_is_forwarded_and_invalid_pid_lists_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            marker=Path(tmp)/'args.json'
            h=self.helper(tmp,f"""import json,sys
open({str(marker)!r},'w').write(json.dumps(sys.argv[1:]))
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
sys.stdin.readline()
""")
            c=SystemCapture(tmp,lambda _:None,h,app_pids=[101,102],watch_app_pid=55,seconds=2)
            c.start()
            deadline=time.monotonic()+5
            while not marker.exists() and time.monotonic()<deadline:time.sleep(.02)
            c.stop()
            self.assertEqual(json.loads(marker.read_text()),['--pids','101,102','--watch-app-pid','55'])
            with self.assertRaises(ValueError):SystemCapture(tmp,lambda _:None,'/missing',app_pids=[])
            with self.assertRaises(ValueError):SystemCapture(tmp,lambda _:None,'/missing',app_pids=[101,0])
            with self.assertRaises(ValueError):SystemCapture(tmp,lambda _:None,'/missing',app_pids=list(range(1,66)))
            with self.assertRaises(ValueError):SystemCapture(tmp,lambda _:None,'/missing',app_pids=[101],watch_app_pid=0)
    def test_writes_source_sidecars_aligned_with_mix(self):
        with tempfile.TemporaryDirectory() as tmp:
            h=self.helper(tmp,"""import struct,sys
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
block=struct.pack('<ff',.2,.4)*4800
for i in range(10):sys.stdout.buffer.write(block);sys.stdout.buffer.flush()
sys.stdin.readline()
""")
            events=[];c=SystemCapture(tmp,events.append,h,app_pid=123,seconds=2);c.start()
            deadline=time.monotonic()+5
            while c.diagnostics['samples']<16000 and time.monotonic()<deadline:time.sleep(.02)
            c.stop()
            with wave.open(str(Path(tmp)/'recording.wav'),'rb') as mix, wave.open(str(Path(tmp)/'sources/microphone.wav'),'rb') as mic, wave.open(str(Path(tmp)/'sources/system.wav'),'rb') as system:
                self.assertEqual(mix.getnframes(),mic.getnframes())
                self.assertEqual(mix.getnframes(),system.getnframes())
                import numpy as np
                self.assertAlmostEqual(float(np.frombuffer(mic.readframes(mic.getnframes()),dtype='<i2')[1000:].mean())/32767,.2,places=2)
                self.assertAlmostEqual(float(np.frombuffer(system.readframes(system.getnframes()),dtype='<i2')[1000:].mean())/32767,.4,places=2)
            from source_audio import read_source_manifest
            self.assertTrue(read_source_manifest(tmp)['complete'])
            self.assertTrue(c.diagnostics['sourceSeparated'])
    def test_source_write_failure_stops_recording_and_marks_incomplete(self):
        from unittest.mock import patch
        from source_audio import SourceAudioWriter,read_source_manifest
        with tempfile.TemporaryDirectory() as tmp:
            h=self.helper(tmp,"""import struct,sys
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
sys.stdout.buffer.write(struct.pack('<ff',.2,.4)*4800);sys.stdout.buffer.flush()
sys.stdin.readline()
""")
            c=SystemCapture(tmp,lambda _:None,h,app_pid=123,seconds=2)
            with patch.object(SourceAudioWriter,'append',side_effect=OSError('disk full')):
                c.start()
                self.assertTrue(c.stop_event.wait(5))
            with self.assertRaises(RuntimeError):c.stop()
            self.assertFalse(read_source_manifest(tmp)['complete'])
