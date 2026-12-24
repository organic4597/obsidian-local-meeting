"""E1-E3 release verification tests for 0.23.0 installer, upgrade, recovery, and packaging."""
import errno
import fcntl
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]

inst_spec = importlib.util.spec_from_file_location('runtime_installer_e', ROOT / 'installer/setup_runtime.py')
installer = importlib.util.module_from_spec(inst_spec)
inst_spec.loader.exec_module(installer)

dist_spec = importlib.util.spec_from_file_location('distribution_e', ROOT / 'scripts/package_distribution.py')
distribution = importlib.util.module_from_spec(dist_spec)
dist_spec.loader.exec_module(distribution)


def _seed_env(root: Path, recipe: dict, role: str) -> Path:
    lock = installer.digest(ROOT / 'installer' / f'requirements-{role}.lock')
    folder = root / 'environments' / f"{recipe['id']}-{lock[:12]}" / role
    (folder / 'bin').mkdir(parents=True, exist_ok=True)
    py = folder / 'bin/python'
    py.write_text('#!/bin/sh\nexit 0\n')
    py.chmod(0o700)
    installer.atomic_json(
        folder / 'local-meeting-environment.json',
        {'lock': lock, 'python': recipe['python'], 'role': role},
    )
    return py


class ReleaseE1UpgradeTests(unittest.TestCase):
    def setUp(self):
        installer.configure([])
        installer.set_language('ko')

    def test_fresh_asr_only_and_full_receipts_and_auth_free_asr_only(self):
        recipe = json.loads((ROOT / 'installer/recipe.json').read_text())
        for asr_only, expected_mode in [(True, 'asr-only'), (False, 'full')]:
            with self.subTest(asr_only=asr_only), tempfile.TemporaryDirectory(prefix='lm-e1-') as tmp:
                tmp_path = Path(tmp)
                root = tmp_path / 'runtime'
                bundle = tmp_path / 'bundle'
                (bundle / 'support').mkdir(parents=True)
                (bundle / 'support/support-version.json').write_text(json.dumps({'version': '0.23.0'}))
                asr_model = str(tmp_path / 'models/cohere')
                com_model = str(tmp_path / 'models/community')

                def fake_env(r, role, rec):
                    return _seed_env(r, rec, role)

                def fake_run(cmd, **kw):
                    if len(cmd) >= 4 and cmd[2] == '--download-models':
                        rec_file = Path(cmd[3])
                        out_file = Path(cmd[4])
                        active = json.loads(rec_file.read_text())
                        if asr_only:
                            self.assertNotIn('community', active['models'])
                            self.assertNotIn('HF_TOKEN', os.environ)
                            out_file.write_text(json.dumps({'asr': asr_model}))
                        else:
                            self.assertIn('community', active['models'])
                            out_file.write_text(json.dumps({'asr': asr_model, 'community': com_model}))

                argv = ['setup_runtime.py', '--root', str(root), '--non-interactive']
                if asr_only:
                    argv.append('--asr-only')
                with patch.dict(os.environ, {}, clear=False), \
                     patch.object(sys, 'argv', argv), \
                     patch.object(installer, 'BUNDLE', bundle), \
                     patch.object(installer, 'environment', side_effect=fake_env), \
                     patch.object(installer, 'install_support', return_value=root / 'support/0.23.0'), \
                     patch.object(installer, 'model_health'), \
                     patch.object(installer, 'run', side_effect=fake_run):
                    os.environ.pop('HF_TOKEN', None)
                    installer.main()

                receipt = json.loads((root / 'installation.json').read_text())
                rt = json.loads((root / 'local-runtime.json').read_text())
                self.assertEqual(receipt['mode'], expected_mode)
                self.assertEqual(receipt['version'], '0.23.0')
                self.assertEqual(rt['schemaVersion'], 1)
                self.assertEqual(rt['model'], asr_model)
                if asr_only:
                    self.assertEqual(rt['communityPython'], '')
                    self.assertEqual(rt['communityModel'], '')
                else:
                    self.assertTrue(rt['communityPython'])
                    self.assertEqual(rt['communityModel'], com_model)

    def test_upgrade_0_22_legacy_aligner_and_missing_mode_succeeds(self):
        recipe = json.loads((ROOT / 'installer/recipe.json').read_text())
        for aligner_side in ('runtime_only', 'receipt_only', 'both'):
            with self.subTest(aligner_side=aligner_side), tempfile.TemporaryDirectory(prefix='lm-e1-up-') as tmp:
                root = Path(tmp) / 'runtime'
                asr_py = _seed_env(root, recipe, 'asr')
                com_py = _seed_env(root, recipe, 'community')
                base_rt = {
                    'python': str(asr_py),
                    'model': '/models/cohere',
                    'communityPython': str(com_py),
                    'communityModel': '/models/community',
                }
                file_rt = dict(base_rt)
                rec_rt = dict(base_rt)
                if aligner_side in ('runtime_only', 'both'):
                    file_rt['alignerModel'] = ''
                if aligner_side in ('receipt_only', 'both'):
                    rec_rt['alignerModel'] = ''
                prev_recipe = dict(recipe, bundleVersion='1.0.0')
                # Legacy 0.22.0 receipt had no 'mode' key.
                installer.atomic_json(root / 'local-runtime.json', {'schemaVersion': 1, **file_rt})
                installer.atomic_json(root / 'installation.json', {
                    'schemaVersion': 1,
                    'version': '0.22.0',
                    'bundleVersion': '1.0.0',
                    'recipe': prev_recipe,
                    'runtime': rec_rt,
                })
                with patch.object(installer, 'model_health'), \
                     patch.object(installer, 'install_support'), \
                     patch.object(installer, 'download_models') as dl:
                    installer.update_existing(root, '0.23.0', recipe)
                dl.assert_not_called()
                updated_rec = json.loads((root / 'installation.json').read_text())
                updated_rt = json.loads((root / 'local-runtime.json').read_text())
                self.assertEqual(updated_rec['version'], '0.23.0')
                self.assertEqual(updated_rec['mode'], 'full')
                self.assertNotIn('alignerModel', updated_rec['runtime'])
                self.assertNotIn('alignerModel', updated_rt)

    def test_downgrade_from_0_23_to_0_22_is_rejected_and_preserves_files(self):
        recipe = json.loads((ROOT / 'installer/recipe.json').read_text())
        with tempfile.TemporaryDirectory(prefix='lm-e1-down-') as tmp:
            root = Path(tmp) / 'runtime'
            asr_py = _seed_env(root, recipe, 'asr')
            rt = {'python': str(asr_py), 'model': '/m', 'communityPython': '', 'communityModel': ''}
            installer.atomic_json(root / 'local-runtime.json', {'schemaVersion': 1, **rt})
            installer.atomic_json(root / 'installation.json', installer.bundle_receipt('0.23.0', {**recipe, 'models': {'asr': recipe['models']['asr']}}, rt))
            before = (root / 'installation.json').read_bytes()
            with self.assertRaisesRegex(ValueError, 'newer engine'):
                installer.update_existing(root, '0.22.0', recipe)
            self.assertEqual((root / 'installation.json').read_bytes(), before)


