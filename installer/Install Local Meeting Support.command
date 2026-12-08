#!/bin/bash
# User-run companion installer. The Obsidian plugin never invokes this script.
set -eu
bundle="$(cd -- "$(dirname -- "$0")" && pwd)"
target_root="$HOME/Library/Application Support/obsidian-local-meeting/runtime"
previous=""
for argument in "$@"; do
  if [ "$previous" = "--root" ]; then target_root="$argument"; fi
  previous="$argument"
done
case "$target_root" in /*) ;; *) printf '설치 경로는 절대 경로여야 합니다.\n' >&2; exit 1;; esac
cd "$bundle"
/usr/bin/shasum -a 256 -c BUNDLE-SHA256SUMS.txt >/dev/null
for argument in "$@"; do
  if [ "$argument" = "--dry-run" ]; then
    printf 'Verified support files and installer. Destination: %s\n' "$target_root"
    exit 0
  fi
done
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
printf '\n[1/5] 전용 Python 준비 — 시스템 Python과 PATH는 변경하지 않습니다.\n'
"$uv" python install 3.11.14 --no-bin
python_path="$("$uv" python find 3.11.14)"
exec "$python_path" "$bundle/installer/setup_runtime.py" "$@"
