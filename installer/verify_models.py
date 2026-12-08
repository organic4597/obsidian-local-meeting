"""Offline load checks, separate processes to avoid keeping three models in memory."""
import sys

kind, path = sys.argv[1:]
if kind == 'asr':
    import numpy as np
    from mlx_qwen3_asr import Session
    session = Session(model=path)
    assert all(callable(getattr(session, name, None)) for name in ('init_streaming', 'feed_audio', 'finish_streaming'))
    # Load and execute the encoder/decoder without opening an audio device.
    session.transcribe(np.zeros(16000, dtype=np.float32), language='Korean')
elif kind == 'aligner':
    from mlx_qwen3_asr.forced_aligner import ForcedAligner
    aligner = ForcedAligner(path)
elif kind == 'community':
    import torch
    from pyannote.audio import Pipeline
    assert torch.backends.mps.is_available(), 'Metal/MPS 가속을 사용할 수 없습니다.'
    pipeline = Pipeline.from_pretrained(path)
    pipeline.to(torch.device('mps'))
    with torch.inference_mode():
        result = pipeline({'waveform': torch.zeros(1, 16000 * 5), 'sample_rate': 16000})
    torch.mps.synchronize()
else:
    raise ValueError('Unknown model')
print(kind + ': offline check passed', flush=True)
