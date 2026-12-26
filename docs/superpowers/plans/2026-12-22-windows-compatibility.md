# Windows 설치·실행 호환성 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows 10/11 x64에서 macOS와 같은 설치·업데이트 흐름으로 Local Meeting을 설치하고, 마이크 녹음과 로컬 전사를 실행할 수 있게 한다.

**Architecture:** TypeScript와 Python에 얇은 플랫폼 계층을 두고, 경로·설치·오디오·ASR·잠금·권한만 플랫폼 구현으로 분리한다. macOS는 기존 경로와 MLX/Community-1 동작을 유지하고, Windows는 `%LOCALAPPDATA%`·네이티브 Windows Python·WASAPI·Windows 호환 ASR 백엔드를 사용한다.

**Tech Stack:** TypeScript, Obsidian/Electron, Node `node:test` + `tsx`, Python 3.11 `unittest`, `uv`, PowerShell, Inno Setup, GitHub Actions `windows-latest`, `faster-whisper` 후보, `sounddevice`/WASAPI 루프백 후보.

**Spec:** `docs/superpowers/specs/2026-12-22-windows-compatibility-design.md`

**하드웨어 1차 자료:** `docs/superpowers/research/2026-12-22-windows-hardware.md`

## 단계와 작업 순서

- **P0 — 설치·인식:** Task 1~6. 플랫폼 경로/런타임, 하드웨어 감지, 설치·업데이트, 패키지·CI. CPU/NVIDIA는 기본 경로, Intel/AMD NPU는 실험 등급.
- **P1 — 마이크 녹음·전사:** Task 7. 기존 `sounddevice` 마이크 캡처와 Windows ASR 백엔드로 한국어/영어 로컬 전사.
- **P2 — 시스템 오디오·화자·릴리스:** Task 8~10. WASAPI 루프백, 화자 분석, 플랫폼별 UI, 통합 E2E와 릴리스 후보.
- Task 1~3은 macOS에서 먼저 회귀를 확인하고, Windows CI는 Task 3부터 켠다. Task 7 이전에 설치기만 배포해 “전사 불가” 상태로 두지 않는다.


### CPU 전용·NVIDIA CUDA 프로파일 분리 작업

CPU 전용 환경과 NVIDIA GPU 환경은 별도 포크로 구현하지 않는다. Task 1~10의 공통 파이프라인 위에 아래 프로파일 작업과 검증을 추가한다. 상세 계약은 설계 문서 5.6절을 따른다.

#### 1. 설치 recipe·자산 분리 (Task 4·5·6 확장)

- [ ] `installer/recipes/windows-x64.json`에 `hardwareProfiles.cpu`와 `hardwareProfiles.gpu-cuda`를 둔다. 각 항목은 `asrBackend`, `asrModel`, `asrLock`, `asrComputeType`, `diarizationDevice`, `requiredMinRamGb`, `requiredMinVramMb`, `minComputeCapability`, `extraRuntime`(CUDA DLL 아카이브), `validation`을 명시한다.
- [ ] CPU 자산은 `faster-whisper` CPU lock + 최소 ASR 모델이며 CUDA DLL을 포함하지 않는다. GPU 자산은 CUDA 12용 cuBLAS·cuDNN 9를 lock한 별도 `requirements-asr-windows-cuda.lock`과 검증된 모델을 포함한다.
- [ ] GPU 프로파일 설치 시에도 CPU 프로파일과 최소 모델을 **항상 함께 설치**한다. 설치기는 CPU/CUDA 자산의 저장 공간을 각각 표시하고 중복 다운로드를 피한다.
- [ ] 번들 manifest(`asr-diarization-bundle.json`)와 `SHA256SUMS.txt`에 CPU 패키지와 GPU 선택 자산을 분리 기록한다. 경량 업데이트는 설치된 프로파일·lock·CUDA DLL 버전이 같을 때만 허용하고, 프로파일 변경이 필요하면 전체 설치를 안내한다.

#### 2. 하드웨어 감지·프로파일 선택 (Task 5 확장)

- [ ] `worker/hardware.py`와 `installer/hardware_probe.py`가 `nvidia-smi`/NVML의 VRAM·UUID·드라이버·Compute Capability를 읽는다. 값이 없거나 실패하면 `vramBytes=null`로 두고 GPU 후보를 만들지 않는다.
- [ ] `cpu`/`gpu-cuda` 후보와 GPU VRAM 등급(4GB `small`, 6GB+ `large-v3` 후보, 12GB+ 화자 분석 CUDA는 검증 후, 16GB+ 동시 처리는 결합 피크 검증 후)을 계산하고, 실제 모델 로드·무음 추론 검증이 실패하면 CPU로 낮춰 `fallbackReason`을 남긴다.
- [ ] `local-runtime.json`에 `hardwareProfile`, `installedProfiles`, `profileRuntimes.cpu`/`profileRuntimes.gpu-cuda`, `hardwareTier`, `asrDevice`, `asrComputeType`, `lastFallbackReason`을 기록한다. `pipeline.json`에는 요청 프로파일과 실제 사용 장치·모델·폴백 사유를 기록한다.

#### 3. ASR·화자 분석 프로파일 실행 (Task 7·9 확장)

- [ ] `load_asr_backend(..., backend, device, compute_type, providers)`가 CPU와 CUDA를 같은 `FasterWhisperBackend` 계약으로 실행한다. CPU는 `int8`, CUDA는 `int8_float16`/`float16`을 사용하고 CUDA DLL은 `os.add_dll_directory()`와 `PATH`에 등록한다.
- [ ] `pipeline.json`의 실제 장치·모델을 재개·재전사·복구에서 그대로 사용한다. CUDA OOM·DLL 로드 실패 시 CPU `int8`로 한 번 재시도하고, 녹음·원문·기존 전사 결과를 보존하며 자동 재시도 결과를 기록한다.
- [ ] 화자 분석은 CPU를 기본으로 하고, CUDA 화자 분석은 12GB+ VRAM에서 긴 오디오 E2E를 통과한 빌드에서만 활성화한다. GPU ASR 작업과 화자 분석을 동시에 GPU에 올리지 않는다.
- [ ] 설정 UI에 `자동(권장)`, `CPU만`, `NVIDIA GPU` 선택과 감지된 RAM/VRAM/디스크·현재 프로파일·폴백 이유를 표시한다. 하드웨어 조건이 맞지 않으면 강제 실행하지 않고 CPU 프로파일을 안내한다.
- [ ] AMD/Intel GPU는 CUDA 프로파일로 취급하지 않는다. Intel/AMD NPU는 40+ TOPS·build 26100+·검증된 EP/모델이 모두 있을 때만 실험 등급으로 허용하고, Qualcomm NPU·Windows ARM64는 x64 1차 범위에서 제외한다.

#### 4. 검증·CI·릴리스 게이트

- [ ] CPU 경로는 `windows-latest` GitHub-hosted 러너에서 경로·잠금·ACL·백엔드 계약·설치기 dry-run·패키지·CPU 전사를 자동 검증한다.
- [ ] GPU 경로는 self-hosted Windows GPU 러너 또는 실제 NVIDIA 장비에서 CUDA/cuDNN DLL 로드, 모델 로드, 무음 추론, 마이크 녹음 전사, VRAM 4/6/8/12/16GB 경계, OOM→CPU 폴백, 프로파일 재선택·재시작 복원을 검증한다. GitHub-hosted 러너에는 GPU가 없으므로 GPU 검증 기록이 없는 릴리스는 후보로 표시하지 않는다.
- [ ] 두 프로파일 모두에서 마이크 녹음, 원본 보존, 한국어/영어 전사, `recording.wav` 재생, 업데이트·복구, 프로파일 불일치 시 경량 업데이트 거부를 회귀 검증한다.
- [ ] 테스트 결과와 실제 장치·드라이버·CUDA/cuDNN 버전·RTF·CER·peak RSS/VRAM을 `docs/superpowers/evaluations/2026-12-22-windows-asr.md`에 기록한다.

#### 완료 기준

- CPU만 있는 Windows 10/11 x64에서 GPU DLL 없이 설치·마이크 녹음·전사·화자 분석이 동작한다.
- NVIDIA GPU가 있는 Windows에서 CUDA 프로파일을 설치·선택하면 GPU 전사가 동작하고, GPU를 제거하거나 CUDA 초기화가 실패해도 같은 설치에서 CPU 폴백으로 녹음·전사가 계속된다.
- macOS 기존 `npm run check`·패키지·DMG/ZIP 흐름은 변경 없이 통과한다.


## Global Constraints

- 대상은 Windows 10 22H2(build 19045) 이상과 Windows 11 x64, Obsidian 1.13.0 이상이다. Windows ARM64는 제외한다.
- 설치는 관리자 권한 없이 현재 사용자에게만 수행한다. WSL을 필수로 요구하지 않는다.
- CPU 설치를 기본으로 하고 CUDA는 선택 가속으로 둔다. 앱별 오디오 캡처와 native 캘린더 연동은 1차 범위에서 제외한다.
- macOS의 기존 경로, MLX ASR, Community-1 MPS, DMG/ZIP 자산과 테스트를 변경하지 않는다.
- 플러그인은 설치 코드나 모델을 자동 다운로드·실행하지 않는다. 사용자가 설치기를 직접 실행하는 기존 정책을 유지한다.
- 플랫폼별 지원 패키지·런타임·모델을 섞지 않는다. `platform`이 다른 런타임은 `incompatible`로 처리한다.
- 모든 새 경로는 공백·한글·긴 경로를 포함해 검증한다.
- 목표 릴리스는 `0.25.0`이다. 구현 PR에서 `manifest.json`, `package.json`, `versions.json`, `installer/compatibility.json`을 함께 갱신한다.
- Windows 하드웨어 수치는 모두 공식 최소 사양이 아닌 **제안값**이다. CPU 최소는 4코어/8스레드·RAM 16GB·여유 디스크 12GB, NPU는 40+ TOPS·RAM 16GB·여유 디스크 14GB, NVIDIA GPU는 RAM 16GB·여유 디스크 16GB를 기준으로 한다. 실제 OOM·RTF·설치 크기로 확정한다.
- NVIDIA GPU는 VRAM 4GB 미만/미확인과 Compute Capability 7.0 미만을 CPU로 폴백한다. 4GB는 small(검증 후 medium), 6GB는 large-v3 int8_float16, 8GB는 화자 분석 CPU, 12GB는 화자 분석 CUDA 순차 검증, 16GB 이상은 결합 피크 검증 후 제한적 GPU 동시 후처리를 허용한다.
- NPU는 x64에서 Intel OpenVINO와 AMD VitisAI만 실험 등급으로 둔다. Windows 11 24H2(build 26100)+, 40+ TOPS, 지원 provider가 필요하며 Qualcomm QNN은 ARM64 전용 경로이므로 x64에서 제외한다. DirectML은 NPU 경로가 아니다.
- NPU는 검증된 ASR ONNX 서브그래프(인코더 우선)만 오프로드하고 VAD·특징 추출·화자 분석·로컬 LLM은 CPU에 둔다. NPU 벤더별 EP/모델이 검증되지 않으면 CPU로 폴백한다.

## Current Code Map

| 파일 | macOS 전제 | 변경 방향 |
|---|---|---|
| `src/main.ts` | `~/Library/...`, `process.platform==='darwin'`, `native/Local Meeting Audio.app`, `SUPPORT_REQUIRED` | `PlatformInfo`와 `PlatformCapabilities` 사용 |
| `src/support-files.ts` | `~/Library/Application Support/.../support` | 플랫폼별 support root와 필수 파일 |
| `src/local-runtime.ts` | `managed=~/Library/.../runtime`, `.venv/bin/python`, `cohere_asr_v2` | 플랫폼별 런타임 경로·실행 파일·백엔드 검증 |
| `src/asr-bundle.ts` | `macos-arm64` 자산, DMG, `~/Library/...` | 플랫폼별 매니페스트·자산 이름·설치 위치 |
| `src/installer-actions.ts` | `.command`와 macOS ZIP 정규식 | Windows PowerShell 설치 명령과 자산 검증 |
| `src/install-wizard.ts` | `.command` 파일명과 macOS 안내 | 플랫폼별 설치 파일·안내 |
| `src/ipc/process-supervisor.ts` | SIGTERM/SIGKILL | Windows 프로세스 트리 종료 |
| `src/recording-privacy.ts` | `chmod(0700/0600)` | Windows ACL 처리 |
| `worker/main.py` | `os.umask`, `fcntl` 간접 사용 | 플랫폼 가드와 `file_lock` |
| `worker/recording.py` | `os.umask`, `chmod` | POSIX 전용 처리와 Windows ACL |
| `worker/stage_artifacts.py` | `fcntl.flock` | `file_lock` |
| `worker/text_worker.py` | `resource`, MLX 스트리밍, `warm_asr` | `rss_bytes`, 백엔드 능력에 따른 스트리밍, Windows warm ASR 비활성 |
| `worker/asr_backend.py` | `cohere_asr_v2`만 허용 | 백엔드 팩토리와 Windows 백엔드 |
| `worker/system_capture.py` | Swift Core Audio helper | `create_capture()`로 플랫폼별 캡처 선택 |
| `worker/community_diarize.py` | MPS, `resource`, `community-1-mps` | CPU/CUDA 장치와 플랫폼별 preset |
| `worker/live_speakers.py` | MPS 실시간 화자 | Windows에서는 비활성화하거나 CPU/CUDA 장치 사용 |
| `worker/retranscribe.py`, `postprocess_rescan.py` | `load_asr_backend`에 백엔드 미전달 | `pipeline.json`의 `asrBackend` 전달 |
| `worker/voice_features.py` | `os.fchmod` | 플랫폼 권한 모듈 사용 |
| `worker/stage_artifacts.py`, `postprocess_rescan.py` | OS 구분자 artifact 경로 | POSIX wire path로 직렬화 |
| `scripts/verify_release.py` | `start_new_session`, `os.killpg` | Windows 프로세스 트리 종료 사용 |
| `package.json` | `.venv/bin/python`, `python3` | 플랫폼 독립 테스트·패키지 명령 |
| `installer/setup_runtime.py` | `fcntl`, `bin/python`, MLX 검사 | 플랫폼별 경로·잠금·백엔드 검사 |
| `installer/recipe.json` | macOS ARM64·MLX | 플랫폼별 recipe로 분리 |
| `scripts/package_distribution.py` | DMG, `.command`, macOS 자산 이름 | `--platform`별 ZIP/EXE/매니페스트 |
| `.github/workflows/*.yml` | macOS runner만 | Windows 빌드·테스트·패키지 job |

## Target File Structure

| 파일 | 책임 |
|---|---|
| `src/platform.ts` | 플랫폼 ID, 경로, 능력, 자산 이름, 경로 포함 검사 |
| `src/platform-process.ts` | 플랫폼별 프로세스 트리 종료 |
| `src/support-requirements.ts` | 플랫폼별 필수 지원 파일 목록 |
| `worker/platform_runtime.py` | Python 플랫폼 ID, 런타임 경로, 실행 파일, URL 열기 |
| `worker/file_lock.py` | POSIX `fcntl` / Windows `msvcrt` 잠금 |
| `worker/permissions.py` | POSIX mode / Windows ACL |
| `worker/metrics.py` | `resource`/`psutil` RSS |
| `worker/hardware.py` | CPU/RAM/GPU/NPU 감지와 하드웨어 프로파일 |
| `worker/npu-catalog.json` | 검증된 NPU 장치 ID·벤더·TOPS 매핑 |
| `worker/path_codec.py` | OS 경로와 POSIX wire path 변환 |
| `src/hardware.ts` | 하드웨어 프로파일 타입·등급 선택·설정 UI |
| `src/path-codec.ts` | TypeScript wire path 검증·변환 |
| `installer/hardware_probe.py` | 설치 전·환경 설치 후 하드웨어/provider 감지와 `hardware.json` |
| `installer/verify_models.py` | 플랫폼별 ASR/화자 모델 오프라인 검사 |
| `scripts/run_python.mjs` | Windows/macOS 시스템 Python 실행 파일 선택 |
| `scripts/run_worker_tests.mjs` | 플랫폼별 `.venv` Python으로 unittest 실행 |
| `worker/asr_windows.py` | faster-whisper/whisper.cpp Windows ASR 백엔드 |
| `worker/asr_onnx.py` | 벤더 EP를 사용하는 ONNX Whisper 백엔드 |
| `worker/capture_factory.py` | 플랫폼별 캡처 선택 |
| `worker/windows_capture.py` | WASAPI 루프백·마이크 캡처 |
| `installer/runtime_platform.py` | 설치기용 플랫폼 경로·실행 파일 |
| `installer/recipes/macos-arm64.json` | 기존 macOS recipe |
| `installer/recipes/windows-x64.json` | Windows recipe |
| `installer/Install Local Meeting Support.ps1` | Windows 설치·업데이트 진입점 |
| `installer/windows/LocalMeeting.iss` | Inno Setup 정의 |
| `tests/platform.test.ts` | TS 플랫폼 경로·능력·자산 테스트 |
| `tests/support-files-windows.test.ts` | Windows support root·혼용 거부 |
| `tests/local-runtime-windows.test.ts` | Windows 런타임 탐색 |
| `tests/installer-actions-windows.test.ts` | Windows 자산·PowerShell 명령 |
| `tests/test_platform_runtime.py` | Python 경로·잠금·권한·메트릭 |
| `tests/test_asr_windows_backend.py` | Windows ASR 백엔드 계약 |
| `tests/test_asr_onnx_backend.py` | ONNX/NPU provider와 CPU 폴백 계약 |
| `tests/hardware.test.ts`, `tests/test_hardware.py` | 하드웨어 감지·등급·폴백 계약 |
| `tests/test_windows_capture.py` | Windows 캡처 계약 |

## Review Focus

