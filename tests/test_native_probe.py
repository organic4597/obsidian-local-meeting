import json,os,shutil,subprocess,sys,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'worker'))
from store import Store
from quality import RevisionStore
from stage_artifacts import model_digest

@unittest.skipUnless(shutil.which('swiftc'),'swiftc is required for the native probe experiment')
class NativeSessionProbeTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.temp=tempfile.TemporaryDirectory();cls.binary=Path(cls.temp.name)/'session-probe'
  subprocess.run(['swiftc','-target',f'{os.uname().machine}-apple-macosx15.0',str(ROOT/'native/NativeSessionProbe.swift'),'-o',str(cls.binary),'-lsqlite3'],check=True,capture_output=True)
  subprocess.run(['codesign','--force','--sign','-',str(cls.binary)],check=True,capture_output=True)
 @classmethod
 def tearDownClass(cls):cls.temp.cleanup()
 def probe(self,*args):
  return subprocess.run([str(self.binary),*args],capture_output=True,text=True,timeout=30)
 def test_model_manifest_digest_matches_python_and_rejects_mismatch(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);(root/'config.json').write_text('{}');(root/'weights.safetensors').write_bytes(b'weights-v1');(root/'ignored.txt').write_text('not hashed')
   expected=model_digest(root)
   result=self.probe('verify-model',str(root),'--expected',expected)
   self.assertEqual(result.returncode,0,result.stderr)
   self.assertEqual(json.loads(result.stdout)['sha256'],expected)
   self.assertEqual(json.loads(result.stdout)['files'],2)
   self.assertEqual(self.probe('verify-model',str(root),'--expected','0'*64).returncode,3)
 def test_sqlite_and_alignment_files_round_trip_bidirectionally_with_python(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)
   store=Store(root);revisions=RevisionStore(store)
   segment_a={'id':'a','start':0,'end':1000,'text':'첫 발언','speaker':'community_0','textState':'stable'}
   alignment_a={'text':'첫 발언','words':[{'from':0,'to':1,'start':0,'end':500},{'from':2,'to':4,'start':500,'end':900}]}
   revisions.put(segment_a,alignment_a);revisions.set('cursor',1.0)
   store.close()
   read=self.probe('read-store',str(root))
   self.assertEqual(read.returncode,0,read.stderr)
   data=json.loads(read.stdout)
   self.assertEqual([u['id'] for u in data['utterances']],['a'])
   self.assertEqual([w['id'] for w in data['nativeWords']],['a'])
   self.assertEqual(json.loads(data['nativeWords'][0]['value']),alignment_a)
   fixture=root/'fixture.json';segment_b={'id':'b','start':1000,'end':2000,'text':'두 번째 발언','speaker':'community_1','textState':'stable','revision':1}
   alignment_b={'text':'두 번째 발언','words':[{'from':0,'to':2,'start':1000,'end':1500},{'from':3,'to':6,'start':1500,'end':1900}]}
   fixture.write_text(json.dumps({'utterance':segment_b,'alignment':alignment_b,'cursor':2.0},ensure_ascii=False))
   written=self.probe('write-store',str(root),str(fixture))
   self.assertEqual(written.returncode,0,written.stderr)
   store=Store(root);revisions=RevisionStore(store)
   self.assertEqual([s['id'] for s in revisions.all()],['a','b'])
   self.assertEqual(revisions.get('cursor'),2.0)
   revisions.export_alignment('cohere-transcribe-2.0-8bit','cohere_asr_v2');revisions.export()
   exported=json.loads((root/'native-alignment.json').read_text())['segments']
   self.assertEqual(exported['a'],alignment_a);self.assertEqual(exported['b'],alignment_b)
   revisions.put({'id':'c','start':2000,'end':3000,'text':'세 번째 발언','speaker':'community_0','textState':'stable'},None)
   store.close()
   read_again=self.probe('read-store',str(root))
   self.assertEqual(read_again.returncode,0,read_again.stderr)
   data=json.loads(read_again.stdout)
   self.assertEqual([u['id'] for u in data['utterances']],['a','b','c'])
   self.assertEqual(data['nativeWords'],[])
 def test_signed_binary_is_arm64_and_verifies(self):
  verify=subprocess.run(['codesign','--verify','--strict',str(self.binary)],capture_output=True,text=True,timeout=15)
  self.assertEqual(verify.returncode,0,verify.stderr)
  arch=subprocess.run(['lipo','-archs',str(self.binary)],capture_output=True,text=True,timeout=15)
  self.assertIn('arm64',arch.stdout.split())

if __name__=='__main__':unittest.main()
