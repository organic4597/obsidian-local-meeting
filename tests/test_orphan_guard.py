import subprocess,sys,time,unittest
from pathlib import Path

WORKER_DIR=str(Path(__file__).resolve().parents[1]/'worker')

class OrphanGuardTests(unittest.TestCase):
    def test_parent_watch_exits_promptly_when_stdin_closes(self):
        script=f"""
import sys, time
sys.path.insert(0, {WORKER_DIR!r})
from community_diarize import start_parent_watch
start_parent_watch(interval=0.1)
print('READY', flush=True)
time.sleep(30)
"""
        proc=subprocess.Popen([sys.executable,'-u','-c',script],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:
            self.assertEqual(proc.stdout.readline().strip(),'READY')
            started=time.monotonic()
            proc.stdin.close()
            code=proc.wait(timeout=3)
            self.assertNotEqual(code,0)
            self.assertLess(time.monotonic()-started,2.5)
        finally:
            if proc.poll() is None:
                proc.kill();proc.wait()
            if proc.stdout:proc.stdout.close()
            if proc.stderr:proc.stderr.close()

if __name__=='__main__':unittest.main()