- `C:\Users\Me\Vault`와 `c:\users\me\vault\note.md`를 같은 경로로 처리하고, `Vault2`나 `..\outside`를 내부 경로로 오인하지 않는지.
- macOS support 트리와 Windows support 트리를 섞지 않고, `platform`이 다른 `local-runtime.json`을 거부하는지.
- Windows에서 `fcntl`, `resource`, `mlx`, `torch.backends.mps` import가 실패하지 않는지.
- `Scripts/python.exe`, `Scripts/pythonw.exe`, 공백·한글이 포함된 설치 경로를 올바르게 spawn하는지.
- ASR/화자 백엔드가 없거나 느려도 마이크 녹음과 기존 회의 데이터가 보존되고, 사용자에게 명확한 오류가 보이는지.
- VRAM이 4GB 경계에 있거나 `nvidia-smi`가 없을 때 CPU로 안전하게 폴백하고, CUDA OOM 후에도 녹음·원문이 보존되는지.
- NPU 벤더·EP가 다르거나 TOPS를 확인할 수 없을 때 NPU를 자동 선택하지 않는지.
- macOS의 기존 `npm run check`, 패키지, 설치 흐름이 그대로인지.

---

### Task 1: TypeScript 플랫폼 기본형과 프로세스 종료

**Files:**
- Create: `src/platform.ts`
- Create: `src/platform-process.ts`
- Test: `tests/platform.test.ts`
- Test: `tests/process-supervisor-windows.test.ts`

**Interfaces:**
- Consumes: `node:os`, `node:path`.
- Produces:

```ts
export type PlatformId='macos-arm64'|'windows-x64';
export interface PlatformPaths {
  dataRoot:string;
  runtimeRoot:string;
  supportRoot:string;
  modelsRoot:string;
  cacheRoot:string;
  vaultsRoot:string;
}
export interface PlatformCapabilities {
  systemAudio:boolean;
  appAudio:boolean;
  nativeCalendar:boolean;
  warmAsr:boolean;
  liveDiarization:boolean;
}
export interface PlatformInfo {
  id:PlatformId;
  osBuild?:number;
  paths:PlatformPaths;
  capabilities:PlatformCapabilities;
  pythonRelative:string;
  communityPythonRelative:string;
  supportAssetPattern:RegExp;
  installerAssetPattern:RegExp;
}
export function platformFor(id:PlatformId,home:string,env?:NodeJS.ProcessEnv):PlatformInfo;
export function currentPlatform(home?:string,env?:NodeJS.ProcessEnv):PlatformInfo;
export function isPathInside(parent:string,child:string,platform?:PlatformId):boolean;
export function terminateProcessTree(child:ChildProcess,graceMs?:number,platform?:PlatformId):void;
```

- [ ] **Step 1: 플랫폼 경로·능력 테스트 작성**

```ts
import {join} from 'node:path';
import {platformFor,isPathInside} from '../src/platform';

test('windows uses LOCALAPPDATA and per-user runtime layout',()=>{
 const p=platformFor('windows-x64','C:\\Users\\me',{LOCALAPPDATA:'D:\\Local'});
 assert.equal(p.paths.dataRoot,join('D:\\Local','obsidian-local-meeting'));
 assert.equal(p.paths.runtimeRoot,join('D:\\Local','obsidian-local-meeting','runtime'));
 assert.equal(p.paths.supportRoot,join(p.paths.runtimeRoot,'support'));
 assert.equal(p.paths.vaultsRoot,join(p.paths.dataRoot,'vaults'));
 assert.equal(p.pythonRelative,join('Scripts','python.exe'));
 assert.deepEqual(p.capabilities,{systemAudio:true,appAudio:false,nativeCalendar:false,warmAsr:false,liveDiarization:false});
});

test('macOS keeps the existing runtime layout and capabilities',()=>{
 const p=platformFor('macos-arm64','/Users/me',{});
 assert.equal(p.paths.runtimeRoot,join('/Users/me','Library','Application Support','obsidian-local-meeting','runtime'));
 assert.equal(p.paths.supportRoot,join(p.paths.runtimeRoot,'support'));
 assert.equal(p.paths.vaultsRoot,join('/Users/me','Library','Application Support','obsidian-local-meeting','vaults'));
 assert.equal(p.pythonRelative,join('bin','python'));
 assert.deepEqual(p.capabilities,{systemAudio:true,appAudio:true,nativeCalendar:true,warmAsr:true,liveDiarization:true});
});

test('windows path containment is case-insensitive and rejects siblings',()=>{
 assert.equal(isPathInside('C:\\Users\\Me\\Vault','c:\\users\\me\\vault\\note.md','windows-x64'),true);
 assert.equal(isPathInside('C:\\Users\\Me\\Vault','C:\\Users\\Me\\Vault2\\note.md','windows-x64'),false);
 assert.equal(isPathInside('C:\\Users\\Me\\Vault','C:\\Users\\Me\\Vault\\..\\outside','windows-x64'),false);
});
```

- [ ] **Step 2: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/platform.test.ts`
Expected: FAIL because `src/platform.ts` does not exist.

- [ ] **Step 3: 플랫폼 구현**

`src/platform.ts`를 구현한다.

- `platformFor('macos-arm64', home)`는 기존 `~/Library/Application Support/obsidian-local-meeting`을 `dataRoot`, `runtime`을 `runtimeRoot`로 사용한다. `support`·`models`·`cache`는 `runtime` 아래, `vaults`는 `dataRoot/vaults`에 둬서 기존 경로를 바꾸지 않는다.
- `platformFor('windows-x64', home, env)`는 `env.LOCALAPPDATA || join(home,'AppData','Local')` 아래 `obsidian-local-meeting`을 `dataRoot`로 사용한다. `support`·`models`·`cache`는 `runtime` 아래, `vaults`는 `dataRoot/vaults`에 둔다.
- `pythonRelative`와 `communityPythonRelative`는 macOS `bin/python`, Windows `Scripts/python.exe`다.
- `supportAssetPattern`은 macOS `^local-meeting-(support|update)-\d+\.\d+\.\d+-macos-arm64\.zip$`, Windows `^local-meeting-(support|update)-\d+\.\d+\.\d+-windows-x64\.zip$`다.
- `installerAssetPattern`은 macOS `^local-meeting-(support|update)-\d+\.\d+\.\d+-macos-arm64\.dmg$`, Windows `^LocalMeetingSetup-\d+\.\d+\.\d+-windows-x64\.exe$`다.
- `currentPlatform()`은 `process.platform==='win32' && process.arch==='x64'`이면 `windows-x64`, `darwin`과 `process.arch==='arm64'`이면 `macos-arm64`를 반환하고, 그 외(Windows ARM64·Intel Mac 포함)에는 오류를 던진다. Windows는 `os.release()`의 빌드 번호를 `osBuild`에 넣는다.
- `isPathInside()`는 `path.relative`를 사용하고 Windows에서는 `win32`와 소문자 비교를 사용한다.

- [ ] **Step 4: 프로세스 종료 구현**

`src/platform-process.ts`에 `terminateProcessTree()`를 구현한다. Windows에서는 `taskkill /pid <pid> /T /F`를 `spawn`하고, 실패하면 `child.kill()`로 폴백한다. macOS에서는 기존 SIGTERM → SIGKILL 순서를 유지한다. `src/ipc/process-supervisor.ts`의 `terminateProcess()`는 이 함수에 위임한다.

Windows CI에서는 실제 `node -e "setInterval(()=>{},1000)"` 자식 프로세스를 띄워 `terminateProcessTree()`가 종료시키는지 확인한다. macOS에서는 기존 `process-supervisor.test.ts`를 그대로 통과시킨다.

- [ ] **Step 5: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/platform.test.ts tests/process-supervisor.test.ts`
Expected: PASS.

Run on Windows CI: `./node_modules/.bin/tsx --test tests/process-supervisor-windows.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/platform.ts src/platform-process.ts src/ipc/process-supervisor.ts tests/platform.test.ts tests/process-supervisor-windows.test.ts
git commit -m "feat: add platform paths and process control"
```

### Task 2: 지원 파일·런타임·자산 탐색의 플랫폼 분리

**Files:**
- Create: `src/support-requirements.ts`
- Modify: `src/support-files.ts`
- Modify: `src/local-runtime.ts`
- Modify: `src/asr-bundle.ts`
- Modify: `src/installer-actions.ts`
- Modify: `src/main.ts`
- Test: `tests/support-files-windows.test.ts`
- Test: `tests/local-runtime-windows.test.ts`
- Test: `tests/installer-actions-windows.test.ts`
- Test: 기존 `tests/support-files.test.ts`, `tests/local-runtime.test.ts`, `tests/asr-bundle.test.ts`, `tests/install-wizard.test.ts` (macOS 기대값을 유지하되 `platformFor('macos-arm64', home)`를 명시해 Windows에서도 실행)

**Interfaces:**
- Consumes: Task 1의 `PlatformInfo`, `platformFor`, `isPathInside`.
- Produces:
  - `requiredSupportFiles(platform:PlatformInfo):readonly string[]`
  - `supportFile(pluginDirectory,home,version,relative,requireCompatible?,platform?)`
  - `supportSetComplete(pluginDirectory,home,version,required,platform?)`
  - `supportStatus(pluginDirectory,home,version,required,platform?)`
  - `discoverRuntime(current,pluginDirectory,home,options?,platform?)`
  - `validRuntimePath(key,path,platform?)`
  - `bundleInstallLocation(platform:PlatformInfo):string`
  - `bundleAssetName(kind:'support'|'update',version:string,platform:PlatformInfo):string`
  - `bundleManifestAssetName(platform:PlatformInfo):string`
  - `verifiedInstallCommand(asset,update,platform?):string|null`

- [ ] **Step 1: Windows support root 테스트 작성**

```ts
test('windows support uses LOCALAPPDATA and rejects macOS support trees',async()=>{
 const home=await mkdtemp(join(tmpdir(),'lm-win-support-'));
 try{
  const platform=platformFor('windows-x64',home,{LOCALAPPDATA:join(home,'Local')});
  const root=join(platform.paths.supportRoot,'0.24.0');
  for(const rel of requiredSupportFiles(platform)){
   const file=join(root,rel);await mkdir(dirname(file),{recursive:true});await writeFile(file,'x');
  }
  assert.equal(supportStatus(join(home,'plugin'),home,'0.24.0',requiredSupportFiles(platform),platform).state,'ok');
  const mac=platformFor('macos-arm64',home,{});
  assert.equal(supportStatus(join(home,'plugin'),home,'0.24.0',requiredSupportFiles(mac),mac).state,'missing');
 }finally{await rm(home,{recursive:true,force:true});}
});
```

- [ ] **Step 2: Windows 런타임 탐색 테스트 작성**

```ts
test('windows discovers Scripts/python.exe and platform-specific models',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-win-runtime-'));
 try{
  const platform=platformFor('windows-x64',root,{LOCALAPPDATA:join(root,'Local')});
  const runtime=join(platform.paths.runtimeRoot,'.venv');
  await mkdir(join(runtime,'Scripts'),{recursive:true});
  await writeFile(join(runtime,'Scripts','python.exe'),'');
  const model=join(platform.paths.modelsRoot,'whisper');
  await mkdir(model,{recursive:true});
  await writeFile(join(model,'config.json'),JSON.stringify({model_type:'faster-whisper'}));
  await writeFile(join(model,'model.bin'),'x');
  await mkdir(platform.paths.runtimeRoot,{recursive:true});
  await writeFile(join(platform.paths.runtimeRoot,'local-runtime.json'),JSON.stringify({schemaVersion:2,platform:'windows-x64',python:join(runtime,'Scripts','python.exe'),model,asrBackend:'faster-whisper',modelFiles:['config.json','model.bin'],hardwareTier:'cpu'}));
  const found=await discoverRuntime({},join(root,'plugin'),root,{},platform);
  assert.equal(found.runtime.python,join(runtime,'Scripts','python.exe'));
  assert.equal(found.runtime.model,model);
  assert.equal(found.metadata?.platform,'windows-x64');
  assert.equal(found.metadata?.hardwareTier,'cpu');
 }finally{await rm(root,{recursive:true,force:true});}
});
```

- [ ] **Step 3: Windows 자산·명령 테스트 작성**

```ts
test('windows assets use zip and PowerShell installer',()=>{
 const platform=platformFor('windows-x64','C:\\Users\\me',{LOCALAPPDATA:'D:\\Local'});
 assert.equal(bundleAssetName('support','0.25.0',platform),'local-meeting-support-0.25.0-windows-x64.zip');
 assert.equal(bundleAssetName('update','0.25.0',platform),'local-meeting-update-0.25.0-windows-x64.zip');
 assert.equal(bundleManifestAssetName(platform),'asr-diarization-bundle-windows-x64.json');
 const asset={name:'local-meeting-support-0.25.0-windows-x64.zip',size:1,sha256:'a'.repeat(64),url:'https://github.com/organic4597/obsidian-local-meeting/releases/download/0.25.0/local-meeting-support-0.25.0-windows-x64.zip'};
 const command=verifiedInstallCommand(asset,false,platform)!;
 assert.match(command,/Get-FileHash/);
 assert.match(command,/Expand-Archive/);
 assert.match(command,/Install Local Meeting Support\.ps1/);
});
```

- [ ] **Step 4: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/support-files-windows.test.ts tests/local-runtime-windows.test.ts tests/installer-actions-windows.test.ts`
Expected: FAIL because platform parameters/functions do not exist.

- [ ] **Step 5: 지원 파일·런타임 구현**

`support-requirements.ts`에 macOS/Windows 필수 파일 목록을 정의한다. Windows 목록에는 `worker/main.py`, `worker/dictionary.py`, `worker/recording.py`, `worker/privacy.py`, `worker/platform_runtime.py`, `worker/file_lock.py`, `worker/permissions.py`, `worker/metrics.py`, `worker/i18n.py`, `worker/locales/en.json`, `worker/source_audio.py`, `worker/asr_backend.py`, `worker/asr_windows.py`, `worker/asr_onnx.py`, `worker/capture.py`, `worker/capture_factory.py`, `worker/text_worker.py`, `worker/store.py`, `worker/quality.py`, `worker/windows_capture.py`, `worker/live_speakers.py`, `worker/retranscribe.py`, `worker/postprocess_rescan.py`, `worker/voice_features.py`, `worker/path_codec.py`, `worker/hardware.py`, `worker/npu-catalog.json`, `worker/timing.py`, `worker/community_pipeline.py`, `worker/community_diarize.py`, `worker/stage_artifacts.py`, `worker/post_alignment.py`, `worker/missed_speech.py`, `worker/legacy_recovery.py`, `locales/en.json`을 포함한다.

`support-files.ts`의 `supportRoots()`는 `platform.paths.supportRoot`를 사용하고, `supportFile`/`supportSetComplete`/`supportStatus`는 마지막 인자로 `platform=currentPlatform()`을 받는다. `validRelative`는 기존대로 `/`만 허용한다.

`local-runtime.ts`는 `discoverRuntime(..., platform=currentPlatform())`에서 `platform.paths.runtimeRoot`와 `platform.pythonRelative`를 사용한다. `validRuntimePath('python'|'communityPython', path, platform)`는 Windows에서 `X_OK` 대신 파일 존재를 확인한다. `isAbsolute`는 호스트 `node:path`를 사용해 macOS에서도 Windows 플랫폼 테스트 fixture를 만들 수 있게 한다.
- `LocalRuntime`은 기존 네 경로를 유지하고, `LocalRuntimeMetadata`에 `schemaVersion`, `platform`, `asrBackend`, `asrLock`, `communityLock`, `modelFiles`, `hardware`, `hardwareProfile`, `hardwareTier`, `installedProfiles`, `profileRuntimes:Partial<Record<HardwareProfileId,InstalledProfileRuntime>>`, `diarizationAvailable`, `asrDevice`, `diarizationDevice`, `asrModel`, `asrComputeType`, `onnxProviders`, `accelerationMode`, `fallbackReason`, `lastFallbackReason`을 정의한다.
- `discoverRuntime`은 `{runtime,missing,sharedFile,managed,metadata}`를 반환한다. macOS는 기존 `local-runtime.json`을 `schemaVersion:1`로 계속 읽고, Windows는 `schemaVersion:2`와 `platform`이 일치할 때만 metadata를 사용한다.
- 런타임 후보는 `platform.paths.runtimeRoot`를 기본으로 하고 `pythonRelative`/`communityPythonRelative`를 붙여 `.venv`·`.venv-community`를 만든다. 모델은 `modelsRoot` 아래에서 찾되, Windows는 `local-runtime.json`의 `asrModel`/`modelFiles`로 확인한다. `basename(dirname(path))==='bin'`/`'models'`로 런타임 루트를 추론하지 않는다.
- Hugging Face 캐시는 macOS에서 기존 `~/.cache/huggingface`를 유지하고, Windows에서는 `platform.paths.cacheRoot/huggingface`를 사용한다.
- Windows `model` 검증은 `config.json`의 `model_type`만 믿지 않고 `asrBackend`와 `modelFiles`의 모든 파일을 확인한다. `modelFiles`의 각 항목은 `isSafeWirePath()`를 통과해야 하고 절대 경로·`..`·역슬래시를 거부한다. `modelFiles`가 없으면 `config.json`과 `model.bin` 또는 `*.onnx`를 최소 구조로 확인한다. macOS의 `cohere_asr_v2` 검증은 그대로 둔다.
- `rememberRuntime`은 기존 metadata를 보존하고 Windows에서는 `schemaVersion:2`와 `platform`을 쓴다. 경로만 다시 저장할 때 하드웨어·백엔드 정보를 지우지 않는다. `updateRuntimeMetadata(runtimeRoot, patch)`는 허용된 metadata 필드만 병합하고 `schemaVersion`/`platform`을 유지한다. `fallbackReason:null`/`lastFallbackReason:null`은 해당 키를 삭제한다.

`main.ts`는 `this.platform=currentPlatform()`을 갖고 `supportFile`, `supportStatus`, `discoverRuntime`, `registryHome`, `qualityRoot`에 사용한다. `SUPPORT_REQUIRED`는 `requiredSupportFiles(platform)`로 대체하고, `registryHome`은 `platform.paths.vaultsRoot` 아래에 둔다.

- [ ] **Step 6: 자산·매니페스트 구현**

`asr-bundle.ts`:

- `bundleInstallLocation(platform)`를 추가한다.
- `bundleAssetName(kind,version,platform)`를 추가한다.
- `bundleManifestAssetName(platform)`는 macOS `asr-diarization-bundle.json`, Windows `asr-diarization-bundle-windows-x64.json`을 반환한다.
- `bundleManifestUrl(platform)`를 추가하고 `main.ts`의 `fetchBundleManifest()`가 이를 사용하게 한다. macOS는 기존 `BUNDLE_MANIFEST_URL`을 유지하고, Windows는 `.../releases/latest/download/asr-diarization-bundle-windows-x64.json`을 사용한다.
- `parseBundleManifest(value,platform)`는 `asset`/`updateAsset` 이름을 플랫폼별로 검증하고, Windows에서는 `diskImage`를 무시한다.
- `readInstalledBundle(home,platform)`는 `platform.paths.runtimeRoot/installation.json`을 읽는다.

`installer-actions.ts`:

- `verifiedInstallCommand(asset,update,platform)`를 추가한다. macOS는 기존 `verifiedZipCommand`와 같은 bash를 반환하고, Windows는 `Get-FileHash`, `Expand-Archive`, `Install/Update Local Meeting Support.ps1`을 사용하는 PowerShell을 반환한다.
- `PRIVACY_SETTINGS`는 `privacySettingsUri(platform)`로 대체한다. Windows는 `ms-settings:privacy-microphone`을 사용한다.

`install-wizard.ts`와 `main.ts`는 `this.platform`을 전달하고, Windows에서는 DMG 대신 ZIP/EXE 안내를 표시한다.

- [ ] **Step 7: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/platform.test.ts tests/support-files-windows.test.ts tests/local-runtime-windows.test.ts tests/installer-actions-windows.test.ts tests/support-files.test.ts tests/local-runtime.test.ts tests/asr-bundle.test.ts tests/install-wizard.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/platform.ts src/support-requirements.ts src/support-files.ts src/local-runtime.ts src/asr-bundle.ts src/installer-actions.ts src/install-wizard.ts src/main.ts tests/support-files-windows.test.ts tests/local-runtime-windows.test.ts tests/installer-actions-windows.test.ts
git commit -m "feat: resolve support and runtime per platform"
```

