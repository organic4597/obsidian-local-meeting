import json,os,shutil,struct,subprocess,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
@unittest.skipUnless(shutil.which('swiftc'),'swiftc is required for the native host experiment')
class TranscribeHostTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.temp=tempfile.TemporaryDirectory();cls.binary=Path(cls.temp.name)/'transcribe-host'
  subprocess.run(['swiftc','-target',f'{os.uname().machine}-apple-macosx15.0',str(ROOT/'native/TranscribeHost.swift'),'-o',str(cls.binary)],check=True,capture_output=True)
 @classmethod
 def tearDownClass(cls):cls.temp.cleanup()
 def frame(self,value):
  body=json.dumps(value).encode();return struct.pack('>I',len(body))+body
 def read_frame(self,stream):
  header=stream.read(4)
  if len(header)!=4:return None
  size=struct.unpack('>I',header)[0]
  return json.loads(stream.read(size))
 def test_contract_over_local_pipes_and_parent_eof_cleanup(self):
  read_fd,write_fd=os.pipe()
  process=subprocess.Popen([str(self.binary),'--pcm-fd',str(read_fd)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,pass_fds=(read_fd,))
  os.close(read_fd)
  try:
   process.stdin.write(self.frame({'type':'start','protocol':1,'meetingId':'meeting-1','generation':0,'sampleRate':16000,'language':'ko'}));process.stdin.flush()
   ready=self.read_frame(process.stdout);self.assertEqual(ready['type'],'ready');self.assertTrue(ready['incremental']);self.assertEqual(ready['maxInputMs'],30000)
   samples=1600
   process.stdin.write(self.frame({'type':'append','sequence':1,'startFrame':0,'endFrame':samples,'samples':samples}));process.stdin.flush()
   os.write(write_fd,b'\0\0\0\0'*samples)
   partial=self.read_frame(process.stdout);self.assertEqual(partial['type'],'partial');self.assertEqual(partial['revision'],1);self.assertEqual(partial['endFrame'],samples)
   process.stdin.write(self.frame({'type':'flush'}));process.stdin.flush()
   final=self.read_frame(process.stdout);self.assertEqual(final['type'],'final');self.assertEqual(final['startFrame'],0);self.assertEqual(final['endFrame'],samples);self.assertEqual(final['meetingId'],'meeting-1')
   flushed=self.read_frame(process.stdout);self.assertEqual(flushed['type'],'flushed');self.assertEqual(flushed['cursorFrame'],samples);self.assertEqual(flushed['lastFinal']['utteranceId'],final['utteranceId'])
   process.stdin.write(self.frame({'type':'close'}));process.stdin.flush()
   self.assertEqual(self.read_frame(process.stdout)['type'],'closed')
   self.assertEqual(process.wait(timeout=5),0)
   os.close(write_fd);write_fd=None
  finally:
   if write_fd is not None:os.close(write_fd)
   for stream in (process.stdin,process.stdout,process.stderr):
    try:stream.close()
    except Exception:pass
   if process.poll() is None:
    try:process.wait(timeout=5)
    except subprocess.TimeoutExpired:process.kill();process.wait()
 def test_oversized_or_invalid_control_message_terminates_without_opening_ports(self):
  process=subprocess.Popen([str(self.binary),'--pcm-fd','3'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,pass_fds=())
  try:
   process.stdin.write(struct.pack('>I',1_048_577));process.stdin.flush()
   self.assertNotEqual(process.wait(timeout=5),0)
  finally:
   for stream in (process.stdin,process.stdout,process.stderr):
    try:stream.close()
    except Exception:pass
   if process.poll() is None:process.kill();process.wait()
  source=(ROOT/'native/TranscribeHost.swift').read_text()
  self.assertNotIn('NWListener',source);self.assertNotIn('URLSession',source);self.assertNotIn('socket(',source)
  self.assertIn('maxControlBytes = 1_048_576',source);self.assertIn('--pcm-fd',source)

if __name__=='__main__':unittest.main()