class ReleaseE2FailureRecoveryTests(unittest.TestCase):
    def setUp(self):
        installer.configure([])
        installer.set_language('ko')

    def test_failed_download_and_disk_full_preserve_existing_connection(self):
        for exc in [RuntimeError('network interrupted'), OSError(errno.ENOSPC, 'No space left on device')]:
            with self.subTest(exc=type(exc).__name__), tempfile.TemporaryDirectory(prefix='lm-e2-') as tmp:
                tmp_path = Path(tmp)
                root = tmp_path / 'runtime'
                root.mkdir(parents=True)
                bundle = tmp_path / 'bundle'
                (bundle / 'support').mkdir(parents=True)
                (bundle / 'support/support-version.json').write_text(json.dumps({'version': '0.23.0'}))
                rt_path = root / 'local-runtime.json'
                rec_path = root / 'installation.json'
                rt_path.write_text('{"keep":"runtime"}\n')
                rec_path.write_text('{"keep":"receipt"}\n')
                with patch.object(sys, 'argv', ['setup_runtime.py', '--root', str(root), '--non-interactive', '--asr-only']), \
                     patch.object(installer, 'BUNDLE', bundle), \
                     patch.object(installer, 'install_support'), \
                     patch.object(installer, 'environment', side_effect=exc):
                    with self.assertRaises(type(exc)):
                        installer.main()
                self.assertEqual(rt_path.read_text(), '{"keep":"runtime"}\n')
                self.assertEqual(rec_path.read_text(), '{"keep":"receipt"}\n')

    def test_concurrent_install_lock_rejects_without_modifying_files(self):
        with tempfile.TemporaryDirectory(prefix='lm-e2-lock-') as tmp:
            tmp_path = Path(tmp)
            root = tmp_path / 'runtime'
            root.mkdir(parents=True)
            bundle = tmp_path / 'bundle'
            (bundle / 'support').mkdir(parents=True)
            (bundle / 'support/support-version.json').write_text(json.dumps({'version': '0.23.0'}))
            with (root / '.setup.lock').open('a') as held:
                fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
                try:
                    with patch.object(sys, 'argv', ['setup_runtime.py', '--root', str(root), '--non-interactive', '--asr-only']), \
                         patch.object(installer, 'BUNDLE', bundle):
                        with self.assertRaisesRegex(RuntimeError, '다른 설치 작업'):
                            installer.main()
                finally:
                    fcntl.flock(held, fcntl.LOCK_UN)

    def test_download_models_reuses_cache_and_401_does_not_leak_token(self):
        recipe = json.loads((ROOT / 'installer/recipe.json').read_text())
        secret = 'hf_superSecretToken123456'

        class FakeHfHTTPError(Exception):
            def __init__(self, code):
                self.response = types.SimpleNamespace(status_code=code)

        class FakeGatedError(FakeHfHTTPError):
            pass

        calls = []

        def fake_snapshot(repo, revision=None, allow_patterns=None):
            calls.append((repo, revision))
            return f'/cached/{repo}'

        fake_hub = types.ModuleType('huggingface_hub')
        fake_hub.snapshot_download = fake_snapshot
        fake_hub.login = lambda **kw: None
        fake_errs = types.ModuleType('huggingface_hub.errors')
        fake_errs.HfHubHTTPError = FakeHfHTTPError
        fake_errs.GatedRepoError = FakeGatedError

        with patch.dict(sys.modules, {'huggingface_hub': fake_hub, 'huggingface_hub.errors': fake_errs}):
            out = installer.download_models(recipe, interactive=False)
            self.assertEqual(out['asr'], f"/cached/{recipe['models']['asr']['repo']}")
            self.assertEqual(out['community'], f"/cached/{recipe['models']['community']['repo']}")

            def fail_401(repo, **kw):
                if 'community' in repo:
                    raise FakeHfHTTPError(401)
                return f'/cached/{repo}'

            fake_hub.snapshot_download = fail_401
            with patch.dict(os.environ, {'HF_TOKEN': secret}):
                with self.assertRaises(RuntimeError) as ctx:
                    installer.download_models(recipe, interactive=False)
                self.assertNotIn(secret, str(ctx.exception))
                self.assertIn('Hugging Face', str(ctx.exception))