### Task 3: Python 플랫폼 추상화와 Windows 기본 동작

**Files:**
- Create: `worker/platform_runtime.py`
- Create: `worker/file_lock.py`
- Create: `worker/permissions.py`
- Create: `worker/metrics.py`
- Create: `worker/path_codec.py`
- Create: `src/path-codec.ts`
- Modify: `worker/main.py`
- Modify: `worker/recording.py`
- Modify: `worker/privacy.py`
- Modify: `worker/stage_artifacts.py`
- Modify: `worker/text_worker.py`
- Modify: `worker/community_diarize.py`
- Modify: `worker/live_speakers.py`
- Modify: `worker/voice_features.py`
- Modify: `worker/postprocess_rescan.py`
- Modify: `worker/retranscribe.py`
- Modify: `worker/community_pipeline.py`
- Modify: `worker/legacy_recovery.py`
- Modify: `installer/setup_runtime.py`
- Test: `tests/test_platform_runtime.py`
- Test: `tests/test_path_codec.py`
- Test: `tests/path-codec.test.ts`
- Test: `tests/test_privacy.py`
- Test: `tests/test_recording.py`
- Test: `tests/test_runtime_installer.py`

**Interfaces:**
- Consumes: 없음.
- Produces (`worker/path_codec.py` / `src/path-codec.ts`):

```python
def to_wire(path: PurePath, root: PurePath) -> str: ...
def from_wire(root: PurePath, wire: str) -> PurePath: ...
```

```ts
export function toWirePath(root:string,path:string,platform?:PlatformId):string;
export function fromWirePath(root:string,wire:string,platform?:PlatformId):string;
export function isSafeWirePath(wire:string):boolean;
```

- Produces (`worker/platform_runtime.py`):

```python
def platform_id() -> str: ...
def runtime_root(home: Path | None = None) -> Path: ...
def data_root(home: Path | None = None) -> Path: ...
def cache_root(home: Path | None = None) -> Path: ...
def vaults_root(home: Path | None = None) -> Path: ...
def python_executable(env_dir: Path) -> Path: ...
def open_url(url: str) -> None: ...
```

- Produces (`worker/file_lock.py`):

```python
@contextmanager
def file_lock(path: Path, error_message: str): ...
```

- Produces (`worker/permissions.py`):

```python
def set_private_permissions(path: Path, *, directory: bool = False) -> None: ...
def set_private_tree(root: Path) -> None: ...
```

- Produces (`worker/metrics.py`):

```python
def rss_bytes() -> int: ...
```

- [ ] **Step 1: Python 플랫폼 테스트 작성**

```python
import os, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
import platform_runtime

class PlatformRuntimeTests(unittest.TestCase):
    def test_windows_paths_and_executable(self):
        with patch.dict(os.environ, {'LOCALAPPDATA': r'D:\Local'}, clear=False), \
             patch.object(platform_runtime.sys, 'platform', 'win32'), \
             patch.object(platform_runtime.platform, 'machine', return_value='AMD64'):
            self.assertEqual(platform_runtime.platform_id(), 'windows-x64')
            self.assertEqual(platform_runtime.runtime_root(), Path(r'D:\Local') / 'obsidian-local-meeting' / 'runtime')
            self.assertEqual(platform_runtime.python_executable(Path(r'C:\env')), Path(r'C:\env') / 'Scripts' / 'python.exe')

    def test_macos_paths_are_unchanged(self):
        with patch.dict(os.environ, {}, clear=True), \
             patch.object(platform_runtime.sys, 'platform', 'darwin'), \
             patch.object(platform_runtime.platform, 'machine', return_value='arm64'):
            self.assertEqual(platform_runtime.runtime_root(Path('/Users/me')), Path('/Users/me/Library/Application Support/obsidian-local-meeting/runtime'))
            self.assertEqual(platform_runtime.python_executable(Path('/env')), Path('/env/bin/python'))
```

- [ ] **Step 2: 잠금·권한·메트릭 테스트 작성**

```python
class PlatformPrimitivesTests(unittest.TestCase):
    def test_file_lock_excludes_second_owner(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'lock'
            with file_lock(path, 'busy'):
                with self.assertRaises(RuntimeError):
                    with file_lock(path, 'busy'):
                        pass

    def test_rss_is_positive(self):
        self.assertGreater(rss_bytes(), 0)

    @unittest.skipUnless(os.name == 'nt', 'Windows ACL integration')
    def test_windows_private_tree_uses_current_user_acl(self):
        import getpass, subprocess
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root / 'nested').mkdir()
            (root / 'nested' / 'file.txt').write_text('x')
            set_private_tree(root)
            output=subprocess.check_output(['icacls', str(root)], text=True, encoding='utf-8', errors='replace')
            self.assertIn(getpass.getuser(), output)
            self.assertIn('(OI)(CI)', output)
```

- [ ] **Step 3: RED 확인**

Run: `.venv/bin/python -m unittest tests.test_platform_runtime -v`
Expected: FAIL because modules do not exist.

- [ ] **Step 4: 경로 직렬화와 플랫폼 모듈 구현**

`worker/path_codec.py`와 `src/path-codec.ts`:

- `to_wire`는 `path.relative_to(root).as_posix()`를 사용한다. TypeScript `toWirePath`는 Windows에서 `path.win32.relative`를 사용해 `C:\\root\\postprocess\\artifacts\\x`를 `postprocess/artifacts/x`로 바꾼다.
- `from_wire`는 절대 경로, `..`, 역슬래시, 드라이브 문자를 거부하고 `root.joinpath(*PurePosixPath(wire).parts)`로 복원한다.
- `stage_artifacts.py`의 `artifact`와 manifest 파일 키, `postprocess_rescan.py`의 `candidateFile`, `community_pipeline.py`의 `voiceFeaturesArtifact`, `legacy_recovery.py`의 알려진 파일 비교, `model.ts`의 artifact 검증, `main.ts`의 `retranscriptionData()`/`candidateFile`/`retranscriptionFiles` 검증을 이 함수로 통일한다.
- 테스트는 Windows `C:\root\postprocess\artifacts\x`를 `postprocess/artifacts/x`로 바꾸고, `..\outside`, `/absolute`, `C:\absolute`, `postprocess\artifacts`를 거부한다. Python 테스트는 `PureWindowsPath`로 Windows 경로를 검증하고 POSIX `Path`와 분리한다.

`worker/platform_runtime.py`:

- `platform_id()`는 `sys.platform=='win32'`와 x64 아키텍처일 때만 `windows-x64`, `darwin`과 ARM64일 때 `macos-arm64`를 반환한다. Windows ARM64와 Intel Mac은 지원 오류로 처리한다.
- `runtime_root()`는 macOS에서 기존 경로, Windows에서 `%LOCALAPPDATA%\obsidian-local-meeting\runtime`를 사용한다.
- `data_root()`는 `runtime`의 부모, `cache_root()`는 `runtime/cache`, `vaults_root()`는 `data_root()/vaults`다.
- `python_executable(env_dir)`는 Windows `Scripts/python.exe`, macOS `bin/python`을 반환한다.
- `open_url()`은 macOS `/usr/bin/open`, Windows `os.startfile`, Linux `xdg-open`을 사용한다. URL을 shell 명령 문자열로 만들지 않는다.

`worker/file_lock.py`:

- POSIX는 `fcntl.flock(LOCK_EX|LOCK_NB)`를 사용한다.
- Windows는 `msvcrt.locking(LK_NBLCK, 1)`을 사용하고, 잠금 바이트를 먼저 쓴 뒤 `seek(0)`한다.
- 잠금 실패는 `RuntimeError(error_message)`로 변환한다.

`worker/permissions.py`:

- POSIX는 `chmod(0700/0600)`을 사용한다.
- Windows는 `icacls <path> /inheritance:r /grant:r <user>:(OI)(CI)F` 또는 파일용 권한을 적용한다. `set_private_tree()`는 루트에 한 번 적용하고 `/T`를 사용한다.
- `subprocess.run`은 `shell=False`로 호출하고 사용자 이름을 인자로 전달한다.

`worker/metrics.py`:

- `resource`가 있으면 `ru_maxrss`를 바이트로 정규화하고, 없으면 `psutil.Process().memory_info().rss`를 사용한다.

- [ ] **Step 5: 기존 모듈 연결**

- `worker/main.py`: `os.umask(0o077)`를 `if os.name=='posix'`로 감싼다. `session_lock`은 `file_lock`을 사용한다. Windows에서는 `sys.stdout`/`sys.stderr`를 UTF-8로 재설정해 JSON·한글 로그 인코딩을 고정한다.
- `worker/recording.py`: `os.umask`와 `chmod`를 `permissions` 모듈로 대체한다.
- `worker/privacy.py`: POSIX는 기존 `chmod` 트리, Windows는 `set_private_tree()`를 사용한다.
- `worker/stage_artifacts.py`: `session_lock`을 `file_lock`으로 대체한다.
- `worker/text_worker.py`: `resource` import를 제거하고 `rss_bytes()`를 사용한다. `warm_asr`는 `platform_runtime.platform_id()=='macos-arm64'`일 때만 사용한다.
- `worker/live_speakers.py`: Windows에서는 `liveDiarization=false`로 시작해 MPS 경로를 실행하지 않는다. `device_for(platform)` 기반 CPU/CUDA 전환은 Task 9에서 추가한다.
- `worker/voice_features.py`: `os.fchmod`를 `permissions.set_private_permissions()`로 대체한다.
- `worker/community_diarize.py`: `start_parent_watch()`의 PPID 검사는 POSIX에서만 사용하고, Windows는 stdin EOF로 고아 프로세스를 감지한다.
- `worker/community_diarize.py`: `resource` import를 제거하고 `rss_bytes()`를 사용한다.
- `installer/setup_runtime.py`: `fcntl` import와 잠금을 `file_lock`으로 대체하고, `DEFAULT_ROOT`를 `platform_runtime.runtime_root()`로 바꾼다. `runtime_platform.worker_dir()`를 `sys.path`에 추가해 같은 모듈을 재사용한다. Windows에서는 `finish()`가 `set_private_tree(root)`로 런타임 ACL을 적용한다.
- `installer/setup_runtime.py`의 `environment()`는 `python_executable(target)`, `update_existing()`는 `python_executable(folder)`를 사용한다.

- [ ] **Step 6: GREEN 확인**

Run: `.venv/bin/python -m unittest tests.test_platform_runtime tests.test_path_codec tests.test_privacy tests.test_recording tests.test_runtime_installer -v`
Expected: PASS on macOS; Windows ACL test is skipped on macOS.

Run: `./node_modules/.bin/tsx --test tests/path-codec.test.ts`
Expected: PASS.

Run on Windows CI: `.venv/Scripts/python.exe -m unittest tests.test_platform_runtime -v`
Expected: PASS including ACL test.

- [ ] **Step 7: Commit**

```bash
git add worker/platform_runtime.py worker/file_lock.py worker/permissions.py worker/metrics.py worker/path_codec.py src/path-codec.ts worker/main.py worker/recording.py worker/privacy.py worker/stage_artifacts.py worker/text_worker.py worker/community_diarize.py worker/live_speakers.py worker/voice_features.py worker/postprocess_rescan.py worker/retranscribe.py worker/community_pipeline.py worker/legacy_recovery.py installer/setup_runtime.py tests/test_platform_runtime.py tests/test_path_codec.py tests/path-codec.test.ts tests/test_privacy.py tests/test_recording.py tests/test_runtime_installer.py
git commit -m "feat: add cross-platform Python runtime primitives"
```

### Task 4: 플랫폼별 설치 recipe와 Windows 설치기

**Files:**
- Create: `installer/runtime_platform.py`
- Create: `installer/recipes/macos-arm64.json` (기존 `installer/recipe.json` 이동)
- Create: `installer/recipes/windows-x64.json`
- Create: `installer/Install Local Meeting Support.ps1`
- Create: `installer/windows/LocalMeeting.iss`
- Modify: `installer/setup_runtime.py`
- Modify: `installer/verify_models.py`
- Modify: `installer/compatibility.json`
- Modify: `scripts/fetch_uv.py`
- Modify: `package.json` (`test:worker`를 플랫폼 독립적으로)
- Create: `scripts/run_worker_tests.mjs`
- Test: `tests/test_runtime_installer.py` (macOS 기대값은 유지하고 `python_executable()`/플랫폼별 recipe를 사용하며, POSIX symlink·권한 테스트는 Windows에서 skip)
- Test: `tests/test_release_e1_e3.py` (기존 `download_models(recipe, interactive)` 직접 호출을 `download_models(root, recipe, interactive)`로 갱신하고, `fake_run`은 `len(cmd)>=7 and cmd[2]=='--download-models'`일 때 `root=cmd[3]`, `rec_file=cmd[4]`, `out_file=cmd[5]`, `interactive=cmd[6]`, `asr_model=cmd[7] if len(cmd)>7 else None`, `model_subdir=cmd[8] if len(cmd)>8 else None`로 읽도록 갱신)
- Test: `tests/test_verify_models.py`
- Test: `tests/test_distribution.py`
- Test: `tests/install-wizard.test.ts`

**Interfaces:**
- Consumes: Task 3의 `platform_runtime`, `file_lock`, `python_executable`; Task 2의 `bundleAssetName`.
- Produces:
  - `installer/runtime_platform.py`:

```python
def platform_id() -> str: ...
def uv_asset() -> dict: ...
def uv_binary() -> str: ...
def recipe_path() -> Path: ...
def windows_build() -> int | None: ...
```

  - `installer/recipes/windows-x64.json` with `id`, `bundleVersion`, `python`, `uv`, `asrBackend`, `models`, `locks`.
  - `installer/Install Local Meeting Support.ps1` parameters `-Root`, `-DryRun`, `-AsrOnly`, `-UpdateOnly`, `-VerifyOnly`, `-Acceleration auto|cpu|gpu|npu`.

- [ ] **Step 1: recipe 선택 테스트 작성**

```python
class WindowsInstallerTests(unittest.TestCase):
    def test_windows_recipe_has_no_mlx_dependency(self):
        recipe = json.loads((ROOT / 'installer/recipes/windows-x64.json').read_text())
        self.assertEqual(recipe['id'], 'windows-x64-py311-faster-whisper-community1-r1')
        self.assertNotIn('mlxAudio', recipe)
        self.assertEqual(recipe['asrBackend'], 'faster-whisper')
        self.assertIn('asr', recipe['models'])
        self.assertIn('community', recipe['models'])

    def test_compatibility_selects_os_entry(self):
        recipe = json.loads((ROOT / 'installer/recipes/windows-x64.json').read_text())
        entry = installer.validate_compatibility(recipe, '0.25.0', os_name='windows-x64', windows_build=26100)
        self.assertEqual(entry['os'], 'windows-x64')
```

- [ ] **Step 2: Windows 설치기 dry-run 테스트 작성**

`tests/test_runtime_installer.py`에 추가:

```python
def test_windows_recipe_uses_scripts_python_and_cpu_locks(self):
    recipe = json.loads((ROOT / 'installer/recipes/windows-x64.json').read_text())
    self.assertEqual(recipe['python'], '3.11')
    self.assertTrue(recipe['locks']['asr'].endswith('.lock'))
    self.assertTrue(recipe['locks']['community'].endswith('.lock'))
    self.assertEqual(recipe['asrBackend'], 'faster-whisper')
```

Windows CI에서는 다음을 실행한다.

```powershell
powershell -ExecutionPolicy Bypass -File "installer/Install Local Meeting Support.ps1" -DryRun
```

Expected: `Verified support files and installer.` 출력, 실제 파일 변경 없음.

- [ ] **Step 3: RED 확인**

Run: `.venv/bin/python -m unittest tests.test_runtime_installer -v`
Expected: FAIL because Windows recipe/platform modules do not exist.

- [ ] **Step 4: recipe와 호환성 구현**

