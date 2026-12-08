#!/usr/bin/env python3
"""Build-time only: fetch a pinned upstream uv release, verify, extract one binary."""
import hashlib, json, os, ssl, tarfile, urllib.request
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]

def fetch():
    spec = json.loads((ROOT / 'installer/recipe.json').read_text())['uv']
    output = ROOT / 'runtime-tools'
    output.mkdir(exist_ok=True)
    archive = output / 'uv-aarch64-apple-darwin.tar.gz'
    if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest() != spec['sha256']:
        staging = archive.with_suffix('.download')
        try:
            with urllib.request.urlopen(spec['url'], context=ssl.create_default_context()) as response, staging.open('wb') as dest:
                while block := response.read(1024 * 1024):
                    dest.write(block)
            if hashlib.sha256(staging.read_bytes()).hexdigest() != spec['sha256']:
                raise ValueError('uv archive checksum mismatch')
            staging.replace(archive)
        finally:
            staging.unlink(missing_ok=True)
    with tarfile.open(archive) as source:
        binary = source.extractfile('uv-aarch64-apple-darwin/uv')
        if binary is None:
            raise ValueError('uv binary missing')
        (output / 'uv').write_bytes(binary.read())
    os.chmod(output / 'uv', 0o755)
    return output / 'uv'

if __name__ == '__main__':
    print(fetch())
