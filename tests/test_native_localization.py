import plistlib
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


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

    def test_build_script_builds_english_calendar_and_copies_lproj(self):
        script = (ROOT / 'scripts/build_native.sh').read_text()
        self.assertIn('calendar-bridge-en', script)
        self.assertIn('Info-en.plist', script)
        self.assertIn('en.lproj', script)
        self.assertIn('ko.lproj', script)


if __name__ == '__main__':
    unittest.main()