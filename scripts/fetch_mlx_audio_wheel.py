#!/usr/bin/env python3
"""Build-time only: fetch a pinned mlx-audio commit tarball, verify SHA-256, build a pure-Python wheel."""
import hashlib
import importlib.util
import json
import shutil
import ssl
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def fetch():
    spec = json.loads((ROOT / 'installer/recipe.json').read_text())['mlxAudio']
    commit = spec['commit']
    short = commit[:9]
    output = ROOT / 'runtime-tools'
    output.mkdir(exist_ok=True)
    wheels_dir = output / 'wheels'
    wheels_dir.mkdir(exist_ok=True)
    receipt = wheels_dir / f'mlx-audio-{short}.json'
    if receipt.exists():
        meta = json.loads(receipt.read_text())
        wheel = wheels_dir / meta['wheel']
        if meta.get('sha256') == spec['sha256'] and wheel.is_file() and hashlib.sha256(wheel.read_bytes()).hexdigest() == meta.get('wheelSha256'):
            return wheel

    archive = output / f'mlx-audio-{short}.tar.gz'
    if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest() != spec['sha256']:
        staging = archive.with_suffix('.download')
        try:
            with urllib.request.urlopen(spec['url'], context=ssl.create_default_context()) as response, staging.open('wb') as dest:
                while block := response.read(1024 * 1024):
                    dest.write(block)
            if hashlib.sha256(staging.read_bytes()).hexdigest() != spec['sha256']:
                raise ValueError('mlx-audio source archive checksum mismatch')
            staging.replace(archive)
        finally:
            staging.unlink(missing_ok=True)

    uv_spec = importlib.util.spec_from_file_location('fetch_uv', ROOT / 'scripts/fetch_uv.py')
    uv = importlib.util.module_from_spec(uv_spec)
    uv_spec.loader.exec_module(uv)
    uv_bin = uv.fetch()

    with tempfile.TemporaryDirectory(prefix='lm-mlx-audio-') as tmp:
        tmp_path = Path(tmp)
        with tarfile.open(archive) as tar:
            for member in tar.getmembers():
                dest = (tmp_path / member.name).resolve()
                if not dest.is_relative_to(tmp_path.resolve()):
                    raise ValueError(f'Unsafe tar entry: {member.name}')
            tar.extractall(tmp_path)
        src_dir = tmp_path / f'mlx-audio-{commit}'
        dist_dir = tmp_path / 'dist'
        subprocess.run([str(uv_bin), 'build', '--wheel', '--out-dir', str(dist_dir), str(src_dir)], check=True)
        built = sorted(dist_dir.glob('mlx_audio-*.whl'))
        if len(built) != 1:
            raise RuntimeError(f'Expected 1 mlx_audio wheel, got {built}')
        target = wheels_dir / built[0].name
        shutil.copy2(built[0], target)
        wheel_sha = hashlib.sha256(target.read_bytes()).hexdigest()
        receipt.write_text(json.dumps({'commit': commit, 'sha256': spec['sha256'], 'wheel': target.name, 'wheelSha256': wheel_sha}, indent=2) + '\n')
        return target


if __name__ == '__main__':
    print(fetch())