- 기존 `installer/recipe.json`을 `installer/recipes/macos-arm64.json`으로 이동하고, `installer/recipe.json`은 macOS 호환용으로 유지하거나 `setup_runtime`이 새 경로를 우선 사용하게 한다.
- `windows-x64.json`은 다음을 포함한다.
  - `id: "windows-x64-py311-faster-whisper-community1-r1"`
  - `python: "3.11"`
  - `asrBackend: "faster-whisper"`
  - `uv`: Windows x64 URL/SHA-256
  - `models.asr`: CPU 기본 `small`의 repo/revision/`files` 목록
  - `models.asrVariants`: `medium`, `large-v3-int8`, `large-v3-float16`, 벤더별 `onnx-whisper`의 repo/revision/`files` 목록
  - `models.community`: 기존 Community-1 repo/revision과 `files` 목록
  - `locks`: `asr: "requirements-asr-windows.lock"`, `asr-cuda: "requirements-asr-windows-cuda.lock"`, `asr-npu-intel: "requirements-asr-windows-npu-intel.lock"`, `asr-npu-amd: "requirements-asr-windows-npu-amd.lock"`, `community: "requirements-community-windows.lock"`
  - `hardwareProfiles`는 Task 5에서 정의한 CPU/NPU/GPU 프로파일과 위 lock 키를 참조한다.
  - `psutil`, `nvidia-ml-py`를 ASR lock에 포함하고, CUDA lock에는 CUDA 12용 cuBLAS/cuDNN 9 런타임을 고정한다. community lock에는 `torch`, `torchaudio`, `torchcodec`, `pyannote.audio`와 Windows FFmpeg 런타임을 고정한다.
- `compatibility.json`의 `supportedOS`에 `windows-x64`를 추가하고, 각 항목에 `os`를 명시한다. 기존 macOS 항목은 `os:"macos-arm64"`를 추가한다. `0.25.0` Windows/macOS 항목을 추가하고, Windows 항목은 `minOsBuild:19045`와 `asrVariants`별 repo/revision을 갖는다. `validate_compatibility()`가 빌드와 선택된 `asrModel` variant를 비교한다.
- `validate_compatibility(..., os_name=..., windows_build=None, asr_model=None)`는 `pluginVersion`과 `os`가 모두 일치하는 항목을 찾는다. `os`가 없는 기존 항목은 `macos-arm64`로 간주한다. Windows는 `windows_build` 또는 현재 빌드가 `minOsBuild` 이상인지 확인한다. `asr_model`이 주어지면 `resolve_model_spec()`으로 해당 variant를, 없으면 `models.asr`와 모든 `asrVariants`의 repo/revision을 검증하고, macOS의 기존 검증은 바꾸지 않는다.

- [ ] **Step 5: 설치기 구현**

`installer/runtime_platform.py`:

- `platform_id()`, `uv_asset()`, `uv_binary()`, `recipe_path()`, `windows_build()`를 제공한다. 런타임 경로와 Python 경로는 `worker/platform_runtime.py`를 재사용한다. `windows_build()`는 Windows가 아니면 `None`을 반환한다.
- `uv_asset()`는 macOS는 기존 `uv-aarch64-apple-darwin.tar.gz`, Windows는 `uv-x86_64-pc-windows-msvc.zip`을 반환한다. `uv_binary()`는 Windows `uv.exe`, macOS `uv`를 반환한다.

`installer/setup_runtime.py`:

- `installer/runtime_platform.py`에 `worker_dir()` 헬퍼를 추가해 번들에서는 `BUNDLE/support/worker`, 소스 체크아웃에서는 `BUNDLE/worker`를 선택한다. 이 모듈은 `worker_dir()`를 `sys.path` 앞에 넣고 worker의 `platform_runtime.py`를 import해 경로 함수를 재사용한다. `installer/setup_runtime.py`, `installer/hardware_probe.py`, `installer/verify_models.py`는 `runtime_platform.worker_dir()`를 사용한다.
- `main()`은 `recipe_path()`로 플랫폼별 recipe를 읽고 `validate_compatibility(..., os_name=platform_id(), windows_build=windows_build())`를 호출한다. `DEFAULT_ROOT`는 `platform_runtime.runtime_root()`를 사용한다. Windows에서는 `sys.stdout`/`sys.stderr`를 UTF-8로 재설정하고, `run()`과 모든 자식 프로세스 환경에 `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`을 추가하며 `HF_HOME=cache_root()/huggingface`를 설정한다.
- `environment(root, role, recipe, lock_key=None, asr_backend=None)`는 `recipe['locks'][lock_key or role]`을 사용하고, `locks`가 없는 레거시 recipe/테스트는 `requirements-{role}.lock`으로 폴백한다. `uv_binary()`로 `uv`/`uv.exe`를 실행하며 `python_executable(target)`을 반환한다. `update_existing()`도 같은 lock과 `python_executable(folder)`를 사용한다.
- `asr_imports`는 macOS에서만 MLX를 검사하고, Windows에서는 공통으로 `sounddevice`, `soundcard`(또는 `pyaudiowpatch`), `scipy`, `soundfile`을 검사하고, `asr_backend or recipe['asrBackend']`에 따라 `faster_whisper`, `onnxruntime` 및 벤더 EP, 또는 `whisper.cpp` 실행 파일/`pywhispercpp`를 추가로 검사한다. AMD VitisAI는 Ryzen AI Software/XRT/FlexML 런타임이 없으면 NPU를 설치하지 않고 CPU로 폴백한다. community 검사는 macOS에서만 MPS를 요구하고 Windows는 CPU/CUDA 장치 생성과 `torchcodec`/FFmpeg import를 검사한다.
- `guide_community_access()`는 Windows에서 `open_url()`을 사용하고 macOS의 기존 브라우저 열기를 유지한다.
- `resolve_model_spec(recipe, asr_model)`를 추가한다. `small`은 `models.asr`, 그 외는 `models.asrVariants[asr_model]`을 반환하고, NPU는 `hardwareProfiles[profile].modelSubdir`를 다운로드 하위 경로로 사용한다. `download_models(root, recipe, interactive, asr_model=None, model_subdir=None)`로 시그니처를 바꾸고 `--download-models <root> <recipe> <models> <interactive> [asr_model] [model_subdir]` CLI와 모든 호출부를 갱신한다. `main()`의 `setup_runtime.py --download-models` 호출에도 `root`를 전달하고, `__main__` 분기의 인자 인덱스를 새 순서에 맞춘다. `asr_model`이 없으면 `recipe.get('asrModel','small')`을 사용하며 macOS는 항상 `models.asr`를 선택한다. Windows는 `asr`을 `local_dir=root/'models'/<asr_model>`에, `community`를 `local_dir=root/'models'/'community-1'`에 `local_dir_use_symlinks=False`로 내려받고, `allow_patterns`에 `*.onnx`, `*.onnx_data`, `*.onnx.data`, `*.json`, `*.txt`, `*.model`, `*.vocab`, `*.tiktoken`, `*.bin`과 선택한 모델 스펙의 `files`를 포함한다. `model_subdir`가 있으면 패턴을 `<subdir>/<file>`로 한정하고 반환 `model` 경로는 `local_dir/<subdir>`가 되며, `modelFiles`는 그 디렉터리 기준 상대 경로로 기록한다.
- `update_existing()`는 `platform`, recipe `id`/`python`/`asrBackend`, `models`, 설치된 `profileRuntimes`의 lock digest·모델 스펙이 바뀌면 경량 업데이트를 거부하고 전체 설치를 안내한다. 반대로 `installedProfiles` 안에서의 활성 `hardwareProfile`/`asrDevice`/`asrModel`/`asrComputeType`/`diarizationDevice` 전환은 허용한다. runtime schema는 macOS `1`, Windows `2`를 각각 허용하고, `profileRuntimes`의 하드웨어 스냅숏과 `lastFallbackReason` 같은 진단 필드는 영수증 비교에서 제외한다.
- macOS는 `profileRuntimes`가 없으므로 기존 `runtime`의 `python`/`model`/`communityPython`/`communityModel`과 `requirements-{role}.lock` 비교를 유지한다.
- `update_existing()`는 현재 `installer/setup_runtime.py:229`의 `installed['runtime'] != runtime` 비교를 그대로 쓰지 않는다. `installed['profileRuntimes']`(없으면 `installed['runtime']['profileRuntimes']`)와 현재 `runtime['profileRuntimes']`를 정규화해 비교하고, 활성 `hardwareProfile`은 `installedProfiles`에 있으면 허용한다. 환경 영수증은 `runtime['profileRuntimes'][profileId]['python']`과 lock digest로 검증하고, 최상위 `runtime['python']`/`model`/`asrLock`은 비교에서 제외한다.
- `update_existing()`의 `validate_compatibility` 호출에도 `os_name=platform_id(), windows_build=windows_build()`를 전달한다. `asr_model`을 생략해 설치된 모든 `asrVariants`를 검증한다.
- `main()`의 `fcntl` 잠금은 `file_lock`으로 대체한다.
- `finish()`는 macOS에서 `local-runtime.json`을 `schemaVersion:1`로 쓰고, Windows에서는 `schemaVersion:2`와 `platform`/hardware metadata를 쓴다.
- Windows에서는 `prequantized` 전용 검사를 제거하고 선택한 `asrModel`의 `modelFiles`가 모두 있는지 검증한다. macOS의 Cohere `prequantized` 요구는 유지한다.
- `model_health(runtime)`는 `runtime`의 `asrBackend`/`asrDevice`/`asrComputeType`/`onnxProviders`/`diarizationDevice`를 `verify_models.py`에 전달하고 성공/실패를 반환한다. 설치 흐름은 CPU로 재시도한 뒤 `finish()`가 `fallbackReason`을 기록한다.
- `bundle_receipt()`와 `installation.json`에 `platform`, `asrBackend`, `asrLock`, `communityLock`, `hardwareProfile`, `hardwareTier`, `installedProfiles`, `profileRuntimes`, `asrModel`을 포함한다.

`installer/verify_models.py`:

- CLI는 `verify_models.py asr <path> --backend <backend> --device <device> --compute-type <type> --providers <p1,p2>`와 `verify_models.py community <path> --device <device>`를 받는다. `runtime_platform.worker_dir()`를 `sys.path`에 넣어 백엔드 팩토리를 import한다.
- `asr` 모드는 `worker/asr_backend.py`의 `load_asr_backend(..., backend=..., device=..., compute_type=..., providers=...)`를 사용한다. macOS 기본값은 기존 `cohere_asr_v2`/`mps` 경로를 유지하고, Windows는 `faster-whisper`/`onnx-whisper`를 지원한다.
- `community` 모드는 `--device`가 `mps`/`cuda`/`cpu` 중 무엇인지 명시하고 `pipeline.to(torch.device(device))`와 해당 장치 동기화를 수행한다. macOS 기본값은 `mps`다.
- `tests/test_verify_models.py`는 MLX/torch/onnxruntime을 가짜 모듈로 주입해 인자와 CPU 폴백을 검증한다.

`installer/Install Local Meeting Support.ps1`:

- `SUPPORT-SHA256SUMS.txt`를 `Get-FileHash`로 검증한다.
- `uv.exe python install 3.11`을 실행한다.
- `$env:PYTHONUTF8=1`, `$env:PYTHONIOENCODING='utf-8'`를 설정한 뒤 `uv.exe run --python 3.11 setup_runtime.py --root <runtime> --acceleration <auto|cpu|gpu|npu>`를 호출한다.
- `-DryRun`은 검증만 하고 종료한다. `-Acceleration`은 `auto`, `cpu`, `gpu`, `npu`만 허용하고 그 외 값은 거부한다.
- 실행 정책 우회 명령을 문서에 제공한다.

`installer/windows/LocalMeeting.iss`:

- `PrivilegesRequired=lowest`, `DefaultDirName={localappdata}\obsidian-local-meeting\runtime`, `ArchitecturesAllowed=x64`를 사용한다.
- `LocalMeetingSetup-<version>-windows-x64.exe`를 출력한다.
- 설치 후 PowerShell 설치기를 실행하고, 제거 시 녹음·모델은 기본 보존한다.

- [ ] **Step 6: 테스트 실행 스크립트 정리**

`package.json`의 `test:worker`를 `node scripts/run_worker_tests.mjs`로 바꾼다. 새 스크립트는 `process.platform==='win32'`이면 `.venv\Scripts\python.exe`, 아니면 `.venv/bin/python`을 선택한다.

- [ ] **Step 7: GREEN 확인**

Run: `.venv/bin/python -m unittest tests.test_runtime_installer tests.test_distribution -v`
Expected: PASS on macOS; Windows-specific tests use mocks.

Run on Windows CI: `.venv/Scripts/python.exe -m unittest tests.test_runtime_installer -v`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add installer scripts package.json tests/test_runtime_installer.py tests/test_distribution.py tests/test_release_e1_e3.py tests/install-wizard.test.ts
git commit -m "feat: add Windows installer recipes and PowerShell setup"
```

### Task 5: Windows 하드웨어 감지와 가속 프로파일

**Files:**
- Create: `worker/hardware.py`
- Create: `worker/npu-catalog.json`
- Create: `installer/hardware_probe.py`
- Create: `src/hardware.ts`
- Modify: `src/main.ts`
- Modify: `src/views/meeting-settings.ts`
- Modify: `src/local-runtime.ts`
- Modify: `src/orchestrator/postprocess-queue.ts`
- Modify: `installer/setup_runtime.py`
- Modify: `installer/recipes/windows-x64.json`
- Test: `tests/hardware.test.ts`
- Test: `tests/test_hardware.py`
- Test: `tests/postprocess-queue.test.ts`
- Test: `tests/test_runtime_installer.py`

**Interfaces:**
- Consumes: Task 1 `PlatformInfo`, Task 2 `discoverRuntime`, Task 4 recipe/locks.
- Produces:

```ts
export type HardwareTier='cpu'|'npu'|'gpu-cuda';
export type HardwareProfileId='cpu'|'npu-intel'|'npu-amd'|'gpu-cuda';
export type AcceleratorMode='auto'|'cpu'|'npu'|'gpu';
export interface HardwareProfile {
  platform:'windows-x64';
  osBuild:number;
  cpu:{cores:number;threads:number;ramBytes:number};
  diskFreeBytes:number;
  gpus:{vendor:string;name:string;uuid?:string;vramBytes:number|null;cuda:boolean;computeCapability?:string;driver?:string}[];
  npus:{vendor:string;name:string;tops:number|null;providers:string[];driver?:string;minDriver?:string}[];
  onnxProviders:string[];
  tier:HardwareTier;
  profileId:HardwareProfileId;
  asrDevice:'cpu'|'cuda'|'npu';
  diarizationDevice:'cpu'|'cuda';
  asrModel:'small'|'medium'|'large-v3-int8'|'large-v3-float16'|'onnx-whisper';
  concurrentGpu:boolean;
  validation?:{gpuDiarization:boolean;gpuConcurrent:boolean};
  fallbackReason?:string;
  asrComputeType?:string;
  accelerationMode?:AcceleratorMode;
  asrLock?:string;
  communityLock?:string;
  lastFallbackReason?:string;
}
export interface InstalledProfileRuntime {
  profileId:HardwareProfileId;
  hardware:HardwareProfile;
  asrBackend:string;
  asrModel:string;
  asrComputeType:string;
  asrLock:string;
  python:string;
  model:string;
  modelFiles:string[];
  communityPython:string;
  communityModel:string;
  diarizationDevice:'cpu'|'cuda';
}
export function selectHardwareProfile(
  detected:Omit<HardwareProfile,'tier'|'profileId'|'asrDevice'|'diarizationDevice'|'asrModel'|'concurrentGpu'>,
  mode?:AcceleratorMode
):HardwareProfile;
export function preferredProviders(profile:HardwareProfile):string[];
```

`src/local-runtime.ts`:

```ts
export type RuntimeMetadataPatch=Partial<Omit<LocalRuntime & LocalRuntimeMetadata,'fallbackReason'|'lastFallbackReason'>> & {fallbackReason?:string|null;lastFallbackReason?:string|null};
export function updateRuntimeMetadata(runtimeRoot:string, patch:RuntimeMetadataPatch):Promise<void>;
```

Python `worker/hardware.py`:

```python
def detect_hardware() -> dict: ...
def select_profile(detected: dict, mode: str = 'auto') -> dict: ...
def parse_nvidia_smi(text: str) -> list[dict]: ...
def parse_windows_cim(text: str) -> dict: ...
def preferred_providers(profile: dict) -> list[str]: ...
```

- [ ] **Step 1: 하드웨어 등급 테스트 작성**

```ts
test('CPU-only and unknown GPUs stay on CPU',()=>{
 const base={platform:'windows-x64' as const,osBuild:19045,cpu:{cores:8,threads:16,ramBytes:16*2**30},diskFreeBytes:100*2**30,gpus:[],npus:[],onnxProviders:[]};
 assert.deepEqual(selectHardwareProfile(base),{...base,tier:'cpu',profileId:'cpu',asrDevice:'cpu',diarizationDevice:'cpu',asrModel:'small',concurrentGpu:false});
 const amd={...base,gpus:[{vendor:'AMD',name:'Radeon',vramBytes:8*2**30,cuda:false}]};
 assert.equal(selectHardwareProfile(amd).tier,'cpu');
 const lowRam={...base,cpu:{cores:8,threads:16,ramBytes:8*2**30}};
 assert.equal(selectHardwareProfile(lowRam).tier,'cpu');
 assert.match(selectHardwareProfile(lowRam).fallbackReason!,/RAM/);
 const lowCpu={...base,cpu:{cores:2,threads:4,ramBytes:16*2**30}};
 assert.match(selectHardwareProfile(lowCpu).fallbackReason!,/CPU/);
 const lowDisk={...base,diskFreeBytes:8*2**30};
 assert.match(selectHardwareProfile(lowDisk).fallbackReason!,/disk/);
});

