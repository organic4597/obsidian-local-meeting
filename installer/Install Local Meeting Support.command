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

# Korean by default. The shell only has Korean/English bootstrap strings;
# arbitrary locale codes pass through to the Python installer, and the shell
# uses English for them. Locale files decide whether a code is available.
locale_code() {
  printf '%s' "$1" | /usr/bin/tr '[:upper:]' '[:lower:]' | /usr/bin/sed -E 's/[.@].*$//; s/_/-/g; s/[^a-z0-9-]//g'
}
locale_available() {
  case "$1" in
    ko|en) return 0 ;;
  esac
  local dir file name
  for dir in "$bundle/locales" "$bundle/support/locales" "$bundle/installer/locales"; do
    [ -d "$dir" ] || continue
    for file in "$dir"/*.json; do
      [ -f "$file" ] || continue
      name="${file##*/}"
      name="$(printf '%s' "${name%.json}" | /usr/bin/tr '[:upper:]' '[:lower:]')"
      if [ "$name" = "$1" ]; then return 0; fi
    done
  done
  return 1
}
resolve_locale() {
  local candidate="$1" base
  [ -n "$candidate" ] || return 1
  if locale_available "$candidate"; then printf '%s' "$candidate"; return 0; fi
  case "$candidate" in
    *-*)
      base="${candidate%%-*}"
      if locale_available "$base"; then printf '%s' "$base"; return 0; fi
      ;;
  esac
  return 1
}

ui_lang=ko
if [ -n "${LOCAL_MEETING_LANG:-}" ]; then
  candidate="$(locale_code "$LOCAL_MEETING_LANG")"
  if resolved="$(resolve_locale "$candidate")"; then ui_lang="$resolved"; fi
else
  for value in "${LC_ALL:-}" "${LANG:-}"; do
    [ -n "$value" ] || continue
    candidate="$(locale_code "$value")"
    if resolved="$(resolve_locale "$candidate")"; then ui_lang="$resolved"; break; fi
  done
fi
export LOCAL_MEETING_LANG="$ui_lang"
export LOCAL_MEETING_LOCALE_DIR="$bundle/locales:$bundle/support/locales:$bundle/installer/locales"

text() {
  case "$ui_lang" in
    ko*) printf '%s' "$2" ;;
    *) printf '%s' "$1" ;;
  esac
}
line() {
  text "$1" "$2"
  printf '\n'
}

pause_on_exit() {
  if [ "$dry_run" -eq 0 ] && [ "$non_interactive" -eq 0 ] && [ -t 0 ]; then
    printf '\n'
    read -r -p "$(text 'Press Enter to close this window... ' '엔터(Enter)를 누르면 이 창을 닫습니다... ')" _ || true
  fi
}
trap pause_on_exit EXIT

case "$target_root" in /*) ;; *) line 'The install path must be absolute.' '설치 경로는 절대 경로여야 합니다.' >&2; exit 1;; esac
cd "$bundle"
if ! /usr/bin/shasum -a 256 -c BUNDLE-SHA256SUMS.txt >/dev/null 2>&1; then
  line 'Installer integrity check failed. Please download the archive again from GitHub Releases.' '설치 파일 무결성 검증에 실패했습니다. GitHub Releases에서 압축 파일을 다시 내려받아 주세요.' >&2
  exit 1
fi
if [ "$dry_run" -eq 1 ]; then
  case "$ui_lang" in
    ko*) printf '지원 파일과 설치기를 확인했습니다. 설치 위치: %s\n' "$target_root" ;;
    *) printf 'Verified support files and installer. Destination: %s\n' "$target_root" ;;
  esac
  exit 0
fi
if [ -f "$bundle/UPDATE-ONLY" ]; then
  # Never invoke system Python or fetch an interpreter for an update.
  target_root="$(cd "$target_root" 2>/dev/null && pwd -P || printf '%s' "$target_root")"
  engine="$(/usr/bin/plutil -extract python raw -o - "$target_root/local-runtime.json" 2>/dev/null || true)"
  case "$engine" in
    "$target_root"/environments/*/asr/bin/python)
      if [[ "$engine" != *"/../"* ]] && [ -x "$engine" ] &&
        "$engine" -I "$bundle/installer/setup_runtime.py" --update-only "$@"; then
        line 'Reopen Local Meeting settings and reconnect.' 'Local Meeting 설정에서 자동으로 다시 연결을 누르세요.'
        exit 0
      fi ;;
  esac
  line 'Use the full local-meeting-support ZIP from the same release.' '기존 환경을 재사용할 수 없습니다. 같은 릴리스의 local-meeting-support 전체 설치 ZIP을 실행하세요.' >&2
  exit 1
