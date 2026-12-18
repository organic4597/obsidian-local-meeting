#!/usr/bin/env python3
"""Separate, user-invoked macOS runtime setup. Never invoked by the plugin.

Use --root /absolute/test/path to test without touching the user's active runtime.
No mic, speaker, calendar, vault, OAuth, or AI API access is performed here.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
BUNDLE = HERE.parent
DEFAULT_ROOT = Path.home() / 'Library/Application Support/obsidian-local-meeting/runtime'


def _load_i18n():
    # Load the sibling module by path so this works both as a script and when
    # tests import this file through importlib.
    spec = importlib.util.spec_from_file_location('local_meeting_installer_i18n', HERE / 'i18n.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


_i18n = _load_i18n()
# The .command passes the bundle locale directories explicitly so arbitrary
# locale codes resolve the same way in the shell and Python installers.
_locale_dirs = [Path(value) for value in os.environ.get('LOCAL_MEETING_LOCALE_DIR', '').split(os.pathsep) if value]
if _locale_dirs:
    _i18n.configure(_locale_dirs)
detect_language = _i18n.detect_language
get_language = _i18n.get_language
set_language = _i18n.set_language
configure = _i18n.configure
available_languages = _i18n.available_languages
locale_label = _i18n.locale_label
t = _i18n.t
set_language(detect_language())

def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix='.' + path.name, dir=path.parent)
    try:
        with os.fdopen(fd, 'w') as dest:
            json.dump(value, dest, ensure_ascii=False, indent=2)
            dest.write('\n')
            dest.flush()
            os.fsync(dest.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)

def digest(path):
    result = hashlib.sha256()
    with Path(path).open('rb') as source:
        while block := source.read(1024 * 1024):
            result.update(block)
    return result.hexdigest()

def validate_compatibility(recipe, plugin_version, *, os_name='macos-arm64', contract_version=1, table_path=None):
    """Check plugin, engine contract, model revisions and OS against the local table."""
    path = Path(table_path) if table_path else HERE / 'compatibility.json'
    table = json.loads(path.read_text())
    if not isinstance(table, dict) or table.get('schemaVersion') != 1 or os_name not in table.get('supportedOS', []):
        raise ValueError(t('지원하지 않는 운영체제 또는 호환성 표 형식입니다.'))
    entries = table.get('entries', [])
    entry = next((item for item in entries if isinstance(item, dict) and item.get('pluginVersion') == plugin_version), None)
    if entry is None:
        raise ValueError(t('현재 플러그인 버전과 호환되는 로컬 엔진 정보가 없습니다: {version}', version=plugin_version))
    if entry.get('engineContract') != contract_version:
        raise ValueError(t('엔진 계약 버전이 호환되지 않습니다.'))
    if entry.get('recipeId') != recipe.get('id'):
        raise ValueError(t('설치 엔진 구성이 플러그인 호환성 표와 다릅니다.'))
    models = recipe.get('models', {})
    for key, table_key in (('asr', 'asr'), ('community', 'diarization')):
        expected = entry.get(table_key) or {}
        actual = models.get(key) or {}
        if actual.get('repo') != expected.get('repo') or actual.get('revision') != expected.get('revision'):
            raise ValueError(t('모델 저장소 또는 리비전이 호환성 표와 다릅니다: {model}', model=key))
    return entry

def verify_tree(root, manifest):
    root = Path(root).resolve()
    for line in Path(manifest).read_text().splitlines():
        checksum, relative = line.split('  ', 1)
        candidate = root / relative
        if not candidate.resolve().is_relative_to(root) or not candidate.is_file() or digest(candidate) != checksum:
            raise ValueError(t('파일 검증 실패: {path}', path=relative))

def install_support(root, version):
    source = BUNDLE / 'support'
    manifest = BUNDLE / 'SUPPORT-SHA256SUMS.txt'
    verify_tree(source, manifest)
    target = root / 'support' / version
    if target.exists():
        verify_tree(target, manifest)  # Never overwrite a differing installation.
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='.support-', dir=target.parent))
    try:
        shutil.copytree(source, stage, dirs_exist_ok=True)
        verify_tree(stage, manifest)
        stage.rename(target)
    finally:
        if stage.exists():
            shutil.rmtree(stage)
    return target

def run(arguments, **kwargs):
    subprocess.run([str(arg) for arg in arguments], check=True, **kwargs)

def environment(root, role, recipe):
    lock = HERE / ('requirements-' + role + '.lock')
    # Different locks always get a separate environment, preserving active ones.
    target = root / 'environments' / (recipe['id'] + '-' + digest(lock)[:12]) / role
    python = target / 'bin/python'
    receipt = target / 'local-meeting-environment.json'
    expected = {'lock': digest(lock), 'python': recipe['python'], 'role': role}
    if not python.is_file():
        if target.exists():
            raise ValueError(t('불완전한 실행 환경 경로입니다. 기존 파일은 보존했습니다: {path}', path=str(target)))
        run([HERE / 'uv', 'venv', '--python', sys.executable, target])
    ready = receipt.exists() and json.loads(receipt.read_text()) == expected
    if not ready:
        # Resuming a failed download/install is safe: uv verifies pinned wheel hashes.
        run([HERE / 'uv', 'pip', 'sync', '--python', python, '--require-hashes', '--only-binary', ':all:', lock])
        if role == 'asr' and (HERE / 'wheels').is_dir():
            for wheel in sorted((HERE / 'wheels').glob('*.whl')):
                run([HERE / 'uv', 'pip', 'install', '--python', python, '--no-deps', '--no-index', wheel])
    run([HERE / 'uv', 'pip', 'check', '--python', python])
    asr_imports = 'import mlx.core, mlx_audio.stt, sounddevice, scipy, soynlp, soundfile' if recipe.get('asrBackend') == 'cohere_asr_v2' else 'import mlx.core, mlx_qwen3_asr, sounddevice, scipy, soynlp'
    modules = asr_imports if role == 'asr' else 'import torch, torchaudio, pyannote.audio; assert torch.backends.mps.is_available(), "MPS unavailable"'
    run([python, '-c', modules])
    atomic_json(receipt, expected)
    return python

COMMUNITY_MODEL_URL = 'https://huggingface.co/pyannote/speaker-diarization-community-1'
HF_TOKENS_URL = 'https://huggingface.co/settings/tokens'


def guide_community_access(interactive, open_url=None, input_fn=input):
    print('\n' + t('[화자 구분 모델(Community-1) 접근 권한이 필요합니다 — 최초 1회]'), flush=True)
    print(t('1. 아래 모델 페이지에 로그인한 뒤 "Agree and access repository"를 눌러 이용 조건에 동의하세요:'), flush=True)
    print('   ' + COMMUNITY_MODEL_URL, flush=True)
    print(t('2. 아래 토큰 페이지에서 Read 권한 토큰(hf_...)을 만들어 복사하세요:'), flush=True)
    print('   ' + HF_TOKENS_URL, flush=True)
    if not interactive:
        return
    if sys.platform == 'darwin':
        try:
            answer = input_fn('\n' + t('브라우저에서 위 두 페이지를 바로 열까요? (y/N): ')).strip().lower()
        except EOFError:
            answer = ''
        if answer in ('y', 'yes', 'ㅛ'):
            opener = open_url or (lambda url: subprocess.run(['/usr/bin/open', url], check=False))
            opener(COMMUNITY_MODEL_URL)
            opener(HF_TOKENS_URL)
    print('\n' + t('준비가 끝나면 아래에 Hugging Face 읽기 토큰(hf_...)을 붙여넣고 Enter를 누르세요.'), flush=True)
    print(t('(보안상 붙여넣을 때 화면에 글자가 보이지 않아도 정상 입력됩니다.)') + '\n', flush=True)


def download_models(recipe, interactive):
    from huggingface_hub import snapshot_download, login
    from huggingface_hub.errors import GatedRepoError, HfHubHTTPError
    result = {}
    # Check gated-model access before downloading the much larger public ASR model.
    for kind in [k for k in ('community', 'asr', 'aligner') if k in recipe['models']]:
        spec = recipe['models'][kind]
        print(t('모델 준비: {repo}', repo=spec['repo']), flush=True)
        def download():
            return snapshot_download(spec['repo'], revision=spec['revision'], allow_patterns=[
                '*.json', '*.yaml', '*.safetensors', '*.bin', '*.npz', '*.txt', '*.jinja', '*.model', 'README.md', 'LICENSE*', 'NOTICE*'
            ])
        try:
            result[kind] = download()
        except HfHubHTTPError as error:
            if kind != 'community' or not (isinstance(error, GatedRepoError) or getattr(error.response, 'status_code', 0) in (401, 403)):
                raise RuntimeError(t('모델 다운로드가 중단됐습니다. 연결을 확인하고 같은 설치 도구를 다시 실행하세요.')) from None
            guide_community_access(interactive)
            if not interactive:
                raise RuntimeError(t('{url} 에서 직접 이용 조건에 동의한 뒤 Hugging Face 읽기 토큰으로 로그인하세요.', url=COMMUNITY_MODEL_URL)) from None
            login(add_to_git_credential=False)
            try:
                result[kind] = download()
            except HfHubHTTPError:
                raise RuntimeError(t('Community-1 접근을 확인하지 못했습니다. 모델 페이지의 동의와 토큰 권한(Read)을 확인하고 다시 실행하세요.')) from None
    return result

def model_health(runtime):
    """Serial offline model loads; a generated silent tensor is never played aloud."""
    offline = dict(os.environ, HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', PYANNOTE_METRICS_ENABLED='0', DO_NOT_TRACK='1', OTEL_SDK_DISABLED='true')
    run([runtime['python'], HERE / 'verify_models.py', 'asr', runtime['model']], env=offline)
    if runtime.get('alignerModel'):
        run([runtime['python'], HERE / 'verify_models.py', 'aligner', runtime['alignerModel']], env=offline)
    if runtime.get('communityPython') and runtime.get('communityModel'):
        run([runtime['communityPython'], HERE / 'verify_models.py', 'community', runtime['communityModel']], env=offline)

def bundle_receipt(version, recipe, runtime):
    return {'schemaVersion': 1, 'version': version, 'bundleVersion': recipe.get('bundleVersion', ''), 'recipe': recipe, 'runtime': runtime}

def finish(root, runtime, receipt):
    # Only a healthy full installation becomes discoverable by Obsidian.
    model_health(runtime)
    atomic_json(root / 'installation.json', receipt)
    atomic_json(root / 'local-runtime.json', {'schemaVersion': 1, **runtime})

def update_existing(root, version, recipe):
    """No dependency sync, authentication or downloads in the small updater."""
    installed = json.loads((root / 'installation.json').read_text())
    runtime = json.loads((root / 'local-runtime.json').read_text())
    previous = installed['recipe']
    if runtime.pop('schemaVersion',None) != 1 or installed['runtime'] != runtime:
        raise ValueError('The active engine differs from the installation receipt')
    for key in ('id','python','asrBackend','mlxAudio'):
        if previous.get(key) != recipe.get(key):
            raise ValueError('Engine requirements changed: ' + key)
    active = dict(recipe)
    if not runtime.get('communityPython'):
        active['models'] = {'asr': recipe['models']['asr']}
    if previous['models'] != active['models']:
        raise ValueError('Model requirements changed')
    for role, key in [('asr','python'), ('community','communityPython')]:
        if role == 'community' and not runtime.get(key):
            continue
        lock = digest(HERE / ('requirements-' + role + '.lock'))
        folder = root / 'environments' / (recipe['id'] + '-' + lock[:12]) / role
        receipt = json.loads((folder / 'local-meeting-environment.json').read_text())
        if receipt != {'lock':lock,'python':recipe['python'],'role':role} or Path(runtime[key]) != folder/'bin/python':
            raise ValueError('Environment changed: ' + role)
    if tuple(map(int,installed['version'].split('.'))) > tuple(map(int,version.split('.'))):
        raise ValueError('A newer engine is installed')
    validate_compatibility(recipe, version)
    model_health(runtime)
    install_support(root, version)
    atomic_json(root / 'installation.json', bundle_receipt(version,active,runtime))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=DEFAULT_ROOT)
    parser.add_argument('--phase', choices=['all', 'environments'], default='all')
    parser.add_argument('--non-interactive', action='store_true')
    parser.add_argument('--update-only', action='store_true')
    parser.add_argument('--verify-only', action='store_true')
    parser.add_argument('--asr-only', action='store_true', help=t('화자 구분(Community-1) 없이 Cohere Transcribe 2 음성 인식만 설치합니다.'))
    args = parser.parse_args()
    if not args.root.is_absolute():
        parser.error('--root must be absolute')
    root = args.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    os.environ.update(HF_HUB_DISABLE_TELEMETRY='1', PYANNOTE_METRICS_ENABLED='0', DO_NOT_TRACK='1', OTEL_SDK_DISABLED='true', UV_CACHE_DIR=str(root / 'cache/uv'))
    recipe = json.loads((HERE / 'recipe.json').read_text())
    version = json.loads((BUNDLE / 'support/support-version.json').read_text())['version']
    validate_compatibility(recipe, version)
    with (root / '.setup.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError(t('다른 설치 작업이 진행 중입니다. 완료된 뒤 다시 실행하세요.')) from None
        if args.update_only:
            update_existing(root, version, recipe)
            print(t('로컬 음성 엔진 설치가 완료되었습니다!'), flush=True)
            return
        if args.verify_only:
            runtime = json.loads((root / 'local-runtime.json').read_text())
            install_support(root, version)
            model_health(runtime)
            print(t('기존 설치 검증 완료. 설정을 변경하지 않았습니다.'), flush=True)
            return
        print(t('[2/4] 지원 파일 및 실행 환경 준비'), flush=True)
        support = install_support(root, version)
        python = environment(root, 'asr', recipe)
        community_python = '' if args.asr_only else str(environment(root, 'community', recipe))
        if args.phase == 'environments':
            print(t('실행 환경 준비 완료. 모델은 미설치 상태이며 활성 연결 정보는 변경하지 않았습니다.'), flush=True)
            return
        print(t('[3/4] 모델 다운로드 — 중단 후 재실행하면 캐시를 재사용합니다.'), flush=True)
        models_file = root / ('model-snapshots-' + recipe['id'] + '.json')
        active_recipe = recipe if not args.asr_only else {**recipe, 'models': {k: v for k, v in recipe['models'].items() if k != 'community'}}
        recipe_file = root / ('recipe-' + recipe['id'] + ('-asr-only' if args.asr_only else '') + '.json')
        atomic_json(recipe_file, active_recipe)
        # Hugging Face runs in the isolated ASR environment, which owns its dependencies.
        run([python, HERE / 'setup_runtime.py', '--download-models', recipe_file, models_file, '0' if args.non_interactive else '1'])
        models = json.loads(models_file.read_text())
        if active_recipe['models']['asr'].get('prequantized'):
            model_path = models['asr']
        else:
            output = root / 'models' / ('asr-' + active_recipe['models']['asr']['revision'][:12] + '-q8')
            expected = {'sourceRevision': active_recipe['models']['asr']['revision'], 'bits': 8, 'converter': digest(support / 'tools/prepare_model.py')}
            conversion = output / 'installer-conversion.json'
            if not conversion.exists():
                if output.exists():
                    saved = json.loads((output / 'conversion.json').read_text())
                    if saved.get('source_sha256') != digest(Path(models['asr']) / 'model.safetensors') or saved.get('bits') != 8:
                        raise RuntimeError(t('기존 변환 모델이 다릅니다. 덮어쓰지 않았습니다: {path}', path=str(output)))
                else:
                    run([python, support / 'tools/prepare_model.py', '--source', models['asr'], '--output', output, '--bits', '8'])
                atomic_json(conversion, expected)
            elif json.loads(conversion.read_text()) != expected:
                raise RuntimeError(t('기존 모델 변환 정보가 다릅니다. 덮어쓰지 않았습니다.'))
            model_path = str(output)
        runtime = {'python': str(python), 'model': str(model_path), 'communityPython': community_python, 'communityModel': models.get('community', ''), 'alignerModel': models.get('aligner', '')}
        print(t('[4/4] 네트워크 없이 모델 검사 및 연결 정보 저장'), flush=True)
        finish(root, runtime, bundle_receipt(version, active_recipe, runtime))
        print('\n============================================================', flush=True)
        print(' ' + t('로컬 음성 엔진 설치가 완료되었습니다!'), flush=True)
        print('============================================================', flush=True)
        print(t('다음 단계:'), flush=True)
        print(t('1. Obsidian 실행 → 설정(⌘,) → 커뮤니티 플러그인 → Local Meeting'), flush=True)
        print(t('2. [자동으로 다시 연결] 버튼 클릭'), flush=True)
        print(t('(회의록·녹음·기존 설정은 변경하지 않았습니다.)'), flush=True)

if __name__ == '__main__':
    try:
        if len(sys.argv) > 1 and sys.argv[1] == '--download-models':
            atomic_json(sys.argv[3], download_models(json.loads(Path(sys.argv[2]).read_text()), sys.argv[4] == '1'))
        else:
            main()
    except KeyboardInterrupt:
        print('\n' + t('설치를 중단했습니다. 같은 도구를 다시 실행하면 이어서 준비합니다.'), file=sys.stderr)
        sys.exit(130)
    except Exception as error:
        # No headers, login tokens, or subprocess output are serialized to a report.
        detail = t('위 단계가 완료되지 않았습니다. 오류를 확인하고 다시 실행하세요.') if isinstance(error, subprocess.CalledProcessError) else str(error)
        print(t('설치 실패: {message}', message=detail) + '\n' + t('기존 활성 연결 정보는 유지했습니다.'), file=sys.stderr)
        sys.exit(1)
