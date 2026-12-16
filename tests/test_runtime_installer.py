import ast
import contextlib
import importlib.util
import io
import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('runtime_installer', ROOT / 'installer/setup_runtime.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)

class RuntimeInstallerTests(unittest.TestCase):
    def setUp(self):
        installer.set_language('ko')

    def tearDown(self):
        installer.set_language('ko')
    def test_failed_health_preserves_active_config_and_installation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ['local-runtime.json', 'installation.json']:
                (root / name).write_text('{"existing":"keep exactly"}\n')
            with patch.object(installer, 'model_health', side_effect=RuntimeError('MPS unavailable')):
                with self.assertRaises(RuntimeError):
                    installer.finish(root, {'model': 'new'}, {'version': 'new'})
            for name in ['local-runtime.json', 'installation.json']:
                self.assertEqual((root / name).read_text(), '{"existing":"keep exactly"}\n')

    def test_only_successful_full_health_publishes_discoverable_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            runtime = {'python': '/verified/python', 'model': '/verified/model'}
            with patch.object(installer, 'model_health') as check:
                installer.finish(root, runtime, {'version': '0.16.0'})
            check.assert_called_once_with(runtime)
            self.assertEqual(json.loads((root / 'local-runtime.json').read_text()), {'schemaVersion': 1, **runtime})
            self.assertEqual(list(root.glob('.local-runtime.json*')), [])

    def bundle(self, root):
        bundle = root / 'bundle'
        support = bundle / 'support'
        support.mkdir(parents=True)
        (support / 'worker.py').write_text('verified')
        (bundle / 'SUPPORT-SHA256SUMS.txt').write_text(installer.digest(support / 'worker.py') + '  worker.py\n')
        return bundle

    def test_support_resume_and_collision_never_overwrite_user_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bundle = self.bundle(root)
            with patch.object(installer, 'BUNDLE', bundle):
                target = installer.install_support(root / 'runtime', '0.16.0')
                self.assertEqual(installer.install_support(root / 'runtime', '0.16.0'), target)
                (target / 'worker.py').write_text('user change')
                with self.assertRaises(ValueError):
                    installer.install_support(root / 'runtime', '0.16.0')
                self.assertEqual((target / 'worker.py').read_text(), 'user change')

    def test_invalid_checksum_rejected_before_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bundle = self.bundle(root)
            (bundle / 'support/worker.py').write_text('tampered')
            with patch.object(installer, 'BUNDLE', bundle):
                with self.assertRaises(ValueError):
                    installer.install_support(root / 'runtime', '0.16.0')
            self.assertFalse((root / 'runtime').exists())

    def test_checksum_manifest_cannot_escape_or_follow_external_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / 'data'
            data.mkdir()
            outside = root / 'token'
            outside.write_text('private')
            (data / 'linked').symlink_to(outside)
            for relative in ['../token', 'linked', str(outside)]:
                manifest = root / 'manifest'
                manifest.write_text(installer.digest(outside) + '  ' + relative + '\n')
                with self.assertRaises(ValueError):
                    installer.verify_tree(data, manifest)

    def test_environment_failure_does_not_create_ready_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lock = root / 'requirements-asr.lock'
            lock.write_text('example==1 --hash=sha256:abc\n')
            recipe = {'id': 'test', 'python': '3.11.14'}
            with patch.object(installer, 'HERE', root), patch.object(installer, 'run', side_effect=RuntimeError('download interrupted')):
                with self.assertRaises(RuntimeError):
                    installer.environment(root, 'asr', recipe)
            self.assertEqual(list(root.rglob('local-meeting-environment.json')), [])

    def test_completed_environment_rechecks_imports_without_reinstalling(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lock = root / 'requirements-asr.lock'
            lock.write_text('locked')
            recipe = {'id': 'test', 'python': '3.11.14'}
            target = root / 'environments' / ('test-' + installer.digest(lock)[:12]) / 'asr'
            (target / 'bin').mkdir(parents=True)
            (target / 'bin/python').touch()
            installer.atomic_json(target / 'local-meeting-environment.json', {'lock': installer.digest(lock), 'python': '3.11.14', 'role': 'asr'})
            with patch.object(installer, 'HERE', root), patch.object(installer, 'run') as run:
                self.assertEqual(installer.environment(root, 'asr', recipe), target / 'bin/python')
            calls = [list(map(str, call.args[0])) for call in run.call_args_list]
            self.assertEqual(len(calls), 2)  # Dependency check and import check, no sync.
            self.assertIn('check', calls[0])

    def test_community_access_guide_opens_urls_only_when_interactive_and_confirmed(self):
        opened = []
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            installer.guide_community_access(False, open_url=opened.append, input_fn=lambda _: 'y')
            self.assertEqual(opened, [])
            installer.guide_community_access(True, open_url=opened.append, input_fn=lambda _: 'n')
            self.assertEqual(opened, [])
            with patch.object(installer.sys, 'platform', 'darwin'):
                installer.guide_community_access(True, open_url=opened.append, input_fn=lambda _: 'y')
        self.assertEqual(opened, [installer.COMMUNITY_MODEL_URL, installer.HF_TOKENS_URL])
        self.assertIn('보이지 않아도 정상 입력', buf.getvalue())

    def test_language_detection_defaults_to_korean(self):
        with patch.dict(os.environ, {'LOCAL_MEETING_LANG': 'en'}):
            self.assertEqual(installer.detect_language(), 'en')
        with patch.dict(os.environ, {'LOCAL_MEETING_LANG': ''}):
            self.assertEqual(installer.detect_language(), 'ko')

    def test_english_translation_and_interpolation(self):
        installer.set_language('en')
        self.assertEqual(
            installer.t('다른 설치 작업이 진행 중입니다. 완료된 뒤 다시 실행하세요.'),
            'Another installation is already in progress. Wait for it to finish and try again.',
        )
        self.assertEqual(installer.t('모델 준비: {repo}', repo='org/model'), 'Preparing model: org/model')

    def test_english_community_guide_has_no_korean(self):
        installer.set_language('en')
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            installer.guide_community_access(False)
        self.assertIn('Speaker diarization model', buf.getvalue())
        self.assertNotRegex(buf.getvalue(), r'[가-힣]')

    def test_english_catalog_covers_every_installer_t_literal(self):
        catalog = json.loads((ROOT / 'installer/locales/en.json').read_text())
        missing = []
        for path in (ROOT / 'installer').glob('*.py'):
            tree = ast.parse(path.read_text(), filename=str(path))
            for node in ast.walk(tree):
                if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name) or node.func.id != 't' or not node.args:
                    continue
                first = node.args[0]
                if isinstance(first, ast.Constant) and isinstance(first.value, str) and first.value not in catalog:
                    missing.append((path.name, first.value))
        self.assertEqual(missing, [])
        self.assertTrue(all(isinstance(value, str) and value.strip() for value in catalog.values()))
        self.assertEqual([value for value in catalog.values() if re.search(r'[가-힣]', value)], [])

    def test_command_uses_environment_language(self):
        command = ROOT / 'installer/Install Local Meeting Support.command'
        base = {'PATH': os.environ.get('PATH', ''), 'HOME': os.environ.get('HOME', '')}

        def run(extra):
            env = {**base, **extra}
            return subprocess.run(['/bin/bash', str(command), '--root', 'relative'], capture_output=True, text=True, env=env)

        english = run({'LANG': 'en_US.UTF-8', 'LC_ALL': '', 'LOCAL_MEETING_LANG': ''})
        self.assertIn('The install path must be absolute.', english.stderr)
        korean = run({'LANG': 'ko_KR.UTF-8', 'LC_ALL': '', 'LOCAL_MEETING_LANG': ''})
        self.assertIn('절대 경로', korean.stderr)
        forced = run({'LANG': 'ko_KR.UTF-8', 'LC_ALL': '', 'LOCAL_MEETING_LANG': 'en'})
        self.assertIn('The install path must be absolute.', forced.stderr)
        source = command.read_text()
        self.assertIn('지원 파일과 설치기를 확인했습니다.', source)
        self.assertIn('Verified support files and installer.', source)

if __name__ == '__main__':
    unittest.main()