test('NVIDIA VRAM and compute capability select ASR and diarization devices',()=>{
 const base={platform:'windows-x64' as const,osBuild:22631,cpu:{cores:8,threads:16,ramBytes:32*2**30},diskFreeBytes:100*2**30,npus:[],onnxProviders:[],validation:{gpuDiarization:false,gpuConcurrent:false}};
 const gpu=(vramGb:number,computeCapability='8.9')=>({...base,gpus:[{vendor:'NVIDIA',name:'RTX',vramBytes:vramGb*2**30,cuda:true,computeCapability}]});
 assert.equal(selectHardwareProfile(gpu(2)).tier,'cpu');
 assert.equal(selectHardwareProfile(gpu(6,'6.1')).tier,'cpu');
 assert.deepEqual(selectHardwareProfile(gpu(4)),{...gpu(4),tier:'gpu-cuda',profileId:'gpu-cuda',asrDevice:'cuda',diarizationDevice:'cpu',asrModel:'small',concurrentGpu:false});
 assert.equal(selectHardwareProfile(gpu(6)).asrModel,'large-v3-int8');
 assert.equal(selectHardwareProfile(gpu(6)).diarizationDevice,'cpu');
 assert.equal(selectHardwareProfile(gpu(8)).asrModel,'large-v3-int8');
 assert.equal(selectHardwareProfile(gpu(8)).diarizationDevice,'cpu');
 assert.equal(selectHardwareProfile(gpu(12)).asrModel,'large-v3-float16');
 assert.equal(selectHardwareProfile(gpu(12)).diarizationDevice,'cpu');
 assert.equal(selectHardwareProfile(gpu(12)).concurrentGpu,false);
 assert.equal(selectHardwareProfile(gpu(16)).diarizationDevice,'cpu');
 assert.equal(selectHardwareProfile(gpu(16)).concurrentGpu,false);
 const validated={...gpu(16),validation:{gpuDiarization:true,gpuConcurrent:true}};
 assert.equal(selectHardwareProfile(validated).diarizationDevice,'cuda');
 assert.equal(selectHardwareProfile(validated).concurrentGpu,true);
 const diarizationValidated={...gpu(12),validation:{gpuDiarization:true,gpuConcurrent:false}};
 assert.equal(selectHardwareProfile(diarizationValidated).diarizationDevice,'cuda');
 assert.equal(selectHardwareProfile(diarizationValidated).concurrentGpu,false);
 const forced=selectHardwareProfile(gpu(2),'gpu');
 assert.equal(forced.tier,'cpu');
 assert.match(forced.fallbackReason!,/VRAM/);
});

test('NPU requires x64 Intel/AMD, Windows 11 24H2, 40 TOPS and a matching provider',()=>{
 const base={platform:'windows-x64' as const,osBuild:26100,cpu:{cores:8,threads:16,ramBytes:16*2**30},diskFreeBytes:100*2**30,gpus:[],onnxProviders:[]};
 const intel={vendor:'Intel',name:'AI Boost',tops:45,providers:['OpenVINOExecutionProvider'],driver:'31.0.100.0',minDriver:'30.0.0.0'};
 const amd={vendor:'AMD',name:'Ryzen AI',tops:50,providers:['VitisAIExecutionProvider'],driver:'32.0.203.280',minDriver:'32.0.203.280'};
 for(const [npu,provider] of [[intel,'OpenVINOExecutionProvider'],[amd,'VitisAIExecutionProvider']] as const){
  const profile=selectHardwareProfile({...base,npus:[npu],onnxProviders:[provider]});
  assert.equal(profile.tier,'npu');
  assert.equal(profile.profileId,npu.vendor==='Intel'?'npu-intel':'npu-amd');
  assert.equal(profile.asrDevice,'npu');
  assert.equal(profile.asrModel,'onnx-whisper');
  assert.equal(profile.diarizationDevice,'cpu');
  assert.equal(profile.concurrentGpu,false);
 }
 const qualcomm={vendor:'Qualcomm',name:'Hexagon',tops:45,providers:['QNNExecutionProvider']};
 assert.equal(selectHardwareProfile({...base,npus:[qualcomm],onnxProviders:['QNNExecutionProvider']}).tier,'cpu');
 assert.equal(selectHardwareProfile({...base,osBuild:22631,npus:[intel],onnxProviders:['OpenVINOExecutionProvider']}).tier,'cpu');
 assert.equal(selectHardwareProfile({...base,npus:[{...intel,tops:null}],onnxProviders:['OpenVINOExecutionProvider']}).tier,'cpu');
 assert.equal(selectHardwareProfile({...base,npus:[intel],onnxProviders:[]}).tier,'cpu');
});

test('auto prefers a supported NVIDIA GPU over NPU and allows explicit NPU',()=>{
 const detected={platform:'windows-x64' as const,osBuild:26100,cpu:{cores:8,threads:16,ramBytes:32*2**30},diskFreeBytes:100*2**30,gpus:[{vendor:'NVIDIA',name:'RTX',vramBytes:8*2**30,cuda:true,computeCapability:'8.9'}],npus:[{vendor:'Intel',name:'AI Boost',tops:45,providers:['OpenVINOExecutionProvider'],driver:'31.0.100.0',minDriver:'30.0.0.0'}],onnxProviders:['OpenVINOExecutionProvider']};
 assert.equal(selectHardwareProfile(detected).tier,'gpu-cuda');
 assert.equal(selectHardwareProfile(detected,'npu').tier,'npu');
});
```

- [ ] **Step 2: 감지 파서 테스트 작성**

```python
class HardwareProbeTests(unittest.TestCase):
    def test_nvidia_smi_vram_is_parsed_without_adapter_ram_limit(self):
        rows=parse_nvidia_smi('NVIDIA GeForce RTX 4060, GPU-uuid, 8192, 551.86, 8.9\n')
        self.assertEqual(rows,[{'vendor':'NVIDIA','name':'NVIDIA GeForce RTX 4060','uuid':'GPU-uuid','vramBytes':8192*1024*1024,'cuda':True,'driver':'551.86','computeCapability':'8.9'}])

    def test_unknown_vram_or_old_compute_capability_falls_back_to_cpu(self):
        base={'platform':'windows-x64','osBuild':22631,'cpu':{'cores':8,'threads':16,'ramBytes':16*2**30},'diskFreeBytes':100*2**30,'npus':[],'onnxProviders':[]}
        unknown={**base,'gpus':[{'vendor':'NVIDIA','name':'Unknown','vramBytes':None,'cuda':True,'computeCapability':'8.9'}]}
        self.assertEqual(select_profile(unknown)['tier'],'cpu')
        old={**base,'gpus':[{'vendor':'NVIDIA','name':'GTX 1060','vramBytes':6*2**30,'cuda':True,'computeCapability':'6.1'}]}
        self.assertEqual(select_profile(old)['tier'],'cpu')

    def test_qualcomm_npu_is_not_selected_on_x64(self):
        detected={'platform':'windows-x64','osBuild':26100,'cpu':{'cores':8,'threads':16,'ramBytes':16*2**30},'diskFreeBytes':100*2**30,'gpus':[],'npus':[{'vendor':'Qualcomm','name':'Hexagon','tops':45,'providers':['QNNExecutionProvider']}],'onnxProviders':['QNNExecutionProvider']}
        self.assertEqual(select_profile(detected)['tier'],'cpu')
```

- [ ] **Step 3: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/hardware.test.ts`
Expected: FAIL because `src/hardware.ts` does not exist.

Run: `.venv/bin/python -m unittest tests.test_hardware -v`
Expected: FAIL because `worker/hardware.py` does not exist.

- [ ] **Step 4: 하드웨어 감지 구현**

`worker/hardware.py`:

- `detect_hardware()`는 Windows x64에서만 `platform:'windows-x64'`를 반환한다. PowerShell 호출은 `shell=False`로 실행하고 `[Console]::OutputEncoding=[Text.Encoding]::UTF8`을 설정한 뒤 `encoding='utf-8'`로 JSON을 읽는다. CPU 코어/스레드와 RAM은 `psutil`을 우선 사용하고, 없으면 `Get-CimInstance Win32_Processor`/`Win32_ComputerSystem` JSON으로 읽는다. OS 빌드는 `sys.getwindowsversion().build` 또는 CIM으로 읽고, `diskFreeBytes`는 `root=runtime_root()`를 만든 뒤 `shutil.disk_usage(root if root.exists() else Path(root.anchor)).free`로 채운다.
- NVIDIA GPU는 `nvidia-smi --query-gpu=name,uuid,memory.total,driver_version,compute_cap --format=csv,noheader,nounits`를 `shell=False`와 타임아웃으로 실행한다. `parse_nvidia_smi`는 `csv.reader(skipinitialspace=True)`로 따옴표·쉼표를 처리하고 VRAM을 MB에서 바이트로 변환하며 `N/A`는 `None`으로 둔다. 실패하면 `cuda:false`로 둔다. 구형 `nvidia-smi`가 `compute_cap`을 거부하면 해당 필드 없이 재시도하고, CC를 확인할 수 없으면 자동 GPU를 켜지 않는다.
- 런타임에서는 `nvidia-ml-py`(NVML)로 VRAM과 CUDA Compute Capability를 다시 읽을 수 있으면 보강한다. `AdapterRAM`은 표시용으로만 쓰고 등급 판정에는 쓰지 않는다.
- NPU는 `Get-CimInstance Win32_PnPEntity`의 장치 ID/이름을 `Path(__file__).with_name('npu-catalog.json')`과 대조한다. 카탈로그에는 검증된 `vendor`/`devicePattern`/`tops`/`provider`/`minDriver`/`modelVariant`/`cacheKey`만 넣고, WMI의 임의 TOPS 값은 신뢰하지 않는다. NPU 드라이버는 `Win32_PnPSignedDriver`에서 읽어 `driver`에 기록한다. `modelVariant`/`cacheKey`가 현재 드라이버·모델과 다르면 자동 NPU를 켜지 않는다.
- `onnxruntime.get_available_providers()`는 선택적으로 호출한다. `OpenVINOExecutionProvider`, `VitisAIExecutionProvider`를 인식하고 `QNNExecutionProvider`는 x64 자동 선택에서 제외한다. provider가 없어도 예외를 던지지 않는다.
- `installer/hardware_probe.py`는 `runtime_platform.worker_dir()`를 `sys.path`에 넣어 `worker/hardware.py`를 재사용한다. 설치 전에는 표준 라이브러리와 `nvidia-smi`/PowerShell만 사용해 `hardware.json`을 쓴다. `validation`은 `installer/recipes/windows-x64.json`의 `validation` 값을 복사하고, 기본값은 `{gpuDiarization:false,gpuConcurrent:false}`다. `hardware.json`의 `candidates`에는 항상 `cpu`, NVIDIA 하드웨어의 VRAM 4GB 이상과 CC 7.0 이상이 모두 확인되면 `gpu-cuda`를 넣는다. `nvidia-smi` 실패·VRAM/CC 미확인은 GPU 후보에서 제외한다. Intel/AMD NPU·40+ TOPS·build 26100+·카탈로그 최소 드라이버가 확인되면 `npu-intel`/`npu-amd`를 넣는다. 드라이버를 확인할 수 없으면 NPU 후보에서 제외한다. provider는 설치 후에만 확정하므로 후보 단계에서는 `select_profile()`을 호출하지 않는다. `--python <env python>`이 주어지면 그 환경에서 provider 목록을 조회해 보강하고, `--root`로 설치 드라이브 여유 공간을 계산하며 `--output`으로 출력 경로를 받는다.
- `select_profile(detected, mode)`는 다음을 구현한다.
  - `mode='cpu'`는 항상 CPU. 모든 결과는 recipe와 같은 `profileId`(`cpu`/`gpu-cuda`/`npu-intel`/`npu-amd`)를 포함한다.
  - `mode='gpu'`는 NVIDIA CUDA, Compute Capability 7.0+, VRAM 4GB 이상, CPU 4코어/8스레드, RAM 16GB, 여유 디스크 16GB 이상일 때만 GPU. 여러 NVIDIA GPU가 있으면 지원되는 가장 높은 VRAM 등급을 선택하고, 아니면 `fallbackReason`과 함께 CPU.
  - `mode='npu'`는 Windows build 26100+, Intel/AMD, 40+ TOPS, 벤더에 맞는 provider, 카탈로그의 `minDriver`를 만족하는 드라이버, CPU 4코어/8스레드, RAM 16GB, 여유 디스크 14GB가 있을 때만 NPU. Qualcomm은 x64에서 제외하고, 아니면 CPU.
  - `mode='auto'`는 지원 NVIDIA GPU → 지원 NPU → CPU 순으로 선택한다. AMD/Intel GPU와 Qualcomm NPU는 CPU로 둔다.
  - GPU VRAM 4GB는 `small` + CPU diarization, 6GB는 `large-v3-int8` + CPU diarization, 8GB는 `large-v3-int8` + CPU diarization, 12GB는 `large-v3-float16`, 16GB 이상은 `large-v3-float16`을 선택한다. 12GB의 CUDA diarization은 `validation.gpuDiarization===true`일 때만, 16GB의 `concurrentGpu=true`는 `validation.gpuConcurrent===true`일 때만 켠다. 기본값은 false다.
  - GPU의 `concurrentGpu`는 16GB 미만이거나 `validation.gpuConcurrent`가 false면 항상 false다. CPU/NPU는 `concurrentGpu=false`이며, 후처리 동시성은 아래 RAM 규칙으로 결정한다.
  - CPU는 `small` int8을 기본으로 한다. `medium`은 벤치마크 통과 후 별도 프로파일로만 추가한다.
  - CPU는 4코어/8스레드·RAM 16GB·여유 디스크 12GB를 기준으로 `fallbackReason`에 `CPU`/`RAM`/`disk` 경고를 남긴다. CPU 최소 미달은 더 낮출 프로파일이 없으므로 설치기가 경고하고, 디스크 부족은 다운로드를 시작하지 않는다.

`src/hardware.ts`:

- 같은 타입과 `selectHardwareProfile()` 순수 함수를 제공한다. Python과 같은 경계값·폴백 이유를 사용한다.
- `preferredProviders(profile)`는 `onnxProviders` 전체 목록 순서에 의존하지 않고 `profileId`와 `npus[0].providers`로 NPU `[벤더 NPU EP, CPUExecutionProvider]`, GPU `[CUDAExecutionProvider, CPUExecutionProvider]`, CPU `[CPUExecutionProvider]`를 반환한다. `main.ts`의 프로파일 전환과 `setup_runtime.py`가 같은 순서를 사용한다.
- `main.ts`는 `local-runtime.json`/`hardware.json`을 읽어 `hardwareProfile`을 보관한다. `diarizationAvailable=false`면 `diarizationEnabled`를 false로 강제하고 화자 분석 UI에 설치기 재실행 안내를 표시한다. Windows에서만 `resolvePostprocessPolicy`에 하드웨어 프로파일을 전달하고, 읽지 못하면 `{tier:'cpu',concurrentGpu:false}`를 전달한다. macOS 호출은 기존 두 인자를 유지한다.
- 설정에서 가속 모드를 바꾸면 `selectHardwareProfile(detected, mode)`로 후보를 계산하고 `updateRuntimeMetadata()`로 활성 프로파일과 `accelerationMode`를 저장하고 `fallbackReason:null`, `lastFallbackReason:null`로 이전 폴백 표시를 지운다. 후보 `profileId`가 `profileRuntimes`에 있으면 `hardwareProfile`/`hardwareTier`/`hardware`/`asrDevice`/`diarizationDevice`/`asrBackend`/`asrModel`/`asrComputeType`/`asrLock`/`onnxProviders`/`python`/`model`/`modelFiles`/`communityPython`/`communityModel`/`diarizationAvailable`을 해당 항목으로 교체한다. `hardwareTier`는 `hardware.tier`로, `onnxProviders`는 `preferredProviders(hardware)`로 계산한다. `diarizationAvailable`은 선택한 `profileRuntimes[profileId]`의 `communityPython`/`communityModel`이 모두 있을 때만 true로 계산한다. 없으면 설치기 재실행 안내만 하고 활성 런타임은 바꾸지 않는다.
- `local-runtime.ts`에 `readHardwareProfile(runtimeRoot)`를 추가한다. `local-runtime.json`의 `profileRuntimes[hardwareProfile]`를 우선 사용하고, 없으면 `hardware`와 `hardwareProfile`/`hardwareTier`/`asrDevice`/`diarizationDevice`/`asrModel`/`asrComputeType`/`asrLock`/`communityLock`/`onnxProviders`/`accelerationMode`/`fallbackReason`/`lastFallbackReason`으로 `HardwareProfile`을 복원한다. `hardwareProfile`이 `installedProfiles`에 없거나 `profileRuntimes`의 `profileId`가 다르면 `null`을 반환한다. `lastFallbackReason`이 있으면 `concurrentGpu=false`로 낮춘다. 복원할 수 없으면 `null`을 반환하고 호출부가 CPU 폴백을 사용한다.
- `orchestrator/postprocess-queue.ts`의 `resolvePostprocessPolicy(mode,totalMemoryBytes,hardware?:Pick<HardwareProfile,'tier'|'concurrentGpu'>)`는 다음을 구현한다.
  - `hardware`가 없으면 기존 macOS 24GB 임계값을 그대로 사용한다.
  - Windows CPU/NPU는 RAM 32GB 이상에서 `concurrent`, 미만에서 `defer`를 반환한다.
  - Windows GPU는 `hardware.concurrentGpu`가 true일 때만 `concurrent`, 아니면 `defer`를 반환한다.
  - 사용자가 명시한 `concurrent`/`defer`는 하드웨어와 무관하게 그대로 따른다.
- `tests/postprocess-queue.test.ts`에 Windows CPU/NPU 32GB 경계, GPU 16GB 미만 `defer`, GPU 16GB `concurrent`, macOS 기존 24GB 동작을 추가한다.

- [ ] **Step 5: 설정 UI와 설치기 분기 구현**

`meeting-settings.ts`에 `가속` 그룹을 추가한다.

- 감지된 OS 빌드, CPU/RAM, GPU/VRAM/Compute Capability, NPU/TOPS/provider와 선택된 등급을 표시한다.
- `가속 모드` 드롭다운: `자동(권장)`, `CPU만`, `NVIDIA GPU`, `NPU(지원 시)`. `installedProfiles`에 없는 항목은 비활성화하고 설치기 재실행 안내를 표시한다.
- 등급별 예상 ASR 모델, 화자 분석 장치, 동시 처리 여부를 표시한다.
- `postprocessConcurrency=auto` 설명은 Windows CPU/NPU는 RAM 32GB, GPU는 16GB 이상을 기준으로 표시하고 macOS의 기존 24GB 문구는 바꾸지 않는다.
- Qualcomm x64 NPU는 “현재 x64 미지원”으로 표시하고, AMD/Intel GPU는 “CUDA 가속 대상 아님”으로 표시한다.
- 최소 사양 미달 시 경고를 표시하고 CPU로 저장한다. 설정 변경은 `selectHardwareProfile(detected, mode)`로 미리 계산하고, 선택한 `profileId`가 설치되지 않았으면 저장하지 않는다.

`installer/recipes/windows-x64.json`에 `hardwareProfiles`와 lock 키를 추가한다.

