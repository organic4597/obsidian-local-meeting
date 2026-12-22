import queue
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'worker'))
from capture import Capture


class CaptureInputStatusTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    @staticmethod
    def block():
        return b'\x00\x00' * 160

    def test_single_status_is_recorded_without_stopping_or_raising(self):
        cap = Capture(self.root, lambda _: None)
        cap.callback(self.block(), 160, None, 'input overflow')
        self.assertEqual(cap.diagnostics['inputErrors'], 1)
        self.assertEqual(cap.diagnostics['lastInputError'], 'input overflow')
        self.assertEqual(cap.diagnostics['inputErrorRanges'], [{'startMs': 0, 'endMs': 10, 'status': 'input overflow'}])
        self.assertFalse(cap.stop_event.is_set())
        self.assertIsNone(cap.error)
        self.assertEqual(cap.blocks.get_nowait(), self.block())
        cap.stop()  # A non-fatal input warning must not turn shutdown into an error.

    def test_repeated_status_in_short_window_stops_capture(self):
        cap = Capture(self.root, lambda _: None)
        with patch('capture.time.monotonic', side_effect=[100.0, 100.2, 100.4, 100.6, 100.8]):
            for _ in range(5):
                cap.callback(self.block(), 160, None, 'input overflow')
        self.assertTrue(cap.stop_event.is_set())
        self.assertIn('반복', cap.error)
        self.assertEqual(cap.diagnostics['inputErrors'], 5)
        self.assertEqual(len(cap.diagnostics['inputErrorRanges']), 5)
        with self.assertRaises(RuntimeError):
            cap.stop()

    def test_status_outside_window_does_not_accumulate_to_fatal_threshold(self):
        cap = Capture(self.root, lambda _: None)
        with patch('capture.time.monotonic', side_effect=[0.0, 20.0, 21.0, 22.0, 23.0]):
            for _ in range(5):
                cap.callback(self.block(), 160, None, 'input overflow')
        self.assertFalse(cap.stop_event.is_set())
        self.assertIsNone(cap.error)
        self.assertEqual(cap.diagnostics['inputErrors'], 5)

    def test_diagnostics_updates_do_not_lose_status_counts_across_threads(self):
        cap = Capture(self.root, lambda _: None)
        cap.input_error_limit = 10 ** 9
        count = 20000
        cap.blocks = queue.Queue(maxsize=count)
        block = self.block()

        def statuses():
            for _ in range(count):
                cap.callback(block, 160, None, 'input overflow')

        def measures():
            for _ in range(count):
                cap.measure(block)

        first = threading.Thread(target=statuses)
        second = threading.Thread(target=measures)
        first.start(); second.start(); first.join(); second.join()
        self.assertEqual(cap.diagnostics['inputErrors'], count)
        self.assertEqual(cap.diagnostics['samples'], count * 160)


if __name__ == '__main__':
    unittest.main()
