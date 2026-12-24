"""Short-lived Cohere process, owned by the Obsidian process supervisor.

Only numeric PCM and transcription options cross a private Unix socket. One
active session at a time. No paths, executable requests or pickle on the wire.
"""
import json
import os
from pathlib import Path
import select
import socket
import struct
import sys
import time

MAX_BYTES = 16000 * 4 * 32


def receive(stream, limit):
    header = stream.read(4)
    if not header:
        raise EOFError
    size, = struct.unpack('!I', header)
    if size > limit:
        raise ValueError('Oversized ASR message')
    data = stream.read(size)
    if len(data) != size:
        raise EOFError
    return data


def send(sock, data):
    sock.sendall(struct.pack('!I', len(data)) + data)


def respond(stream, sock, backend):
    import numpy as np
    from dataclasses import asdict
    opts = json.loads(receive(stream, 1024))
    pcm = np.frombuffer(receive(stream, MAX_BYTES), dtype='<f4')
    result = backend.transcribe((pcm, 16000), language=opts['language'],
                                max_new_tokens=min(1024, int(opts['tokens'])),
                                word_timestamps=bool(opts['timings']),
                                transcript_mode=opts['mode'])
    send(sock, json.dumps(asdict(result), ensure_ascii=False).encode())


def serve(address, model, idle=60):
    from asr_backend import CohereTranscribe2Backend
    with socket.socket(socket.AF_UNIX) as listener:
        listener.bind(address)
        listener.listen(1)
        backend = CohereTranscribe2Backend(model)
        while True:
            ready, _, _ = select.select([listener, sys.stdin], [], [], idle)
            if listener not in ready or sys.stdin in ready:
                return
            conn, _ = listener.accept()
            with conn:
                conn.settimeout(15)
                try:
                    conn.sendall(b'1')
                    with conn.makefile('rb') as stream:
                        while True:
                            ready, _, _ = select.select([conn, sys.stdin], [], [])
                            if sys.stdin in ready:
                                return
                            respond(stream, conn, backend)
                except (OSError, EOFError, ValueError, KeyError, struct.error):
                    pass
                finally:
                    import mlx.core as mx
                    mx.clear_cache()


class WarmBackend:
    model_type = 'cohere_asr_v2'
    supports_streaming = True
    supports_native_word_timestamps = True

    def __init__(self, address, model, mode):
        self.model, self.mode = model, mode
        self.local = None
        self.sock = socket.socket(socket.AF_UNIX)
        try:
            self.sock.settimeout(6)
            self.sock.connect(address)
            if self.sock.recv(1) != b'1':
                raise OSError('Engine unavailable')
            self.sock.settimeout(30)
            self.stream = self.sock.makefile('rb')
        except BaseException:
            self.sock.close()
            raise

    def close(self):
        self.stream.close()
        self.sock.close()

    def transcribe(self, audio, **options):
        import numpy as np
        from asr_backend import AsrResult, WordTiming, CohereTranscribe2Backend
        if self.local is None:
            try:
                pcm, rate = audio
                if rate != 16000 or len(pcm)*4 > MAX_BYTES:
                    raise ValueError('Unsupported input')
                opts = dict(language=options.get('language','ko'), mode=options.get('transcript_mode') or self.mode,
                            timings=options.get('word_timestamps',False), tokens=options.get('max_new_tokens',1024))
                send(self.sock, json.dumps(opts).encode())
                send(self.sock, np.asarray(pcm,dtype='<f4').tobytes())
                data = json.loads(receive(self.stream, MAX_BYTES))
                return AsrResult(data['text'], [WordTiming(**word) for word in data['words']])
            except (OSError, EOFError, ValueError, KeyError, TypeError, struct.error):
                self.close()
                # Replay this same PCM once in the original process before ack.
                self.local = CohereTranscribe2Backend(self.model, self.mode)
        return self.local.transcribe(audio, **options)


def connect(address, model, mode='clean', *, transcript_mode=None):
    if transcript_mode is not None:
        mode = transcript_mode
    folder = Path(address).parent.stat()
    if folder.st_uid != os.getuid() or folder.st_mode & 0o077:
        raise PermissionError('Expected private engine directory')
    deadline = time.monotonic() + .6
    while True:
        try:
            return WarmBackend(address, model, mode)
        except FileNotFoundError:
            if time.monotonic() >= deadline:
                raise
            time.sleep(.025)


if __name__ == '__main__':
    serve(sys.argv[1], sys.argv[2])
