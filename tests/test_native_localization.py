import json
import plistlib
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
AUDIO_HELPER = ROOT / 'dist/native/Local Meeting Audio.app/Contents/MacOS/LocalMeetingAudio'
CALENDAR_HELPER = ROOT / 'dist/native/calendar-bridge'


def write_locale(directory, locale, native=None, messages=None):
    payload = {'locale': locale, 'label': locale}
    if native is not None:
        payload['native'] = native
    if messages is not None:
        payload['messages'] = messages
    (Path(directory) / f'{locale}.json').write_text(json.dumps(payload, ensure_ascii=False))


def run_helper(helper, *args, stdin=None):
    return subprocess.run(
        [str(helper), *args],
        input=stdin,
        text=True,
        capture_output=True,
        timeout=15,
    )


def assert_korean_is_localized(test, path):
    text = path.read_text()
    # English catalog keys are the only allowed bare Korean literals.
    text = re.sub(r'let englishStrings:.*?\n\]\n', '', text, flags=re.S)
    for number, line in enumerate(text.splitlines(), 1):
        if re.search(r'[가-힣]', line):
            test.assertIn('tr("', line, f'{path.name}:{number}: {line.strip()}')


class NativeLocalizationTests(unittest.TestCase):
    def test_audio_permission_defaults_and_lproj(self):
        audio = plistlib.loads((ROOT / 'native/AudioInfo.plist').read_bytes())
        self.assertIn('선택한 회의 앱', audio['NSAudioCaptureUsageDescription'])
        self.assertIn('회의 발언', audio['NSMicrophoneUsageDescription'])
        en = (ROOT / 'native/en.lproj/InfoPlist.strings').read_text()
        ko = (ROOT / 'native/ko.lproj/InfoPlist.strings').read_text()
        self.assertIn('NSAudioCaptureUsageDescription', en)
        self.assertIn('NSMicrophoneUsageDescription', en)
        self.assertNotRegex(en, r'[가-힣]')
        self.assertIn('선택한 회의 앱', ko)
        self.assertIn('회의 발언', ko)

    def test_calendar_permission_plists(self):
        korean = plistlib.loads((ROOT / 'native/Info.plist').read_bytes())
        english = plistlib.loads((ROOT / 'native/Info-en.plist').read_bytes())
        self.assertIn('캘린더', korean['NSCalendarsFullAccessUsageDescription'])
        self.assertNotRegex(english['NSCalendarsFullAccessUsageDescription'], r'[가-힣]')
        self.assertEqual(korean['CFBundleIdentifier'], english['CFBundleIdentifier'])

    def test_swift_helpers_localize_user_facing_strings(self):
        audio = ROOT / 'native/SystemAudioBridge.swift'
        calendar = ROOT / 'native/CalendarBridge.swift'
        self.assertIn('--language', audio.read_text())
        self.assertIn('--language', calendar.read_text())
        self.assertIn('request["language"]', calendar.read_text())
        assert_korean_is_localized(self, audio)
        assert_korean_is_localized(self, calendar)

    def test_swift_helpers_accept_runtime_locale_sources(self):
        audio = (ROOT / 'native/SystemAudioBridge.swift').read_text()
        calendar = (ROOT / 'native/CalendarBridge.swift').read_text()
        self.assertIn('--locale-dir', audio)
        self.assertIn('--locale-dir', calendar)
        self.assertIn('request["localeDir"]', calendar)
        self.assertIn('"native"', audio)
        self.assertIn('"native"', calendar)
        self.assertIn('"messages"', audio)
        self.assertIn('"messages"', calendar)

    def test_locale_file_native_catalog_covers_swift_bundled_dictionaries(self):
        native = json.loads((ROOT / 'locales/en.json').read_text())['native']
        for name in ('SystemAudioBridge.swift', 'CalendarBridge.swift'):
            text = (ROOT / 'native' / name).read_text()
            block = re.search(r'let englishStrings: \[String: String\] = \[(.*?)\n\]', text, re.S).group(1)
            entries = dict(re.findall(r'^\s*"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)",?\s*$', block, re.M))
            self.assertTrue(entries)
            for source, english in entries.items():
                self.assertEqual(native.get(source), english, f'{name}: {source}')

    @unittest.skipUnless(AUDIO_HELPER.exists(), 'run scripts/build_native.sh first')
    def test_audio_locale_dir_loads_native_then_messages(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_locale(
                tmp,
                'xx',
                native={'오디오 대상 형식이 올바르지 않습니다': 'Native target error.'},
                messages={
                    '오디오 대상 형식이 올바르지 않습니다': 'Messages target error.',
                    '앱 감시 대상이 올바르지 않습니다': 'Messages watch error.',
                },
            )
            native = run_helper(AUDIO_HELPER, '--language', 'xx', '--locale-dir', tmp, '--pid', '0')
            self.assertEqual(native.returncode, 1)
            self.assertIn('Native target error.', native.stderr)
            self.assertNotIn('Messages target error.', native.stderr)

            messages = run_helper(AUDIO_HELPER, '--language', 'xx', '--locale-dir', tmp, '--pid', '1', '--watch-app-pid')
            self.assertEqual(messages.returncode, 1)
            self.assertIn('Messages watch error.', messages.stderr)

    @unittest.skipUnless(AUDIO_HELPER.exists(), 'run scripts/build_native.sh first')
    def test_audio_multiple_locale_dirs_use_first_file_found(self):
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            write_locale(second, 'xx', native={'오디오 대상 형식이 올바르지 않습니다': 'Second directory.'})
            args = (
                '--language', 'xx',
                '--locale-dir', first,
                '--locale-dir', second,
                '--pid', '0',
            )
            fallback = run_helper(AUDIO_HELPER, *args)
            self.assertEqual(fallback.returncode, 1)
            self.assertIn('Second directory.', fallback.stderr)

            write_locale(first, 'xx', messages={'오디오 대상 형식이 올바르지 않습니다': 'First directory.'})
            priority = run_helper(AUDIO_HELPER, *args)
            self.assertEqual(priority.returncode, 1)
            self.assertIn('First directory.', priority.stderr)
            self.assertNotIn('Second directory.', priority.stderr)

    @unittest.skipUnless(AUDIO_HELPER.exists(), 'run scripts/build_native.sh first')
    def test_audio_locale_dir_falls_back_to_bundled_english_then_korean_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_locale(tmp, 'xx')
            too_many = run_helper(
                AUDIO_HELPER,
                '--language', 'xx',
                '--locale-dir', tmp,
                '--pids', ','.join(str(pid) for pid in range(1, 67)),
            )
            self.assertEqual(too_many.returncode, 1)
            self.assertIn('You can select up to 64 audio targets.', too_many.stderr)

            korean = run_helper(AUDIO_HELPER, '--language', 'ko', '--locale-dir', tmp, '--pid', '0')
            self.assertEqual(korean.returncode, 1)
            self.assertIn('오디오 대상 형식이 올바르지 않습니다', korean.stderr)

            english = run_helper(AUDIO_HELPER, '--language', 'en', '--locale-dir', tmp, '--pid', '0')
            self.assertEqual(english.returncode, 1)
            self.assertIn('Invalid audio target format.', english.stderr)

    @unittest.skipUnless(CALENDAR_HELPER.exists(), 'run scripts/build_native.sh first')
    def test_calendar_locale_dir_loads_native_then_messages(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_locale(tmp, 'xx', native={'잘못된 요청': 'Native invalid request.'})
            native = run_helper(CALENDAR_HELPER, '--language', 'xx', '--locale-dir', tmp, stdin='[]\n')
            self.assertEqual(native.returncode, 1)
            self.assertEqual(json.loads(native.stdout)['error'], 'Native invalid request.')

            write_locale(tmp, 'yy', messages={'잘못된 요청': 'Messages invalid request.'})
            messages = run_helper(CALENDAR_HELPER, '--language', 'yy', '--locale-dir', tmp, stdin='[]\n')
            self.assertEqual(messages.returncode, 1)
            self.assertEqual(json.loads(messages.stdout)['error'], 'Messages invalid request.')

    @unittest.skipUnless(CALENDAR_HELPER.exists(), 'run scripts/build_native.sh first')
    def test_calendar_multiple_locale_dirs_use_first_file_found(self):
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            write_locale(second, 'xx', native={'잘못된 요청': 'Second directory.'})
            args = ('--language', 'xx', '--locale-dir', first, '--locale-dir', second)
            fallback = run_helper(CALENDAR_HELPER, *args, stdin='[]\n')
            self.assertEqual(fallback.returncode, 1)
            self.assertEqual(json.loads(fallback.stdout)['error'], 'Second directory.')

            write_locale(first, 'xx', messages={'잘못된 요청': 'First directory.'})
            priority = run_helper(CALENDAR_HELPER, *args, stdin='[]\n')
            self.assertEqual(priority.returncode, 1)
            self.assertEqual(json.loads(priority.stdout)['error'], 'First directory.')

    @unittest.skipUnless(CALENDAR_HELPER.exists(), 'run scripts/build_native.sh first')
    def test_calendar_locale_dir_falls_back_to_bundled_english_then_korean_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_locale(tmp, 'xx')
            english = run_helper(CALENDAR_HELPER, '--language', 'en', '--locale-dir', tmp, stdin='[]\n')
            self.assertEqual(english.returncode, 1)
            self.assertEqual(json.loads(english.stdout)['error'], 'Invalid request.')

            korean = run_helper(CALENDAR_HELPER, '--language', 'ko', '--locale-dir', tmp, stdin='[]\n')
            self.assertEqual(korean.returncode, 1)
            self.assertEqual(json.loads(korean.stdout)['error'], '잘못된 요청')

    def test_swift_audio_helper_resolves_host_apps_and_permissions(self):
        audio = (ROOT / 'native/SystemAudioBridge.swift').read_text()
        for snippet in [
            'proc_pidpath',
            'kAudioProcessPropertyBundleID',
            'systemAudioAllowed(',
            'TCCAccessPreflight',
            'TCCAccessRequest',
            'kTCCServiceAudioCapture',
            'CGRequestScreenCaptureAccess',
            'AVCaptureDevice.requestAccess',
            'regularHostApp(pid:',
            'onScreenWindowsOnly: false',
            '"--permissions"',
            '"--request-screen"',
        ]:
            self.assertIn(snippet, audio)
        script = (ROOT / 'scripts/build_native.sh').read_text()
        self.assertIn('-framework AVFoundation', script)

    @unittest.skipUnless(AUDIO_HELPER.exists(), 'run scripts/build_native.sh first')
    def test_audio_permissions_and_list_modes_return_structured_status(self):
        permissions = run_helper(AUDIO_HELPER, '--permissions', '--language', 'en')
        self.assertEqual(permissions.returncode, 0, permissions.stderr)
        status = json.loads(permissions.stdout)
        self.assertIsInstance(status.get('screenCaptureAllowed'), bool)
        self.assertIsInstance(status.get('microphoneAllowed'), bool)
        self.assertTrue(status.get('audioCaptureAllowed') is None or isinstance(status.get('audioCaptureAllowed'), bool))

        listed = run_helper(AUDIO_HELPER, '--list', '--structured', '--language', 'en')
        self.assertEqual(listed.returncode, 0, listed.stderr)
        payload = json.loads(listed.stdout)
        self.assertIsInstance(payload.get('apps'), list)
        self.assertIsInstance(payload.get('screenCaptureAllowed'), bool)
        self.assertIsInstance(payload.get('microphoneAllowed'), bool)
        self.assertTrue(payload.get('audioCaptureAllowed') is None or isinstance(payload.get('audioCaptureAllowed'), bool))

        legacy = run_helper(AUDIO_HELPER, '--list', '--language', 'en')
        self.assertEqual(legacy.returncode, 0, legacy.stderr)
        self.assertIsInstance(json.loads(legacy.stdout), list)

    def test_build_script_builds_english_calendar_and_copies_lproj(self):
        script = (ROOT / 'scripts/build_native.sh').read_text()
        self.assertIn('calendar-bridge-en', script)
        self.assertIn('Info-en.plist', script)
        self.assertIn('en.lproj', script)
        self.assertIn('ko.lproj', script)


if __name__ == '__main__':
    unittest.main()