fi
if [ "$non_interactive" -eq 0 ]; then
  printf '\n============================================================\n'
  line ' Obsidian Local Meeting — Local speech engine installer' ' Obsidian Local Meeting — 로컬 음성 엔진 설치기'
  printf '============================================================\n'
  line '• Supported: Apple Silicon Mac (M1–M4) · macOS 15 or later' '• 지원 환경: Apple Silicon Mac (M1~M4) · macOS 15 이상'
  line '• Required space: about 4.5GB (Cohere Transcribe 2 8-bit MLX + speaker model)' '• 필요 공간: 약 4.5GB (Cohere Transcribe 2 8-bit MLX + 화자 모델 포함)'
  line '• Safe: system Python, PATH, existing notes, and recordings are not touched.' '• 안전 보장: 시스템 Python·PATH·기존 회의록·녹음 파일은 건드리지 않습니다.'
  line '• If interrupted, run again to resume.' '• 중단해도 다시 실행하면 이어서 설치합니다.'
  printf '%s\n' '------------------------------------------------------------'
fi
if [ "$#" -eq 0 ] && [ -t 0 ]; then
  line '1. Full installation with speaker detection (Hugging Face access required)' '1. 전체 설치 · 화자 구분 포함 (Hugging Face 인증 필요)'
  line '2. Transcription only (no token needed)' '2. 전사만 설치 (인증 토큰 불필요)'
  read -r -p "$(text 'Choose 1 or 2 [1]: ' '설치 방식 선택 1 또는 2 [기본 1] ')" choice
  case "$choice" in
    1|"") ;;
    2) set -- --asr-only
       line 'Turn off speaker detection in Local Meeting settings.' '설치 후 Local Meeting 설정에서 화자 구분 사용을 꺼주세요.' ;;
    *) line 'Cancelled. Run again to choose an option.' '취소했습니다. 설치기를 다시 실행해 주세요.'; exit 1 ;;
  esac
fi
if [ "$(/usr/bin/uname -s)" != "Darwin" ] || [ "$(/usr/bin/uname -m)" != "arm64" ]; then
  line 'This installer runs only on Apple Silicon Macs.' 'Apple Silicon Mac에서만 실행할 수 있습니다.' >&2; exit 1
fi
if [ "$(/usr/bin/sw_vers -productVersion | /usr/bin/cut -d. -f1)" -lt 15 ]; then
  line 'macOS 15 or later is required.' 'macOS 15 이상이 필요합니다.' >&2; exit 1
fi
export UV_PYTHON_INSTALL_DIR="$target_root/python"
export UV_CACHE_DIR="$target_root/cache/uv"
export UV_PYTHON_PREFERENCE=only-managed
export HF_HUB_DISABLE_TELEMETRY=1
uv="$bundle/installer/uv"
printf '\n'
line '[1/4] Preparing dedicated Python — system Python and PATH are not changed.' '[1/4] 전용 Python 준비 — 시스템 Python과 PATH는 변경하지 않습니다.'
"$uv" python install 3.11.14 --no-bin
python_path="$("$uv" python find 3.11.14)"
"$python_path" "$bundle/installer/setup_runtime.py" "$@"
