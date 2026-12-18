import os
import hashlib
import importlib.util,json,subprocess,sys,tempfile,unittest,zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('distribution',ROOT/'scripts/package_distribution.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
@unittest.skipUnless(sys.platform=='darwin','native support is built only on macOS')
class DistributionTests(unittest.TestCase):
 def test_store_and_support_are_separate_and_installer_checks_before_writing(self):
  with tempfile.TemporaryDirectory(prefix='lm-dist-') as tmp:
   result=module.package(tmp);root=Path(tmp);self.assertEqual(set(result['communityAssets']),{'main.js','manifest.json','styles.css'})
   command=root/'companion/Install Local Meeting Support.command'
   before=(ROOT/'manifest.json').read_bytes()
   probe=subprocess.run(['bash',str(command),'--dry-run'],capture_output=True,text=True,env=dict(os.environ,LOCAL_MEETING_LANG="en"))
   self.assertEqual(probe.returncode,0,probe.stderr);self.assertIn('Verified support files',probe.stdout)
   self.assertEqual((ROOT/'manifest.json').read_bytes(),before)
   (root/'companion/support/worker/main.py').write_text('corrupt')
   probe=subprocess.run(['bash',str(command),'--dry-run'],capture_output=True,text=True,env=dict(os.environ,LOCAL_MEETING_LANG="en"))
   self.assertNotEqual(probe.returncode,0)
   manifest=json.loads((root/result['bundleManifest']).read_text())
   update=root/result['updateArchive']
   self.assertEqual(manifest['updateAsset']['sha256'],hashlib.sha256(update.read_bytes()).hexdigest())
   self.assertLess(update.stat().st_size,manifest['asset']['size']//20)
   with zipfile.ZipFile(update) as patch:
    self.assertNotIn('installer/uv',patch.namelist())
    self.assertFalse(any(n.endswith('.whl') for n in patch.namelist()))
    self.assertIn('support/worker/warm_asr.py',patch.namelist())
   patch_command=root/'update/Update Local Meeting Support.command'
   subprocess.run(['bash',str(patch_command),'--dry-run'],check=True,capture_output=True)
   subprocess.run(['shasum','-a','256','-c','../SUPPORT-SHA256SUMS.txt'],cwd=root/'update/support',check=True,capture_output=True)
   failed=subprocess.run(['bash',str(patch_command),'--root',str(root/'missing'),'--non-interactive'],capture_output=True)
   self.assertNotEqual(failed.returncode,0)
   self.assertFalse((root/'missing').exists())
   archive=root/result['supportArchive']
   self.assertEqual(manifest['asset']['name'],archive.name)
   self.assertEqual(manifest['asset']['size'],archive.stat().st_size)
   self.assertEqual(manifest['asset']['sha256'],hashlib.sha256(archive.read_bytes()).hexdigest())
   self.assertIn(result['bundleManifest'],(root/'SHA256SUMS.txt').read_text())
   with zipfile.ZipFile(root/result['supportArchive']) as z:
    self.assertIsNone(z.testzip())
    names=set(z.namelist())
    for expected in [
     'support/native/calendar-bridge-en',
     'support/native/Local Meeting Audio.app/Contents/Resources/en.lproj/InfoPlist.strings',
     'support/native/Local Meeting Audio.app/Contents/Resources/ko.lproj/InfoPlist.strings',
     'installer/i18n.py',
     'installer/locales/en.json',
     'support/locales/en.json',
     'support/locales/ko.json',
     'locales/en.json',
     'locales/ko.json',
    ]:self.assertIn(expected,names)
import hashlib

class BundleManifestTests(unittest.TestCase):
 def test_manifest_pins_release_asset_and_models(self):
  with tempfile.TemporaryDirectory(prefix='lm-bundle-manifest-') as tmp:
   root=Path(tmp); archive=root/'local-meeting-support-0.22.0-macos-arm64.zip'; archive.write_bytes(b'bundle')
   recipe={'bundleVersion':'1.0.0','id':'macos-arm64-py311-transcribe2-community1-r1','models':{
    'asr':{'repo':'mlx-community/cohere-transcribe-2.0-8bit','revision':'a'*40},
    'community':{'repo':'pyannote/speaker-diarization-community-1','revision':'b'*40},
   }}
   manifest=module.bundle_manifest('0.22.0',archive,recipe)
   self.assertEqual(manifest['schemaVersion'],1)
   self.assertEqual(manifest['id'],'asr-diarization')
   self.assertEqual(manifest['version'],'1.0.0')
   self.assertEqual(manifest['pluginVersion'],'0.22.0')
   self.assertEqual(manifest['recipeId'],'macos-arm64-py311-transcribe2-community1-r1')
   self.assertEqual(manifest['asset'],{
    'name':archive.name,
    'size':archive.stat().st_size,
    'sha256':hashlib.sha256(b'bundle').hexdigest(),
    'url':'https://github.com/organic4597/obsidian-local-meeting/releases/download/0.22.0/'+archive.name,
   })
   self.assertEqual(manifest['installLocation'],'~/Library/Application Support/obsidian-local-meeting/runtime')
   self.assertEqual(manifest['models']['asr'],{'repo':'mlx-community/cohere-transcribe-2.0-8bit','revision':'a'*40})
   self.assertEqual(manifest['models']['diarization'],{'repo':'pyannote/speaker-diarization-community-1','revision':'b'*40})