- `locks`: `asr`, `asr-cuda`, `asr-npu-intel`, `asr-npu-amd`, `community`를 각각 별도 파일로 둔다.
- `cpu`: `asrBackend=faster-whisper`, `asrModel=small`, `computeType=int8`, `diarizationDevice=cpu`, `minCpuCores=4`, `minCpuThreads=8`, `minRamGb=16`, `minDiskGb=12`, `locks.asr='asr'`.
- `gpu-cuda`: `minComputeCapability='7.0'`, `minCpuCores=4`, `minCpuThreads=8`, `minRamGb=16`, `minDiskGb=16`, `locks.asr='asr-cuda'`와 `vramProfiles` 배열을 둔다.
  - `{minVramMb:4000, asrModel:'small', computeType:'int8_float16', diarizationDevice:'cpu', concurrentGpu:false}`
  - `{minVramMb:6000, asrModel:'large-v3-int8', computeType:'int8_float16', diarizationDevice:'cpu', concurrentGpu:false}`
  - `{minVramMb:8000, asrModel:'large-v3-int8', computeType:'int8_float16', diarizationDevice:'cpu', concurrentGpu:false}`
  - `{minVramMb:12000, asrModel:'large-v3-float16', computeType:'float16', diarizationDevice:'cpu', concurrentGpu:false}`
  - `{minVramMb:16000, asrModel:'large-v3-float16', computeType:'float16', diarizationDevice:'cpu', concurrentGpu:false}`
- `validation`은 `{gpuDiarization:false, gpuConcurrent:false}`로 시작한다. Task 10의 긴 오디오·결합 피크 E2E를 통과한 빌드에서만 각각 true로 바꾸고, `hardware.json`과 `local-runtime.json`에 복사한다.
- `npu-intel`/`npu-amd`: `asrBackend=onnx-whisper`, `asrModel=onnx-whisper`, `modelSubdir=intel|amd`, `computeType=int8|bf16`, `diarizationDevice=cpu`, `minNpuTops=40`, `minOsBuild=26100`, `minCpuCores=4`, `minCpuThreads=8`, `minRamGb=16`, `minDiskGb=14`, `fallback=cpu`, 각각 `locks.asr='asr-npu-intel'|'asr-npu-amd'`.
- `models.asr`는 CPU `small`을 기본으로 하고, `models.asrVariants`에 `medium`, `large-v3-int8`, `large-v3-float16`, 벤더별 `onnx-whisper`의 repo/revision/`files`를 둔다. NPU 모델 변환·양자화·컴파일은 사용자 설치기에서 수행하지 않고 검증된 ONNX/EPContext/컴파일 캐시를 배포한다. `hardwareProfiles[profile].asrModel`이 variant를 선택한다.
- `asr-cuda` lock은 faster-whisper/CTranslate2와 함께 CUDA 12용 cuBLAS/cuDNN 9 런타임을 고정한다. `asr_windows.py`는 모델 로드 전에 해당 DLL 디렉터리를 `os.add_dll_directory()`로 등록하고, `get_supported_compute_types('cuda')`와 실제 모델 로드로 조합을 검증한다.
- PyPI에 없는 벤더 EP wheel은 `installer/wheels/windows-x64/`에 SHA-256과 함께 고정한다. recipe의 `wheelSets`가 lock 키별 wheel 파일명을 나열하고, `environment(..., lock_key)`는 해당 lock의 wheel만 `--no-deps --no-index`로 설치한다. macOS의 기존 `installer/wheels` MLX wheel 경로는 유지한다.

`installer/setup_runtime.py`:

- `hardware_probe.py`를 실행해 1차 `hardware.json`의 `candidates`를 읽고 후보를 고른다. `auto`는 `gpu-cuda` → `npu-intel`/`npu-amd` → `cpu`, `gpu`/`npu` 강제는 해당 후보, `cpu`는 CPU만 선택한다. 선택 후보와 CPU만 설치하고 모든 후보를 함께 설치하지 않는다. `shutil.disk_usage(root).free`가 선택 프로파일의 `minDiskGb`보다 작으면 다운로드 전에 이유를 표시하고, GPU/NPU는 CPU로 낮춘다. CPU 최소 디스크도 부족하면 설치를 중단한다. CPU 폴백 환경과 `small` 모델은 항상 설치한다.
- `environment(root, role, recipe, lock_key=None, asr_backend=None)`는 `recipe['locks'][lock_key or role]`을 사용하고, `uv_binary()`로 `uv`/`uv.exe`를 실행한다. GPU는 `asr_backend='faster-whisper'`, NPU는 `asr_backend='onnx-whisper'`를 전달한다. GPU/NPU 환경은 lock digest가 다르므로 별도 폴더에 설치된다.
- GPU/NPU 환경을 설치한 뒤 `hardware_probe.py --python <env python>`으로 provider를 다시 조사하고 `select_profile()`을 실행한다. 선택한 `asrModel`로 `validate_compatibility(..., asr_model=...)`를 다시 호출한다. 선택된 `profileId`가 이번에 설치한 후보(`cpu` + 선택 후보)에 없으면 추가 다운로드를 하지 않고 CPU 프로파일과 `fallbackReason`을 사용한다.
- `download_models(root, recipe, interactive, asr_model, model_subdir=None)`를 사용해 선택한 ASR 모델과 CPU `small` 폴백만 내려받는다. NPU는 `model_subdir=intel|amd`를 전달하고, Windows는 ASR을 `local_dir=root/'models'/<asr_model>`에, Community-1을 `local_dir=root/'models'/'community-1'`에 `local_dir_use_symlinks=False`로 내려받는다.
- `local-runtime.json`에 `schemaVersion:2`, `platform:'windows-x64'`, `hardware`(활성 `HardwareProfile`), `hardwareProfile`(활성 `profileId`), `hardwareTier`, `installedProfiles`, `profileRuntimes`(프로파일별 `hardware`/`asrBackend`/`asrModel`/`asrComputeType`/`asrLock`/`python`/`model`/`modelFiles`/`communityPython`/`communityModel`/`diarizationDevice`), `diarizationAvailable`, `asrDevice`, `diarizationDevice`, `asrModel`, `asrComputeType`, `asrLock`, `communityLock`, `onnxProviders`, `accelerationMode`, `fallbackReason`, `modelFiles`를 기록한다. `onnxProviders`는 감지된 전체 목록이 아니라 NPU `[벤더 NPU EP, CPUExecutionProvider]`, GPU `[CUDAExecutionProvider, CPUExecutionProvider]`, CPU `[CPUExecutionProvider]` 순서의 선호 목록으로 기록한다. macOS는 기존 `schemaVersion:1`을 유지한다.
- `model_health(runtime)`는 선택된 백엔드·장치로 1회 추론하고 실패를 보고한다. ASR 실패는 CPU로 재시도하고 CPU 재시도도 실패하면 설치를 중단한다. community 실패는 대화형 설치에서 `asr-only` 선택지를 제공한다. 비대화형은 `--asr-only`가 없으면 실패하고, 사용자가 `asr-only`를 선택한 경우에만 `communityPython=''`/`communityModel=''`와 `diarizationAvailable=false`로 기록하고 모든 `profileRuntimes`의 community 경로를 비운다. 설치 흐름은 CPU로 재시도한 뒤 `runtime['asrDevice']='cpu'`, `runtime['diarizationDevice']='cpu'`, `runtime['asrComputeType']='int8'`, `runtime['hardware']['concurrentGpu']=False`, `runtime['fallbackReason']`을 설정한다. NPU/GPU 폴백은 `hardwareProfile='cpu'`, `hardwareTier='cpu'`, `asrBackend='faster-whisper'`, `asrModel='small'`, `asrLock='asr'`, `python=profileRuntimes['cpu'].python`, `model=profileRuntimes['cpu'].model`, `modelFiles=profileRuntimes['cpu'].modelFiles`, `communityPython=profileRuntimes['cpu'].communityPython`, `communityModel=profileRuntimes['cpu'].communityModel`, `hardware=profileRuntimes['cpu'].hardware`, `onnxProviders=['CPUExecutionProvider']`도 설정한다. `profileRuntimes`와 감지된 GPU/NPU 정보는 보존해 설정에서 재설치 안내를 할 수 있게 한다. `finish()`가 이를 `local-runtime.json`에 기록한다.
- NPU/GPU 프로파일을 선택했어도 CPU 폴백 환경과 모델을 함께 설치한다. GPU는 같은 CTranslate2 모델의 CPU int8 재시도를 우선하고, NPU는 별도 `faster-whisper small` CPU 모델을 사용한다. CPU `small`과 같은 variant면 중복 다운로드하지 않는다.

- [ ] **Step 6: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/hardware.test.ts tests/postprocess-queue.test.ts`
Expected: PASS.

Run: `.venv/bin/python -m unittest tests.test_hardware tests.test_runtime_installer -v`
Expected: PASS on macOS with mocked Windows hardware.

Run on Windows CI: `.venv/Scripts/python.exe -m unittest tests.test_hardware tests.test_runtime_installer -v`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add worker/hardware.py worker/npu-catalog.json installer/hardware_probe.py src/hardware.ts src/main.ts src/views/meeting-settings.ts src/local-runtime.ts src/orchestrator/postprocess-queue.ts installer/setup_runtime.py installer/recipes/windows-x64.json tests/hardware.test.ts tests/test_hardware.py tests/postprocess-queue.test.ts tests/test_runtime_installer.py
git commit -m "feat: detect Windows hardware and select acceleration profile"
```

### Task 6: Windows 패키징·CI·서명

**Files:**
- Modify: `scripts/package_distribution.py`
- Modify: `scripts/fetch_uv.py`
- Modify: `scripts/build_native.sh` (macOS 전용 유지)
- Create: `scripts/build_windows.ps1`
- Create: `scripts/run_python.mjs`
- Create: `.github/workflows/windows-ci.yml`
- Modify: `scripts/verify_release.py`
- Modify: `package.json`
- Modify: `.github/workflows/release.yml`
- Test: `tests/test_distribution.py`
- Test: `tests/test_release_e1_e3.py` (플랫폼별 자산 검증 추가)

**Interfaces:**
- Consumes: Task 4의 recipe, Task 5의 하드웨어 프로파일, Task 2의 자산 이름.
- Produces:
  - `package_distribution.package(output, images=False, platform_id=None)`
  - `package_distribution.bundle_manifest(version, archive, recipe, platform_id='macos-arm64')`
  - `scripts/fetch_uv.py --platform macos-arm64|windows-x64`
  - Windows 자산 `local-meeting-support-<version>-windows-x64.zip`, `local-meeting-update-<version>-windows-x64.zip`, `LocalMeetingSetup-<version>-windows-x64.exe`, `asr-diarization-bundle-windows-x64.json`.

- [ ] **Step 1: Windows 패키지 테스트 작성**

```python
from types import SimpleNamespace

def test_windows_package_has_no_macos_assets(self):
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / 'uv.exe').write_bytes(b'uv')
        fetcher=SimpleNamespace(fetch=lambda: Path(tmp) / 'uv.exe')
        with unittest.mock.patch.object(package_distribution, 'load_fetcher', return_value=fetcher):
            result = package_distribution.package(Path(tmp), images=False, platform_id='windows-x64')
        version=json.loads((package_distribution.ROOT / 'manifest.json').read_text())['version']
        self.assertEqual(result['platform'], 'windows-x64')
        names = set(p.name for p in Path(tmp).iterdir())
        self.assertIn(f'local-meeting-support-{version}-windows-x64.zip', names)
        self.assertIn(f'local-meeting-update-{version}-windows-x64.zip', names)
        self.assertIn('asr-diarization-bundle-windows-x64.json', names)
        self.assertFalse(any(name.endswith('.dmg') for name in names))
        with zipfile.ZipFile(Path(tmp) / f'local-meeting-support-{version}-windows-x64.zip') as z:
            self.assertIn('installer/Install Local Meeting Support.ps1', z.namelist())
            self.assertFalse(any(name.endswith('.command') for name in z.namelist()))
```

- [ ] **Step 2: RED 확인**

Run: `.venv/bin/python -m unittest tests.test_distribution -v`
Expected: FAIL because `platform_id` and Windows assets do not exist.

- [ ] **Step 3: 패키지 구현**

`scripts/package_distribution.py`:

- `platform_id` 인자를 추가하고 기본값은 현재 OS로 한다. `package()` 내부의 recipe 읽기를 `installer/recipes/<platform_id>.json`으로 바꾸고, macOS는 기존 `installer/recipe.json`을 호환 경로로 유지한다.
- `BUNDLE_INSTALL_LOCATION`을 플랫폼별 상수로 바꾼다.
- `allowed_native`는 macOS에서만 검사하고, Windows는 빈 집합을 허용한다.
- `package()` 내부의 `support` 복사 코드는 `worker/hardware.py`, `worker/npu-catalog.json`, `worker/asr_onnx.py` 등 새 파일을 포함한다. `native`는 macOS에서만 복사하고 Windows는 제외한다.
- `installer` 복사 시 macOS는 `.command`와 기존 MLX wheel, Windows는 `.ps1`, `installer/windows/*`, `installer/hardware_probe.py`, `installer/recipes/windows-x64.json`, Windows lock과 `installer/wheels/windows-x64/*`만 포함한다. Windows에서는 macOS `recipe.json`·MLX lock/wheel을 제외한다.
- `fetch_uv.py --platform`으로 플랫폼별 `uv`를 가져오고, Windows에서는 `uv.exe` 이름으로 복사한다. `load_fetcher(name,path)` 헬퍼로 로더를 분리해 테스트에서 네트워크 fetch를 mock한다.
- Windows는 `fetch_mlx_audio_wheel`을 호출하지 않는다.
- `installer_image()`는 macOS에서만 호출한다. Windows는 `iscc`가 있으면 EXE를 만들고, 없으면 `images=False`에서만 성공한다.
- `asr-diarization-bundle-windows-x64.json`을 생성한다. `bundle_manifest(..., platform_id)`는 `platform`, `installLocation`, `models.asr`/`models.asrVariants`/`models.diarization`을 포함하고 macOS 기본 호출은 기존 스키마를 유지한다.

`scripts/run_python.mjs`와 `package.json`:

- `package:distribution`을 `node scripts/run_python.mjs scripts/package_distribution.py --output dist/distribution`으로 바꾼다. `run_python.mjs`는 Windows에서 `python`/`py`/`python3`, macOS에서 `python3`/`python` 순으로 시스템 Python을 찾는다.
- `test:worker`는 Task 4의 `scripts/run_worker_tests.mjs`를 사용한다.

`scripts/verify_release.py`:

- `start_new_session`/`os.killpg`는 POSIX에서만 사용하고, Windows에서는 `taskkill /T` 또는 `src/platform-process.ts`와 같은 프로세스 트리 종료를 사용한다.

`scripts/fetch_uv.py`:

- `--platform`을 추가하고 macOS는 기존 tar.gz, Windows는 `uv-x86_64-pc-windows-msvc.zip`의 `uv.exe`를 검증·추출한다.

- [ ] **Step 4: CI 구현**

.github/workflows/windows-ci.yml`:

- `windows-latest`, Node 22, Python 3.11.
- `npm ci`, `python -m venv .venv`, `.venv\Scripts\python.exe -m pip install numpy scipy sounddevice soundfile`, `npm run lint:community`, `npm run build`, `npm test`, `.venv\Scripts\python.exe -m unittest discover -s tests -p 'test_*.py'`, `npm run package:distribution -- --platform windows-x64`.
- Python 테스트는 `numpy scipy sounddevice soundfile`만 설치하고, Windows 전용 모델 테스트는 mock을 사용한다.
- 기존 TS 테스트는 `platformFor('macos-arm64', home)`를 명시해 macOS 기대값을 Windows에서도 검증한다. POSIX 실행 비트·symlink·ACL 테스트는 `process.platform`/`sys.platform`으로 skip하고 Windows 전용 테스트를 별도로 실행한다. macOS에서만 의미 있는 DMG/MLX 통합 테스트는 Windows에서 skip한다.
- `tests/test_runtime_installer.py`는 `installer.python_executable(target)`으로 환경 경로를 만들고, recipe는 `installer/recipes/macos-arm64.json`을 명시해 Windows에서도 macOS 설치 로직을 검증한다.

`.github/workflows/release.yml`:

- `build-macos`와 `build-windows` job으로 분리하고 각각 `actions/upload-artifact`를 사용한다.
- `release` job은 두 artifact를 내려받아 `gh release create`에 macOS/Windows 자산을 모두 첨부한다.
- 개발/수동 빌드는 Authenticode secrets가 없으면 미서명 개발 빌드로 표시한다. **태그가 붙은 정식 릴리스**는 `signtool sign /fd SHA256 /tr <timestamp> /td SHA256` 서명과 `signtool verify /pa`가 성공해야 하며, secrets가 없거나 서명 검증이 실패하면 릴리스를 실패시킨다.

- [ ] **Step 5: GREEN 확인**

Run: `.venv/bin/python -m unittest tests.test_distribution -v`
Expected: PASS.

Run on Windows CI: `npm run package:distribution -- --platform windows-x64`
Expected: ZIP/EXE/manifest 생성, `.dmg`/`.command` 없음.

- [ ] **Step 6: Commit**

```bash
git add scripts/package_distribution.py scripts/fetch_uv.py scripts/build_windows.ps1 scripts/run_python.mjs scripts/verify_release.py .github/workflows/windows-ci.yml .github/workflows/release.yml package.json tests/test_distribution.py tests/test_release_e1_e3.py
git commit -m "build: package and verify Windows artifacts"
```

### Task 7: ASR 백엔드 추상화와 Windows 전사 PoC

**Files:**
- Modify: `worker/asr_backend.py`
- Create: `worker/asr_windows.py`
- Create: `worker/asr_onnx.py`
- Modify: `worker/text_worker.py`
- Modify: `worker/retranscribe.py`
- Modify: `worker/postprocess_rescan.py`
- Modify: `installer/verify_models.py`
- Modify: `src/local-runtime.ts`
- Modify: `src/main.ts`
- Create: `scripts/benchmark_windows_asr.py`
- Test: `tests/test_asr_backend.py`
- Test: `tests/test_asr_windows_backend.py`
- Test: `tests/test_asr_onnx_backend.py`
- Test: `tests/test_verify_models.py`
- Test: `tests/test_text_pipeline.py` (CUDA OOM → `cpuFallback` 전사, 녹음·원문 보존)
- Test: `tests/local-runtime-windows.test.ts`
- Test: `tests/fixtures/asr/README.md` (테스트 음원 출처·라이선스)

**Interfaces:**
- Consumes: Task 2의 `PlatformInfo`, Task 3의 `platform_runtime`, Task 4의 Windows recipe, Task 5의 하드웨어 프로파일.
- Produces:
  - `load_asr_backend(model_path, *, transcript_mode='clean', backend=None, device=None, compute_type=None, providers=None)`
  - `FasterWhisperBackend` in `worker/asr_windows.py`
  - `OnnxWhisperBackend` and `create_onnx_session()` in `worker/asr_onnx.py`
  - `pipeline.json`의 `platform`, `hardwareProfile`, `hardwareTier`, `asrBackend`, `asrModelType`, `asrModel`, `asrComputeType`, `asrDevice`, `diarizationDevice`, `onnxProviders`, `cpuFallback`
  - `local-runtime.ts`의 플랫폼별 `SUPPORTED_ASR_TYPES`와 `LocalRuntimeMetadata`

- [ ] **Step 1: 백엔드 팩토리 테스트 작성**

```python
class AsrBackendFactoryTests(unittest.TestCase):
    def test_explicit_windows_backend_wins(self):
        with patch('asr_windows.FasterWhisperBackend') as cls:
            load_asr_backend('/models/whisper', backend='faster-whisper', device='cpu', compute_type='int8')
            cls.assert_called_once_with('/models/whisper', transcript_mode='clean', device='cpu', compute_type='int8')

    def test_onnx_backend_receives_providers(self):
        with patch('asr_onnx.OnnxWhisperBackend') as cls:
            load_asr_backend('/models/onnx', backend='onnx-whisper', device='npu', providers=['OpenVINOExecutionProvider'])
            cls.assert_called_once_with('/models/onnx', transcript_mode='clean', device='npu', providers=['OpenVINOExecutionProvider'])

    def test_unknown_backend_is_rejected(self):
        with self.assertRaises(ValueError):
            load_asr_backend('/models/x', backend='unknown')
