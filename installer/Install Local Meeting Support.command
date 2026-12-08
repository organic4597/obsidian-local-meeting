#!/bin/bash
# User-run companion installer. The Obsidian plugin never invokes this script.
set -eu
bundle="$(cd -- "$(dirname -- "$0")" && pwd)"
target_root="$HOME/Library/Application Support/obsidian-local-meeting/runtime"
previous=""
dry_run=0
non_interactive=0
for argument in "$@"; do
  if [ "$previous" = "--root" ]; then target_root="$argument"; fi
  if [ "$argument" = "--dry-run" ]; then dry_run=1; fi
  if [ "$argument" = "--non-interactive" ]; then non_interactive=1; fi
  previous="$argument"
done

pause_on_exit() {
  if [ "$dry_run" -eq 0 ] && [ "$non_interactive" -eq 0 ] && [ -t 0 ]; then
    printf '\n'
    read -r -p "엔터(Enter)를 누르면 이 창을 닫습니다... " _ || true
  fi
}
trap pause_on_exit EXIT

case "$target_root" in /*) ;; *) printf '설치 경로는 절대 경로여야 합니다.\n' >&2; exit 1;; esac
cd "$bundle"
if ! /usr/bin/shasum -a 256 -c BUNDLE-SHA256SUMS.txt >/dev/null 2>&1; then
  printf '설치 파일 무결성 검증에 실패했습니다. GitHub Releases에서 압축 파일을 다시 내려받아 주세요.\n' >&2
  exit 1
fi
if [ "$dry_run" -eq 1 ]; then
  printf 'Verified support files and installer. Destination: %s\n' "$target_root"
  exit 0
fi
if [ "$non_interactive" -eq 0 ]; then
  printf '\n============================================================\n'
  printf ' Obsidian Local Meeting — 로컬 음성 엔진 설치기\n'
  printf '============================================================\n'
  printf '• 지원 환경: Apple Silicon Mac (M1~M4) · macOS 15 이상\n'
  printf '• 필요 공간: 약 4.5GB (Cohere Transcribe 2 8-bit MLX + 화자 모델 포함)\n'
  printf '• 안전 보장: 시스템 Python·PATH·기존 회의록·녹음 파일은 건드리지 않습니다.\n'
  printf '• 중단해도 다시 실행하면 이어서 설치합니다.\n'
  printf '------------------------------------------------------------\n'
fi
if [ "$(/usr/bin/uname -s)" != "Darwin" ] || [ "$(/usr/bin/uname -m)" != "arm64" ]; then
  printf 'Apple Silicon Mac에서만 실행할 수 있습니다.\n' >&2; exit 1
fi
if [ "$(/usr/bin/sw_vers -productVersion | /usr/bin/cut -d. -f1)" -lt 15 ]; then
  printf 'macOS 15 이상이 필요합니다.\n' >&2; exit 1
fi
export UV_PYTHON_INSTALL_DIR="$target_root/python"
export UV_CACHE_DIR="$target_root/cache/uv"
export UV_PYTHON_PREFERENCE=only-managed
export HF_HUB_DISABLE_TELEMETRY=1
uv="$bundle/installer/uv"
printf '\n[1/4] 전용 Python 준비 — 시스템 Python과 PATH는 변경하지 않습니다.\n'
"$uv" python install 3.11.14 --no-bin
python_path="$("$uv" python find 3.11.14)"
"$python_path" "$bundle/installer/setup_runtime.py" "$@"
