"""Offline load checks, separate processes to avoid keeping multiple models in memory."""
import importlib.util
import json
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('local_meeting_installer_i18n', HERE / 'i18n.py')
i18n = importlib.util.module_from_spec(spec)
spec.loader.exec_module(i18n)
locale_dirs = [Path(value) for value in os.environ.get('LOCAL_MEETING_LOCALE_DIR', '').split(os.pathsep) if value]
if locale_dirs:
    i18n.configure(locale_dirs)
i18n.set_language(i18n.detect_language())
t = i18n.t

kind, path = sys.argv[1:]
if kind == 'asr':
    import numpy as np
    model_type = 'qwen3_asr'
    try:
        model_type = json.loads((Path(path) / 'config.json').read_text()).get('model_type', 'qwen3_asr')
    except (OSError, ValueError):
        pass
    if model_type == 'cohere_asr_v2':
        from mlx_audio.stt import load
        model = load(path)
        model.generate(np.zeros(16000, dtype=np.float32), language='ko', sample_rate=16000, transcript_mode='clean', word_timestamps=True)
    else:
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
    assert torch.backends.mps.is_available(), t('Metal/MPS 가속을 사용할 수 없습니다.')
    pipeline = Pipeline.from_pretrained(path)
    pipeline.to(torch.device('mps'))
    with torch.inference_mode():
        result = pipeline({'waveform': torch.zeros(1, 16000 * 5), 'sample_rate': 16000})
    torch.mps.synchronize()
else:
    raise ValueError('Unknown model')
print(t('{kind}: offline check passed', kind=kind), flush=True)