```

- [ ] **Step 2: Windows 백엔드 계약 테스트 작성**

`tests/test_asr_windows_backend.py`에서 `faster_whisper`를 `sys.modules`에 가짜 모듈로 주입한다.

```python
class FakeSegment:
    def __init__(self, text, words): self.text=text; self.words=words
class FakeWord:
    def __init__(self, word, start, end): self.word=word; self.start=start; self.end=end
class FakeModel:
    def __init__(self, path, device, compute_type):
        self.path=path; self.device=device; self.compute_type=compute_type
    def transcribe(self, audio, **kwargs):
        return iter([FakeSegment('안녕하세요', [FakeWord('안녕하세요',0.0,0.5)])]), None

class FasterWhisperBackendTests(unittest.TestCase):
    def test_cpu_int8_and_word_timestamps(self):
        fake=types.ModuleType('faster_whisper'); fake.WhisperModel=FakeModel
        with patch.dict(sys.modules, {'faster_whisper':fake}), \\
             patch('asr_windows.cuda_available', return_value=False):
            from asr_windows import FasterWhisperBackend
            backend=FasterWhisperBackend('/models/whisper')
            result=backend.transcribe((np.zeros(16000,dtype=np.float32),16000), language='ko', word_timestamps=True)
            self.assertEqual(result.text,'안녕하세요')
            self.assertEqual(result.words[0].text,'안녕하세요')
            self.assertEqual(backend.model.device,'cpu')
            self.assertEqual(backend.model.compute_type,'int8')
            self.assertFalse(backend.supports_streaming)

    def test_explicit_cuda_compute_type_is_kept(self):
        fake=types.ModuleType('faster_whisper'); fake.WhisperModel=FakeModel
        with patch.dict(sys.modules, {'faster_whisper':fake}), \\
             patch('asr_windows.get_supported_compute_types', return_value={'int8_float16','float16'}):
            from asr_windows import FasterWhisperBackend
            backend=FasterWhisperBackend('/models/whisper', device='cuda', compute_type='int8_float16')
            self.assertEqual(backend.model.device,'cuda')
            self.assertEqual(backend.model.compute_type,'int8_float16')
```

- [ ] **Step 3: ONNX/NPU 백엔드 계약 테스트 작성**

`tests/test_asr_onnx_backend.py`에서 `onnxruntime`을 가짜 모듈로 주입한다.

```python
class FakeSession:
    calls=[]
    def __init__(self, path, providers):
        type(self).calls.append(providers)
        if providers != ['CPUExecutionProvider']:
            raise RuntimeError('EP unavailable')

class OnnxWhisperBackendTests(unittest.TestCase):
    def test_session_falls_back_to_cpu_provider(self):
        fake=types.ModuleType('onnxruntime'); fake.InferenceSession=FakeSession
        with patch.dict(sys.modules, {'onnxruntime':fake}):
            from asr_onnx import create_onnx_session
            session, providers, reason=create_onnx_session('/models/onnx', ['OpenVINOExecutionProvider','CPUExecutionProvider'])
            self.assertIsInstance(session, FakeSession)
            self.assertEqual(providers, ['CPUExecutionProvider'])
            self.assertIn('OpenVINOExecutionProvider', reason)