@unittest.skipUnless(sys.platform == 'darwin', 'macOS packaging verification')
class ReleaseE3ArtifactsTests(unittest.TestCase):
    def test_release_artifacts_manifest_and_cross_checksums(self):
        manifest = json.loads((ROOT / 'manifest.json').read_text())
        self.assertEqual(manifest['minAppVersion'], '1.13.0')
        self.assertTrue(manifest['isDesktopOnly'])

        swift_src = (ROOT / 'native/LocalMeetingInstaller.swift').read_text()
        self.assertIn('hf_***', swift_src)
        self.assertNotIn('hf_super', swift_src)
        self.assertIn('env["HF_TOKEN"]', swift_src)
        self.assertIn('bundleVersion', swift_src)

        with tempfile.TemporaryDirectory(prefix='lm-e3-dist-') as tmp:
            out = Path(tmp)
            result = distribution.package(out)
            sums_lines = (out / 'SHA256SUMS.txt').read_text().strip().splitlines()
            sums = {line.split('  ', 1)[1]: line.split('  ', 1)[0] for line in sums_lines}
            expected_files = [
                'community/main.js',
                'community/manifest.json',
                'community/styles.css',
                result['supportArchive'],
                result['updateArchive'],
                result['bundleManifest'],
            ]
            self.assertEqual(set(sums.keys()), set(expected_files))
            for rel in expected_files:
                actual = hashlib.sha256((out / rel).read_bytes()).hexdigest()
                self.assertEqual(sums[rel], actual, rel)

            # Corrupting Local Meeting Installer.app plist must fail checksum before writes.
            unpacked = out / 'corrupt-check'
            with zipfile.ZipFile(out / result['supportArchive']) as z:
                z.extractall(unpacked)
            plist = unpacked / 'Local Meeting Installer.app/Contents/Info.plist'
            plist.write_text('tampered')
            target = out / 'never-created'
            proc = subprocess.run(
                ['/bin/bash', str(unpacked / 'Install Local Meeting Support.command'), '--root', str(target), '--non-interactive'],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertFalse(target.exists())

            # Update archive must also contain executable GUI installer.
            with zipfile.ZipFile(out / result['updateArchive']) as z:
                info = z.getinfo('Local Meeting Installer.app/Contents/MacOS/LocalMeetingInstaller')
                self.assertTrue((info.external_attr >> 16) & 0o111)

    def test_installer_gui_handles_translocation_keyboard_paste_and_storage_fallback(self):
        swift_src = (ROOT / 'native/LocalMeetingInstaller.swift').read_text()
        # A quarantined DMG/ZIP can run the app from an App Translocation path;
        # the app must still find the sibling installer script.
        self.assertIn('SecTranslocateCreateOriginalPathForURL', swift_src)
        self.assertIn('resolveBundleDirectory', swift_src)
        self.assertIn('func locateBundle()', swift_src)
        # The hand-built NSApplication has no default Edit menu, so Cmd+V
        # must be wired explicitly for the token field.
        self.assertIn('NSApp.mainMenu = main', swift_src)
        self.assertIn('#selector(NSText.paste(_:))', swift_src)
        self.assertIn('NSPasteboard.general.string', swift_src)
        # Storage probing must not hard-disable installation when the
        # important-usage capacity key is unavailable.
        self.assertIn('volumeAvailableCapacityForOpportunisticUsage', swift_src)
        self.assertIn('volumeAvailableCapacityKey', swift_src)
        self.assertIn('storageKnown', swift_src)

    def test_package_fails_when_installer_app_missing(self):
        app_path = ROOT / 'dist/installer/Local Meeting Installer.app'
        if not app_path.is_dir():
            self.skipTest('installer app not built')
        with tempfile.TemporaryDirectory(prefix='lm-e3-missing-') as tmp:
            backup = Path(tmp) / 'backup.app'
            out = Path(tmp) / 'out'
            shutil.move(str(app_path), str(backup))
            try:
                with self.assertRaisesRegex(RuntimeError, 'Local Meeting Installer.app'):
                    distribution.package(out)
            finally:
                shutil.move(str(backup), str(app_path))


if __name__ == '__main__':
    unittest.main()
