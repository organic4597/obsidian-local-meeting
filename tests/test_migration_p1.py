import json
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'worker'))
from pcm import read_pcm, slice_recording
from quality import RevisionStore
from recording import ContinuousWav
from store import Store
from streaming_phrase import GrowingPhrase
from warm_asr import WarmBackend, connect


class MigrationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def store(self):
        db = Store(self.root)
        self.addCleanup(db.close)
        return db

    def test_wav_tail_after_committed_prefix_is_indexed_once_without_copying(self):
        recording = ContinuousWav(self.root/'recording.wav')
        samples = np.arange(48003,dtype='<i2')
        recording.append(samples.tobytes())
        recording.close()
        db = self.store()
        db.add('@wav-0-16000',0,1000)
        db.complete_through(1000)
        db.recover()
        db.recover()
        pending = db.pending_rows()
        self.assertEqual(len(pending),3)
        self.assertEqual(pending[-1][3],48003/16)
        np.testing.assert_array_equal(slice_recording(self.root,pending,1,48003/16000),samples[16000:]/32768.)
        self.assertFalse(list(self.root.rglob('*.pcm')))
        plan = db.db.execute("EXPLAIN QUERY PLAN SELECT id FROM chunks WHERE state!='done' ORDER BY start,id")
        self.assertIn('open_chunks',str(plan.fetchall()))

    def test_short_wav_fails_closed_and_preserves_reference(self):
        out = ContinuousWav(self.root/'recording.wav')
        out.append(bytes(200))
        out.close()
        db = self.store()
        db.add('@wav-0-16000',0,1000)
        with self.assertRaises(ValueError):
            db.recover()
        with self.assertRaises(ValueError):
            read_pcm(self.root/'@wav-0-16000')
        self.assertEqual(db.status()['pending'],1)

    def test_recovery_exports_only_dirty_word_timings_and_preserves_old_entries(self):
        path = self.root/'native-alignment.json'
        path.write_text('{"segments":{"old":{"text":"수정한 문장"}}}')
        store = self.store()
        rev = RevisionStore(store)
        seg = dict(id='new',start=20,end=2000,text='발언',speakerLocked=True,speaker='이름')
        rev.put(seg,{'text':'발언','words':[]})
        self.assertNotIn('new',json.loads(path.read_text())['segments'])
        reopened = RevisionStore(self.store())
        reopened.export_alignment('m','cohere_asr_v2')
        self.assertEqual(reopened.all()[0]['speaker'],'이름')
        self.assertEqual(json.loads(path.read_text())['segments']['old']['text'],'수정한 문장')
        self.assertIn('new',json.loads(path.read_text())['segments'])
        with patch('quality.write_atomic') as write:
            reopened.export_alignment('m','cohere_asr_v2')
            write.assert_not_called()

    def test_lag_skips_only_previews_and_final_decodes_once(self):
        model = Mock()
        model.transcribe.return_value=SimpleNamespace(text='완료',words=[])
        phrase = GrowingPhrase(model,10)
        self.assertEqual(phrase.target(15,False),15)
        phrase.feed(np.zeros(80000),15)
        self.assertIsNone(phrase.target(16,False))
        self.assertIsNone(phrase.target(30,False))
        self.assertEqual(phrase.target(16,True),16)
        phrase.append(np.ones(16000),16)
        phrase.finish()
        self.assertEqual(model.transcribe.call_count,2)
        last = model.transcribe.call_args
        self.assertTrue(last.kwargs['word_timestamps'])
        self.assertEqual(len(last.args[0][0]),96000)
        self.assertEqual(last.args[0][0][-1],1)

    def test_cache_disconnect_replays_same_request_once(self):
        client, peer = socket.socketpair()
        backend = WarmBackend.__new__(WarmBackend)
        backend.sock=client
        backend.stream=client.makefile('rb')
        backend.model='model'
        backend.mode='clean'
        backend.local=None
        peer.close()
        audio = (np.ones(16000,dtype=np.float32),16000)
        with patch('asr_backend.CohereTranscribe2Backend') as model:
            backend.transcribe(audio,language='ko')
            model.return_value.transcribe.assert_called_once_with(audio,language='ko')
            backend.transcribe(audio,language='ko')
            model.assert_called_once()
        backend.close()

    def test_cache_must_have_private_directory(self):
        self.root.chmod(0o755)
        with self.assertRaises(PermissionError):
            connect(str(self.root/'sock'),'model','clean')