```

- [ ] **Step 4: RED 확인**

Run: `.venv/bin/python -m unittest tests.test_asr_backend tests.test_asr_windows_backend tests.test_asr_onnx_backend -v`
Expected: FAIL because `backend` parameter and `asr_windows`/`asr_onnx` do not exist.

- [ ] **Step 5: 백엔드 구현**

`worker/asr_backend.py`:

- `load_asr_backend(model_path, *, transcript_mode='clean', backend=None, device=None, compute_type=None, providers=None)`로 시그니처를 확장한다.
- `backend`가 없으면 `detect_model_type()`을 사용한다. `cohere_asr_v2`는 기존 `CohereTranscribe2Backend`를, `faster-whisper`는 `asr_windows.FasterWhisperBackend`를, `whisper.cpp`는 `asr_windows.WhisperCppBackend`를, `onnx-whisper`는 `asr_onnx.OnnxWhisperBackend`를 로드한다.
- `FasterWhisperBackend`에는 `device`/`compute_type`을, `OnnxWhisperBackend`에는 `device`/`providers`를 전달한다. 모르는 백엔드는 `ValueError`로 거부한다.
- `LOCAL_MEETING_WARM_ASR` 연결은 `cohere_asr_v2`와 macOS에서만 유지한다.

`worker/asr_windows.py`:

- `FasterWhisperBackend`는 `model_type='faster-whisper'`, `supports_native_word_timestamps=True`, `supports_streaming=False`다.
- Windows에서 CUDA 12/cuBLAS/cuDNN 9 DLL을 lock한 경우 `site-packages/nvidia/*/bin`을 `os.add_dll_directory()`와 `PATH`에 등록한 뒤 `ctranslate2`/`faster_whisper`를 import한다.
- `cuda_available()`은 `ctranslate2.get_cuda_device_count()`와 Compute Capability를 확인한다. `device`가 `cpu`/`cuda`로 주어지면 그 장치를 사용하고, 없으면 자동 선택한다.
- `compute_type`이 명시되면 `get_supported_compute_types(device)`로 검증한다. 없으면 CPU는 `int8`, CUDA는 `int8_float16`을 우선하고 미지원이면 `float16`을 사용한다. 선택 결과를 `actual_device`, `actual_compute_type`, `fallback_reason`에 남긴다.
- `transcribe()`는 `language`를 `ko`/`en`으로 매핑하고, `segments`를 순회해 `AsrResult`와 `WordTiming`을 만든다. `word_timestamps=True`일 때 단어 시간을 보존한다.
- `WhisperCppBackend`는 `faster-whisper`가 기준을 충족하지 못할 때를 위한 같은 인터페이스의 대안으로 둔다.

`worker/asr_onnx.py`:

- `OnnxWhisperBackend`는 `device='cpu'`면 `CPUExecutionProvider`만, `device='cuda'`면 `CUDAExecutionProvider`, `device='npu'`면 벤더 NPU EP를 선호 목록으로 만든다.
- `create_onnx_session(model_path, providers)`는 사용 가능한 provider만 남기고 NPU EP를 우선 시도한다. 실패하면 `CPUExecutionProvider`로 재시도하고 `(session, actual_providers, fallback_reason)`을 반환한다. `OnnxWhisperBackend`는 `actual_providers`, `fallback_reason`, `device_placement`(벤더 로그에서 얻은 경우)를 노출한다.
- `OnnxWhisperBackend`는 `model_type='onnx-whisper'`, `supports_streaming=False`다. 단어 타임스탬프는 모델 어댑터가 지원할 때만 `True`로 둔다.
- ONNX Whisper는 단일 표준 API가 아니므로 `onnxruntime-genai` 또는 모델 repo의 검증된 토크나이저·특징 추출·생성 코드를 어댑터로 고정한다. `InferenceSession`만으로 Whisper 생성 루프를 구현하지 않는다.
- NPU는 검증된 인코더 서브그래프를 우선 배치하고, 디코더는 연산자·정확도·지연을 통과한 경우에만 추가한다. OpenVINO의 subgraph dump/ORT 로그 또는 VitisAI 배치 리포트로 실제 NPU 배치와 CPU 폴백을 기록한다.
- `transcribe()`는 어댑터의 텍스트·단어 타임스탬프를 `AsrResult`로 변환한다.

`worker/text_worker.py`:

- `config=json.loads(pipeline.json)`에서 `asrBackend`, `asrDevice`, `asrComputeType`, `onnxProviders`를 읽어 `load_asr_backend(..., backend=..., device=..., compute_type=..., providers=...)`에 전달한다.
- `streaming = bool(config.get('streamingSTT')) and session.supports_streaming`으로 바꾼다. Windows에서 스트리밍 미지원을 오류로 만들지 않고 endpoint 모드로 동작하게 한다.
- 백엔드 로드 후 `asrModelType`, `asrDevice`, `asrComputeType`, `asrBackend`를 실제 값으로 갱신하고, 요청 장치와 다르면 `requestedAsrDevice`와 `fallbackReason`을 `pipeline.json`에 남긴다.
- CUDA OOM/NPU 세션 실패 시 `cpuFallback`의 `model`/`asrBackend`/`asrComputeType`으로 `load_asr_backend(..., device='cpu', compute_type='int8')`를 다시 호출한다. CPU 폴백도 실패하면 녹음·원문을 보존하고 오류를 낸다.
- `LOCAL_MEETING_WARM_ASR`는 `platform_runtime.platform_id()=='macos-arm64'`이고 `session.supports_streaming`일 때만 사용한다.
- `worker/retranscribe.py`와 `worker/postprocess_rescan.py`도 `pipeline.json`의 `asrBackend`/`asrDevice`/`asrComputeType`/`onnxProviders`를 `load_asr_backend(..., backend=..., device=..., compute_type=..., providers=...)`에 전달하고, OOM 시 같은 `cpuFallback`으로 재시도한다.

`src/main.ts`:

- `pipeline.json`에 `platform`, `hardwareProfile`, `hardwareTier`, `asrBackend`, `asrModelType`, `asrModel`, `asrComputeType`, `asrDevice`, `diarizationDevice`, `onnxProviders`를 기록한다. `cpuFallback`에는 `profileRuntimes.cpu`의 `asrBackend`/`asrModel`/`asrComputeType`/`model`을 넣는다. 런타임 폴백 시 `requestedAsrDevice`와 `fallbackReason`도 기록한다.
- `asrConfigHash`는 `config.json`이 있으면 기존처럼 해시하고, 없으면 `local-runtime.json`의 `modelFiles`를 정렬해 정규화한 뒤 해시한다.
- 워커 종료/복구 시 `pipeline.json`에 `fallbackReason`이 있으면 `updateRuntimeMetadata(runtimeRoot,{lastFallbackReason})`로 기록하고, 요청한 GPU/NPU가 폴백 없이 성공하면 `lastFallbackReason:null`로 지운다. 다음 실행의 프로파일 선택은 바꾸지 않는다.
- `local-runtime.ts`는 플랫폼별 허용 `model_type`과 `modelFiles`를 검증한다. Windows는 `asrBackend`별 필수 파일을 확인하고 `modelHasNativeAlignment`는 macOS에서만 참이 되게 한다.
- `installer/setup_runtime.py`는 `local-runtime.json`에 `platform`, `asrBackend`, `asrLock`, `communityLock`, `asrModel`, `asrComputeType`, `modelFiles`, `hardware`를 기록한다.

- [ ] **Step 6: 벤치마크와 모델 선택**

`scripts/benchmark_windows_asr.py`를 추가한다.

- 입력: `--model`, `--backend`, `--device`, `--compute-type`, `--audio-dir`, `--reference`, `--output`.
- 출력: OS/CPU/RAM/GPU/VRAM/NPU/EP, 모델 로드 시간, 오디오 길이, 처리 시간, RTF, CER, peak RSS/VRAM, 실제 provider/장치, 폴백 사유.
- `faster-whisper`와 `whisper.cpp`를 같은 한국어/영어 fixture로 비교하고, NPU는 인코더/디코더별 오프로드 비율과 첫 컴파일 시간을 기록한다.
- 선택 기준: 한국어 CER이 macOS 기준보다 현저히 나쁘지 않을 것, 단어 타임스탬프 제공, CPU RTF 1.0 이하, 오프라인 실행, 설치 크기와 라이선스.
- 결과를 `docs/superpowers/evaluations/2026-12-22-windows-asr.md`에 기록하고 `windows-x64.json`의 모델과 compute type을 확정한다.

- [ ] **Step 7: GREEN 확인**

Run: `.venv/bin/python -m unittest tests.test_asr_backend tests.test_asr_windows_backend tests.test_asr_onnx_backend tests.test_verify_models tests.test_text_pipeline tests.test_recording tests.test_resume_order -v`
Expected: PASS on macOS with fake Windows backends.

Run: `./node_modules/.bin/tsx --test tests/local-runtime-windows.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add worker/asr_backend.py worker/asr_windows.py worker/asr_onnx.py worker/text_worker.py worker/retranscribe.py worker/postprocess_rescan.py installer/verify_models.py src/local-runtime.ts src/main.ts scripts/benchmark_windows_asr.py tests/test_asr_backend.py tests/test_asr_windows_backend.py tests/test_asr_onnx_backend.py tests/test_verify_models.py tests/test_text_pipeline.py tests/local-runtime-windows.test.ts tests/fixtures/asr/README.md docs/superpowers/evaluations/2026-12-22-windows-asr.md
git commit -m "feat: add Windows ASR backend and benchmark"
```

### Task 8: Windows 오디오 캡처와 플랫폼별 UI

**Files:**
- Create: `worker/windows_capture.py`
- Create: `worker/capture_factory.py`
- Modify: `worker/main.py`
- Modify: `worker/text_worker.py`
- Modify: `src/main.ts`
- Modify: `src/bridge.ts`
- Modify: `src/audio-health.ts`
- Modify: `src/meeting-setup.ts`
- Modify: `src/views/meeting-settings.ts`
- Modify: `src/views/meeting-view.ts`
- Modify: `src/audio-apps.ts`
- Modify: `locales/en.json`
- Test: `tests/test_windows_capture.py`
- Test: `tests/p2-integration.test.ts`
- Test: `tests/audio-health.test.ts`

**Interfaces:**
- Consumes: Task 1 `PlatformCapabilities`, Task 3 `platform_runtime`, Task 7 `asrBackend`, Task 5의 하드웨어 프로파일.
- Produces:
  - `create_capture(args, *, platform: str, root: Path, emit)` in `worker/text_worker.py` or `worker/capture_factory.py`.
  - `WindowsLoopbackCapture` in `worker/windows_capture.py`.
  - `WorkerBridge.start(..., platform?:PlatformInfo)`.
  - `systemAudio?:{mode?:'macos-native'|'wasapi-loopback';helper?:string;...}`.
  - `PlatformCapabilities` in `MeetingSetupModal.ask()`.

- [ ] **Step 1: 캡처 팩토리 테스트 작성**

```python
class WindowsCaptureTests(unittest.TestCase):
    def test_wasapi_mode_uses_windows_capture(self):
        args=SimpleNamespace(system_audio_mode='wasapi-loopback', system_audio_helper=None, device=None)
        with patch('windows_capture.WindowsLoopbackCapture') as cls:
            create_capture(args, platform='windows-x64', root=Path('/tmp/s'), emit=lambda _:None)
            cls.assert_called_once()

    def test_macos_helper_still_uses_system_capture(self):
        args=SimpleNamespace(system_audio_mode='macos-native', system_audio_helper='/helper', device=None)
        with patch('system_capture.SystemCapture') as cls:
            create_capture(args, platform='macos-arm64', root=Path('/tmp/s'), emit=lambda _:None)
            cls.assert_called_once()
```

- [ ] **Step 2: Windows 루프백 계약 테스트 작성**

`soundcard` 또는 `pyaudiowpatch`를 가짜 모듈로 주입하고 다음을 검증한다.

- 기본 스피커의 loopback을 16kHz mono PCM16으로 변환한다.
- 마이크 캡처와 믹스할 때 길이가 다르면 오류를 내고 원본을 보존한다.
- 장치가 없으면 `RuntimeError`를 발생시키고 `stop_event`를 설정한다.
- `diagnostics`에 `device`, `sampleRate`, `samples`, `inputErrors`가 유지된다.

- [ ] **Step 3: RED 확인**

Run: `.venv/bin/python -m unittest tests.test_windows_capture -v`
Expected: FAIL because `windows_capture` and `create_capture` do not exist.

- [ ] **Step 4: 캡처 구현**

`worker/capture_factory.py`에 `create_capture()`를 구현한다.

- `platform='windows-x64'`이고 `system_audio_mode='wasapi-loopback'`이면 `WindowsLoopbackCapture`를 사용한다. `system_audio_mode`가 없으면 마이크 전용 `Capture`를 사용한다.
- `platform='macos-arm64'`이고 `system_audio_helper`가 있으면 기존 `SystemCapture`를 사용한다.
- 그 외에는 기존 `Capture`를 사용한다.

`worker/windows_capture.py`:

- `soundcard`를 1차 PoC로 사용하고, 안정성이 부족하면 `pyaudiowpatch`로 교체한다. 선택한 라이브러리를 Windows ASR lock에 고정한다.
- 기본 스피커 loopback과 기본 마이크를 16kHz mono PCM16으로 맞춘다.
- 두 소스를 믹스하고 `Capture.callback()`에 전달해 기존 `recording.wav`·큐·진단 경로를 재사용한다.
- 장치가 없거나 루프백이 실패하면 `self.error`를 설정하고 `stop_event`를 설정한다. 마이크만 선택한 경우에는 영향이 없다.

`worker/main.py`:

- `--system-audio-mode`를 `choices=['macos-native','wasapi-loopback']`, 기본 `None`으로 추가한다. `create_capture()`가 플랫폼과 모드에 따라 선택하므로 Windows에서 macOS 기본값이 새지 않게 한다.

`worker/text_worker.py`:

- `create_capture()`를 사용하고, `streaming`은 Task 7에서 백엔드 능력에 따라 결정한다.

- [ ] **Step 5: TypeScript UI 연결**

- `WorkerBridge`는 `systemAudio.mode`를 `--system-audio-mode`로 전달하고, `platform` 인자로 Windows에서 `warmAddress()`를 호출하지 않는다. `src/bridge.ts`의 spawn 환경과 `main.ts`의 재전사 `processSupervisor.run` 환경에 `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`을 추가하고, Windows에서는 `HF_HOME=platform.paths.cacheRoot/huggingface`를 전달한다.
- `main.ts`의 `audioAvailable`은 `this.platform.capabilities.systemAudio`를 사용하고, macOS에서만 기존 `osRelease`/helper 검사를 수행한다.
- `sessionAudio`는 시스템 오디오를 선택한 경우에만 Windows에서 `{mode:'wasapi-loopback'}`, macOS에서 `{mode:'macos-native',helper,...}`를 사용한다. 마이크 전용이면 `undefined`를 전달한다. `pipeline.json`의 `liveSpeakers`는 `platform.capabilities.liveDiarization`을 반영해 Windows에서 false가 되게 한다.
- `WindowsLoopbackCapture`는 `SourceAudioWriter`로 `sources/microphone.wav`와 `sources/system.wav`를 함께 써서 `sourceSeparated`와 화자 프로필 경로를 유지한다. 루프백 실패 시 마이크 파일은 보존하고 시스템 파일만 비활성화한다.
- `MeetingSetupModal.ask()`에 `capabilities`를 전달하고, `appAudio=false`면 앱 선택 UI를 숨기고 `audioMode`를 `system`/`mic`으로 제한한다. `audio-apps.ts`는 Windows에서 빈 목록을 반환하고 macOS helper를 호출하지 않는다.
- `audio-health.ts`·`meeting-setup.ts`·`meeting-view.ts`의 권한 안내와 앱 오디오 컨트롤은 플랫폼별로 표시한다.
- `main.ts`와 `meeting-settings.ts`의 `macOS 휴지통` 문구를 `휴지통`으로 바꾼다.
- `desktopShell().trashItem`이 Windows에서 동작하는지 PoC하고, 미지원이면 `SHFileOperation` 기반 helper로 대체한다.
- `main.ts`의 `openCalendar`/`openCalendarDraft`는 `nativeCalendar=false`면 호출하지 않고 “Windows에서는 아직 지원하지 않음”을 표시한다.

- [ ] **Step 6: GREEN 확인**

Run: `.venv/bin/python -m unittest tests.test_windows_capture tests.test_system_capture -v`
Expected: PASS with mocked devices.

Run: `./node_modules/.bin/tsx --test tests/audio-health.test.ts tests/p2-integration.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add worker/windows_capture.py worker/capture_factory.py worker/main.py worker/text_worker.py src/main.ts src/bridge.ts src/audio-health.ts src/meeting-setup.ts src/views/meeting-settings.ts src/views/meeting-view.ts src/audio-apps.ts tests/test_windows_capture.py tests/p2-integration.test.ts tests/audio-health.test.ts
git commit -m "feat: add Windows audio capture and platform UI"
```

### Task 9: Windows 화자 분석과 백엔드 정합성

**Files:**
- Modify: `worker/community_diarize.py`
- Modify: `worker/community_pipeline.py`
- Modify: `worker/live_speakers.py`
- Modify: `src/model.ts`
- Modify: `src/main.ts`
- Modify: `installer/verify_models.py`
- Test: `tests/test_community_diarize_sources.py`
- Test: `tests/test_community_pipeline_sources.py`
- Test: `tests/source-speakers.test.ts`
- Test: `tests/ipc-contract.test.ts`
- Test: `tests/test_ipc_contract.py`
- Test: `tests/test_verify_models.py`

**Interfaces:**
- Consumes: Task 3 `metrics.rss_bytes`, Task 4 Windows community lock, Task 5 하드웨어 프로파일, Task 7 `pipeline.json` platform/backend.
- Produces:
  - `device_for(platform: str, preferred: str | None = None) -> 'mps'|'cuda'|'cpu'`
  - `preset_for(device: str) -> 'community-1-mps'|'community-1-cuda'|'community-1-cpu'`
  - `sync_device(device: str) -> None`
  - `SpeakerRefinement.preset` union 확장.

- [ ] **Step 1: 장치 선택 테스트 작성**

```python
class CommunityDeviceTests(unittest.TestCase):
    def test_macos_uses_mps(self):
        self.assertEqual(device_for('macos-arm64'), 'mps')
        self.assertEqual(preset_for('mps'), 'community-1-mps')

    def test_windows_honors_hardware_profile_and_falls_back_to_cpu(self):
        with patch('community_diarize.torch.cuda.is_available', return_value=True):
            self.assertEqual(device_for('windows-x64', 'cpu'), 'cpu')
            self.assertEqual(device_for('windows-x64', 'cuda'), 'cuda')
            self.assertEqual(device_for('windows-x64'), 'cuda')
        with patch('community_diarize.torch.cuda.is_available', return_value=False):
            self.assertEqual(device_for('windows-x64', 'cuda'), 'cpu')
            self.assertEqual(device_for('windows-x64'), 'cpu')
        self.assertEqual(preset_for('cuda'), 'community-1-cuda')
        self.assertEqual(preset_for('cpu'), 'community-1-cpu')
```

- [ ] **Step 2: RED 확인**

Run: `.venv/bin/python -m unittest tests.test_community_diarize_sources -v`
Expected: FAIL because `device_for`/`preset_for` do not exist.

- [ ] **Step 3: 화자 분석 구현**

`worker/community_diarize.py`:

- `device_for(platform, preferred=None)`를 추가한다. macOS는 기존 `mps`를 유지한다. Windows는 `preferred`가 `cpu`면 CPU, `cuda`면 CUDA 가능 시 CUDA·아니면 CPU, `auto`/없음이면 CUDA 가능 시 CUDA·아니면 CPU를 반환한다. VRAM 등급 판단은 Task 5의 `diarizationDevice`가 담당한다.
- `run(..., device=None)`과 CLI `--device choices=['auto','cpu','cuda','mps']`를 추가하고, `__main__`의 `run(...)` 호출에 `device=args.device`를 전달한다. `worker/main.py`의 정수형 오디오 `--device`와 혼동하지 않는다.
- `torch.backends.mps.is_available()` 검사를 `device_for()` 결과 검사로 바꾼다. macOS에서 MPS가 없으면 기존 오류를 유지한다.
- `pipeline.to(torch.device(device))`를 사용한다. Windows CUDA는 `segmentation_batch_size=1`, `embedding_batch_size=1`로 시작하고 긴 오디오를 통째로 preload하지 않는다.
- `torch.mps.synchronize()`/`empty_cache()`를 `sync_device(device)`/`empty_device_cache(device)`로 감싼다. CUDA는 `torch.cuda.synchronize()`/`empty_cache()`를 사용하고 CPU는 no-op이다.
- `preset`을 `preset_for(device)`로 설정한다. `pass_id`와 상태 문구는 macOS에서 기존 `community-mps`/`Community-1/MPS`를 유지하고, Windows에서만 `community-{device}`/`Community-1/{device}`를 사용한다. CUDA 요청이 CPU로 폴백하면 결과에 `device:'cpu'`와 `fallbackReason`을 기록한다.
- `resource` 대신 `metrics.rss_bytes()`를 사용한다. CUDA는 `torch.cuda.max_memory_allocated()`/`max_memory_reserved()`를 `timings`에 추가한다.
- `start_parent_watch()`의 PPID 검사는 POSIX에서만 사용하고, Windows는 stdin EOF로 고아 프로세스를 감지한다.

`worker/community_pipeline.py`:

- `pipeline.json`의 `diarizationDevice`를 `--device` 인자로 전달한다. `subprocess.Popen(..., text=True)`는 `encoding='utf-8'`을 명시한다.
- `voiceFeaturesArtifact`는 `path_codec.to_wire()`로 직렬화한다.

`worker/live_speakers.py`:

- `device_for`/`sync_device`를 사용한다. `Popen(..., text=True)`는 `encoding='utf-8'`을 명시한다. Windows는 `liveDiarization=false`이므로 1차에서 실행하지 않고 MPS import도 하지 않는다.

`src/model.ts`:

- `SpeakerRefinement.preset` 유니언에 `community-1-cuda`, `community-1-cpu`를 추가하고 `device`/`fallbackReason`을 선택 필드로 파싱한다.
- `parseEvent()`의 허용 `preset` 목록을 갱신한다.

`src/main.ts`:

- `pipeline.json`의 `diarizationDevice`는 하드웨어 프로파일에서 가져온다. VRAM 8GB 이하는 `cpu`, 12GB 이상은 검증된 경우에만 `cuda`를 기록한다.

`installer/verify_models.py`:

- `community` 모드는 `--device`를 받아 `pipeline.to(torch.device(device))`를 수행한다. macOS 기본값은 `mps`, Windows는 `cpu`/`cuda`이며, CUDA는 1배치 무음 텐서로 검사한다. Windows는 `torchcodec`/FFmpeg import와 무음 WAV 디코드도 검사한다.

- [ ] **Step 4: GREEN 확인**

Run: `.venv/bin/python -m unittest tests.test_community_diarize_sources tests.test_community_pipeline_sources tests.test_ipc_contract tests.test_verify_models -v`
Expected: PASS.

Run: `./node_modules/.bin/tsx --test tests/source-speakers.test.ts tests/ipc-contract.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add worker/community_diarize.py worker/community_pipeline.py worker/live_speakers.py src/model.ts src/main.ts installer/verify_models.py tests/test_community_diarize_sources.py tests/test_community_pipeline_sources.py tests/source-speakers.test.ts tests/ipc-contract.test.ts tests/test_ipc_contract.py tests/test_verify_models.py
git commit -m "feat: support Windows speaker diarization devices"
```

### Task 10: 통합·문서·릴리스 후보

**Files:**
- Modify: `README.md`, `README.en.md`
- Modify: `docs/INSTALL.ko.md`, `docs/INSTALL.en.md`
- Modify: `docs/PRIVACY.ko.md`
- Modify: `docs/DEVELOPMENT.md`
- Modify: `docs/BRANCHING.ko.md`
- Create: `docs/WINDOWS.ko.md`, `docs/WINDOWS.en.md`
- Create: `docs/WINDOWS-HARDWARE.ko.md`, `docs/WINDOWS-HARDWARE.en.md`
- Create: `docs/superpowers/evaluations/2026-12-22-windows-e2e.md`
- Create: `docs/releases/v0.25.0.md`
- Modify: `manifest.json`, `package.json`, `package-lock.json`, `versions.json`, `installer/compatibility.json`
- Test: `tests/test_release_e1_e3.py` (Windows 설치/업데이트/복구, macOS DMG 테스트는 Windows에서 skip)
- Test: `tests/test_release_e5_rollback.py` (Windows 롤백, macOS 전용 단계는 Windows에서 skip)

- [ ] **Step 1: Windows 설치·복구 테스트 추가**

`tests/test_release_e1_e3.py`에 Windows 버전을 추가한다.

- `windows-x64` recipe로 설치 영수증과 `local-runtime.json`을 만들고, `platform` 불일치 시 `validate_compatibility`가 거부하는지 확인한다.
- `support/<version>`의 `Scripts/python.exe`와 모델 경로가 `local-runtime.json`에 기록되는지 확인한다.
- `schemaVersion:2`, `platform`, `hardwareTier`, `asrBackend`, `asrModel`, `modelFiles`가 기록되고 macOS `schemaVersion:1`과 섞이지 않는지 확인한다.
- 경량 업데이트가 `platform`/`asrBackend`가 다르면 거부하는지 확인한다.
- `installedProfiles` 안의 CPU↔GPU 전환은 허용하고, 설치되지 않은 프로파일 전환과 lock/모델 스펙 변경은 전체 설치로 안내하는지 확인한다.

- [ ] **Step 2: 문서 작성**

`docs/WINDOWS.ko.md`/`WINDOWS.en.md`에 다음을 포함한다.

- 지원 OS/CPU/GPU, 설치 파일, 관리자 권한 불필요, 설치 경로.
- SmartScreen·Authenticode 안내.
- 마이크/시스템 오디오 권한, 앱별 캡처·캘린더 미지원.
- 모델 다운로드와 오프라인 설치, 디스크 사용량.
- CPU/NPU/NVIDIA GPU 등급, Qualcomm x64 NPU 미지원, DirectML과 NPU의 차이.
- 문제 해결: `Scripts/python.exe`, `local-runtime.json`, `platform` 불일치, `fcntl`/`resource` 오류, CUDA/CPU 선택, NPU EP/드라이버/컴파일 캐시, `nvidia-smi`/NVML 실패.
- 제거 시 녹음·모델 보존 여부.

`README`와 `INSTALL`에 Windows 설치 링크를 추가하고, `PRIVACY`에 Windows ACL·저장 위치를 추가한다. `WINDOWS-HARDWARE`에는 CPU/NPU/GPU 최소 사양(제안), VRAM 등급, NPU 벤더별 조건, 오프로딩 범위, 폴백 동작을 표로 정리하고 `docs/superpowers/research/2026-12-22-windows-hardware.md`의 1차 자료를 링크한다.

- [ ] **Step 3: 수동 E2E 수행 및 기록**

`docs/superpowers/evaluations/2026-12-22-windows-e2e.md`에 다음을 기록한다.

1. Windows 10 22H2와 Windows 11 x64, 관리자 권한 없는 계정, 한글·공백 포함 사용자 이름.
2. 최초 설치 → Obsidian 연결 → 마이크 녹음 → 한국어 전사 → 노트 저장.
3. 영어 전사, 시스템 루프백, 화자 구분 on/off.
4. 재시작 후 복구, 경량 업데이트, 제거 후 재설치.
5. 오프라인 설치, 디스크 부족, 설치 취소, macOS 런타임 폴더와의 혼용.
6. CPU/NPU/GPU별 처리 시간, RTF, 메모리, 모델 크기, VRAM/OOM 및 폴백 동작.
7. Intel/AMD NPU에서 실제 NPU 배치 비율·CPU 폴백·첫 컴파일 시간, Qualcomm x64가 CPU로 남는지 확인.
8. VRAM 4/6/8/12/16GB 경계와 CC 7.0 미만 GPU, `nvidia-smi` 부재, 1/2시간 이상 긴 회의의 pyannote 피크, 16GB 결합 동시 처리 검증.

- [ ] **Step 4: 버전과 릴리스 후보 준비**

- `manifest.json`, `package.json`, `package-lock.json`, `versions.json`을 `0.25.0`으로 올린다.
- `installer/compatibility.json`의 `0.25.0` Windows/macOS 항목이 최종 recipe·ASR variant·모델 리비전과 일치하는지 확인한다.
- `docs/releases/v0.25.0.md`를 작성한다.
- macOS와 Windows 자산이 섞이지 않았는지 `SHA256SUMS.txt`로 확인한다.

- [ ] **Step 5: 전체 검증**

Run on macOS: `npm run check && npm run lint:community`
Expected: 기존 macOS 테스트와 새 플랫폼 테스트 통과.

Run on Windows: `npm run check && npm run lint:community && npm run package:distribution -- --platform windows-x64`
Expected: Windows 테스트·빌드·패키지 통과.

Run: `bash dist/distribution/companion/Install\ Local\ Meeting\ Support.command --dry-run` on macOS
Expected: 기존 macOS 설치 검증 통과.

Run on Windows: `powershell -ExecutionPolicy Bypass -File installer/Install\ Local\ Meeting\ Support.ps1 -DryRun`
Expected: Windows 설치 검증 통과.

- [ ] **Step 6: Commit**

```bash
git add README.md README.en.md docs manifest.json package.json package-lock.json versions.json installer/compatibility.json tests/test_release_e1_e3.py tests/test_release_e5_rollback.py
git commit -m "docs: add Windows installation and release candidate"
```

## Execution Notes

- 권장 실행 방식은 **subagent-driven**이다. Task 1~3의 플랫폼 경계가 이후 설치·ASR·캡처의 기반이므로, 각 태스크를 독립 리뷰로 확인한다.
- Task 1~3은 macOS에서 먼저 완료하고 `npm run check`로 회귀를 확인한다. Windows CI는 Task 3부터 켜고, 실제 Windows 설치·전사 E2E는 Task 7 이후에 수행한다.
- ASR 백엔드와 WASAPI 루프백은 PoC 결과가 기준에 미달하면 출시를 보류한다. 설치기만 먼저 배포하고 “전사 불가” 상태로 두지 않는다.
- 하드웨어 등급은 설치기와 런타임이 같은 `hardware.json`/`local-runtime.json`을 사용하게 하고, NPU/GPU 감지 실패가 설치 실패로 이어지지 않게 한다.
- CPU/NVIDIA는 기본 출시 경로로 먼저 검증하고, Intel/AMD NPU는 벤더별 실험 등급으로 분리한다. Qualcomm x64는 ARM64 지원 전까지 CPU로 안내한다.
- GPU 16GB 동시 후처리는 결합 피크 E2E를 통과한 경우에만 켠다. 통과하지 못하면 `concurrentGpu=false`로 출시하고 12GB 이하는 순차 처리로 둔다.
- macOS 자산과 Windows 자산은 같은 GitHub Release에 올리되, 파일명과 매니페스트를 플랫폼별로 분리한다.
