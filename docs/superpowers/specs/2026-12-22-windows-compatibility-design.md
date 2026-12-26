# Windows 설치·실행 호환성 설계

**상태:** 계획 전용. 이 문서와 구현 계획 외에는 코드를 변경하지 않는다.

**브랜치:** `feature/windows-compatibility`

**대상 독자:** Windows 포팅을 구현할 개발자와 설치·릴리스 담당자.

**관련 문서:** `docs/superpowers/plans/2026-12-22-windows-compatibility.md`

**하드웨어 1차 자료:** `docs/superpowers/research/2026-12-22-windows-hardware.md`

## 1. 의도와 범위

현재 Local Meeting은 Apple Silicon Mac 전용으로 설치·실행된다. Windows 사용자는 Obsidian 플러그인 파일을 복사할 수는 있어도, 지원 패키지와 런타임 설치, 경로 탐색, 오디오 캡처, ASR 실행이 macOS 전제라 실제 사용할 수 없다.

이 설계의 목표는 **Windows 10/11 x64에서 macOS와 같은 설치·업데이트 흐름으로 플러그인을 설치하고, 마이크 녹음과 로컬 전사를 실행할 수 있게 하는 것**이다. 기존 macOS 동작과 릴리스 자산은 바꾸지 않는다.

### 포함 범위

- Windows x64용 지원 패키지 설치·업데이트·제거.
- `%LOCALAPPDATA%` 기반 런타임·지원 파일·모델 경로.
- Windows용 Python 3.11 환경과 플랫폼별 런타임 manifest.
- Windows에서 동작하는 ASR 백엔드와 마이크 캡처.
- 시스템 오디오 루프백 캡처의 1차 지원.
- Windows CI, 설치기 dry-run, 패키지 검증.
- macOS/Windows 자산을 구분하는 릴리스 매니페스트.

### 비목표

- Windows on ARM64. 1차는 x64만 지원한다.
- macOS의 EventKit 캘린더 연동과 동일한 Windows 캘린더 통합. Windows에서는 캘린더 후보를 노트에 남기고 native 캘린더 연동은 비활성화한다.
- macOS의 앱별 오디오 캡처와 동일한 프로세스별 캡처. 1차는 시스템 루프백만 지원하고 앱별 캡처는 후속 과제다.
- CUDA를 필수 요구사항으로 만드는 것. CPU 설치를 기본으로 하고 NVIDIA GPU는 선택 가속으로 둔다.
- WSL을 필수로 요구하는 것. 네이티브 Windows Python을 기본으로 한다.
- Microsoft Store 배포. GitHub Releases의 서명된 설치기와 ZIP을 사용한다.
- Obsidian 모바일.

## 2. 현재 제약

| 영역 | 현재 macOS 전제 | Windows에서 필요한 변화 |
|---|---|---|
| 플러그인 경로 | `~/Library/Application Support/obsidian-local-meeting` | `%LOCALAPPDATA%\obsidian-local-meeting` |
| 지원 패키지 | `support/<version>`, `worker/`, `native/`, `locales/` | 플랫폼별 루트와 필수 파일 목록 |
| 설치기 | `.command`, `uv-aarch64-apple-darwin`, DMG | PowerShell/Inno Setup, `uv-x86_64-pc-windows-msvc`, ZIP/EXE |
| ASR | Cohere Transcribe 2 MLX, Apple Silicon 전용 | Windows 호환 백엔드와 모델 |
| 화자 분석 | `community-1-mps`, `resource` | CPU/CUDA 장치 선택과 `psutil` 등 대체 |
| 오디오 | `sounddevice` 마이크 + Swift Core Audio tap | `sounddevice` 마이크 + WASAPI 루프백 |
| 파일 잠금 | `fcntl.flock` | `msvcrt` 또는 lock-file 추상화 |
| 권한 | `umask(077)`, `chmod(0600/0700)` | 사용자 프로필 ACL/`icacls` 검증 |
| 프로세스 종료 | SIGTERM/SIGKILL | `taskkill /T` 또는 Windows Job Object |
| 아티팩트 경로 | `str(Path.relative_to())`와 `/` 검증 혼용 | POSIX wire path로 직렬화하고 `PathCodec`으로 복원 |
| 캘린더 | EventKit Swift helper | `.ics`만 유지, native helper 비활성화 |
| 릴리스 | macOS DMG/ZIP, Apple 서명 | Windows ZIP/EXE, Authenticode 서명 |

## 3. 접근 방식

### 3.1 플랫폼 추상화 + 네이티브 Windows 런타임 (채택)

TypeScript와 Python 양쪽에 얇은 플랫폼 계층을 둔다. 플러그인의 회의·전사·정리 로직은 공유하고, 경로·설치·오디오·ASR·잠금·권한만 플랫폼 구현으로 나눈다.

- 장점: 사용자가 WSL이나 가상머신 없이 설치할 수 있다. 기존 macOS 코드를 점진적으로 분리할 수 있다.
- 단점: ASR과 오디오 캡처의 Windows 구현을 새로 검증해야 한다.

### 3.2 WSL2 런타임 (대안)

Windows Obsidian에서 WSL의 Python을 호출한다.

- 장점: Linux용 Python 패키지를 재사용할 수 있다.
- 단점: WSL 설치·배포판·파일 시스템·오디오·방화벽·프로세스 종료가 모두 추가 변수가 된다. 일반 사용자 설치 경험이 나빠 기본안에서 제외한다. pyannote가 Windows에서 해결하기 어려운 경우에만 선택적 폴백으로 재검토한다.

### 3.3 Electron 앱으로 전면 재작성 (기각)

Obsidian 플러그인 구조를 버리고 별도 Windows 앱을 만든다.

- 장점: 플랫폼 API를 자유롭게 쓸 수 있다.
- 단점: 기존 플러그인·노트 연동·사용자 기반을 잃는다. 요구 범위에 비해 비용이 크다.

## 4. 목표 아키텍처

### 4.1 TypeScript 플랫폼 계층

새 `src/platform.ts`를 둔다.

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
export function currentPlatform(home=homedir(),env=process.env):PlatformInfo;
export function platformFor(id:PlatformId,home:string,env?:NodeJS.ProcessEnv):PlatformInfo;
export function isPathInside(parent:string,child:string,platform?:PlatformId):boolean;
```

규칙:

- macOS 경로는 기존과 동일하게 유지한다. `currentPlatform()`은 macOS ARM64와 Windows x64만 인식하고 Intel Mac·Windows ARM64는 지원 오류로 처리한다.
- Windows 경로는 `%LOCALAPPDATA%\obsidian-local-meeting`을 `dataRoot`로 하고, `runtime`·`runtime\support`·`runtime\models`·`runtime\cache`와 `vaults`를 사용한다.
- `LOCALAPPDATA`가 없으면 `join(home,'AppData','Local')`을 사용한다.
- `isPathInside`는 `path.relative` 기반으로 구현하고, Windows에서는 `win32`와 대소문자 무시 비교를 사용한다. 기존 `startsWith(vault + '/')` 비교를 대체한다.
- macOS `vaultsRoot`는 기존 `~/Library/Application Support/obsidian-local-meeting/vaults`를 유지하고, `runtimeRoot` 아래로 옮기지 않는다.
- `support-files.ts`, `local-runtime.ts`, `asr-bundle.ts`, `installer-actions.ts`, `main.ts`는 `currentPlatform()`을 사용한다.

### 4.2 Python 플랫폼 계층

새 `worker/platform_runtime.py`를 두고, 잠금·권한·메트릭·경로 변환을 `worker/file_lock.py`, `worker/permissions.py`, `worker/metrics.py`, `worker/path_codec.py`로 나눈다.

```python
def platform_id() -> str: ...
def runtime_root(home: Path | None = None) -> Path: ...
def data_root(home: Path | None = None) -> Path: ...
def cache_root(home: Path | None = None) -> Path: ...
def vaults_root(home: Path | None = None) -> Path: ...
def python_executable(env_dir: Path) -> Path: ...
def open_url(url: str) -> None: ...
```

- `worker/main.py`의 `os.umask(0o077)`는 POSIX에서만 호출한다.
- `worker/path_codec.py`는 artifact/candidateFile을 POSIX wire path로 직렬화하고, `src/path-codec.ts`와 같은 규칙으로 검증한다.
- `worker/live_speakers.py`는 Windows에서 `liveDiarization=false`로 비활성화하고, `worker/voice_features.py`의 `fchmod`는 권한 모듈로 대체한다.
- `worker/stage_artifacts.py`의 `fcntl`은 `file_lock()`으로 대체한다.
- `worker/text_worker.py`, `worker/community_diarize.py`의 `resource`는 `rss_bytes()`로 대체한다.
- `worker/recording.py`, `worker/privacy.py`는 POSIX에서만 `umask`/`chmod`를 사용하고, Windows에서는 사용자 프로필 ACL을 확인한다.
- `installer/setup_runtime.py`의 `fcntl` 잠금도 같은 추상화를 사용한다.

### 4.3 런타임 manifest

기존 `local-runtime.json`에 플랫폼과 백엔드를 기록한다.

```json
{
  "schemaVersion": 2,
  "platform": "windows-x64",
  "backend": "faster-whisper",
  "python": "C:\\Users\\me\\AppData\\Local\\...\\python.exe",
  "model": "C:\\...\\models\\whisper-large-v3",
  "communityPython": "C:\\...\\python.exe",
  "communityModel": "C:\\...\\models\\community-1",
  "capabilities": {"systemAudio": true, "appAudio": false, "nativeCalendar": false, "warmAsr": false, "liveDiarization": false},
  "hardwareTier": "gpu-cuda",
  "asrDevice": "cuda",
  "diarizationDevice": "cpu",
  "asrModel": "large-v3-int8",
  "asrComputeType": "int8_float16",
  "onnxProviders": ["CUDAExecutionProvider", "CPUExecutionProvider"],
  "accelerationMode": "auto"
}
```

- 기존 `schemaVersion:1`은 macOS에서 계속 읽는다.
- `platform`이 현재 플랫폼과 다르면 런타임을 사용하지 않고 재설치를 안내한다.
- `local-runtime.ts`의 `SUPPORTED_ASR_TYPES`는 플랫폼별 허용 집합으로 바꾼다.
- `pipeline.json`에 `platform`, `hardwareProfile`, `hardwareTier`, `asrBackend`, `asrModelType`, `asrModel`, `asrComputeType`, `asrDevice`, `diarizationDevice`, `onnxProviders`, `cpuFallback`을 기록해 복구 시 다른 백엔드로 조용히 바꾸지 않는다.

### 4.4 ASR 백엔드

`worker/asr_backend.py`의 `load_asr_backend()`를 팩토리로 유지하고, 백엔드 선택을 `pipeline.json`/런타임 manifest로 옮긴다.

```python
class AsrBackend(Protocol):
    model_type: str
    supports_native_word_timestamps: bool
    supports_streaming: bool
    def transcribe(self, audio, *, language, context, max_new_tokens, word_timestamps, transcript_mode): ...
```

- macOS: 기존 `CohereTranscribe2Backend` 유지.
- Windows: `faster-whisper`를 1차 후보로 PoC한다. CPU `int8`, CUDA `float16`/`int8_float16`을 사용한다. CUDA 12용 cuBLAS/cuDNN 9는 lock한 faster-whisper/CTranslate2 조합과 함께 검증한다.
- `whisper.cpp`는 `faster-whisper`가 설치 크기·속도·단어 타임스탬프 요구를 충족하지 못할 때의 대안이다.
- 최종 백엔드는 다음 기준으로 선택한다: 한국어/영어 품질, 단어 타임스탬프, 16kHz mono PCM 입력, 오프라인 실행, 설치 크기, CPU 실시간 배율, 라이선스.
- `streaming`과 `warm_asr`는 Windows 1차에서 비활성화하고, 기존 청크 단위 전사와 종료 후 처리로 동작하게 한다.
- `retranscribe.py`와 `postprocess_rescan.py`도 `pipeline.json`의 `asrBackend`·`asrDevice`·`asrComputeType`을 백엔드 팩토리에 전달한다.

### 4.5 오디오 캡처

`worker/capture.py`의 `Capture`는 마이크 캡처로 유지한다. `worker/system_capture.py`는 플랫폼별 구현을 선택한다.

```python
def create_capture(args, *, platform: str, root: Path, emit):
    if platform == 'windows-x64':
        from windows_capture import WindowsCapture
        return WindowsCapture(...)
    from system_capture import SystemCapture
    return SystemCapture(...)
```

- 마이크: `sounddevice`는 Windows에서도 동작하므로 그대로 사용한다.
- 시스템 오디오: WASAPI 루프백을 1차 구현으로 한다. Python에서는 `soundcard` 또는 `pyaudiowpatch`를 PoC하고, 안정성이 부족하면 작은 네이티브 helper로 대체한다.
- 앱별 캡처: Windows 10 2004+의 process loopback API가 필요하므로 후속 과제로 분리한다.
- `src/main.ts`의 `audioAvailable`은 `process.platform==='darwin'` 하드코딩 대신 `PlatformCapabilities`를 사용한다.

### 4.6 설치기와 패키징

- `installer/recipes/`에 플랫폼별 recipe를 둔다.
  - `macos-arm64.json`: 기존 recipe 이동.
  - `windows-x64.json`: Python 3.11, Windows `uv`, ASR/화자 모델, CPU/CUDA lock 참조.
- `installer/compatibility.json`은 `supportedOS`에 `windows-x64`를 추가하고, 항목마다 `os`를 명시한다.
- `installer/setup_runtime.py`는 `sys.platform`에 따라 `Scripts/python.exe`와 `bin/python`을 선택하고, `recipe['locks'][role]`을 사용한다.
- Windows 설치기는 다음 두 형태를 제공한다.
  - `local-meeting-support-<version>-windows-x64.zip`: 수동 압축 해제 후 `Install Local Meeting Support.ps1` 실행.
  - `LocalMeetingSetup-<version>-windows-x64.exe`: Inno Setup 기반 사용자 단위 설치기.
- `scripts/package_distribution.py`에 `--platform macos-arm64|windows-x64`를 추가한다. macOS는 기존 DMG/ZIP을 유지하고 Windows는 EXE/ZIP만 만든다.
- 플러그인은 설치 코드를 자동 다운로드하거나 실행하지 않는다. 사용자가 설치기를 직접 실행하는 기존 정책을 유지한다.

### 4.7 권한과 보안

- Windows 설치는 관리자 권한 없이 현재 사용자에게만 수행한다.
- 런타임·녹음 폴더는 사용자 프로필 아래에 만들고, 설치 후 `icacls`로 상속을 제거하고 현재 사용자에게만 권한을 주는 방안을 PoC한다.
- `os.chmod`는 Windows에서 POSIX 권한을 보장하지 않으므로 `set_private_permissions()`로 분리한다.
- ZIP 압축 해제 시 경로 탈출을 막고, 모델·설치 파일은 SHA-256으로 검증한다.
- Authenticode 서명 secrets가 없으면 개발용 미서명 빌드로 표시하고, 릴리스 워크플로에서는 서명 실패를 성공으로 간주하지 않는다.

## 5. 하드웨어 등급과 오프로딩

Windows는 같은 OS라도 CPU만 있는 노트북, NVIDIA GPU 노트북, NPU 탑재 노트북의 실행 경로가 다르다. 설치기와 런타임은 하드웨어를 감지해 **ASR 모델·연산 장치·화자 분석 장치·동시 처리 정책**을 선택한다. 감지가 불확실하면 CPU로 안전하게 폴백한다.

아래 코어·RAM·VRAM·디스크 수치는 벤더의 공식 최소 사양이 아니라 **이 앱의 1차 지원·검증 등급을 위한 제안값**이다. Copilot+의 40+ TOPS/16GB는 기기 범주의 공식 정의이고, faster-whisper의 메모리 측정은 특정 모델·배치의 벤치마크일 뿐 앱 전체 요구사항이 아니다. 실제 회의 길이·OOM·설치 크기를 측정해 확정한다. 근거와 1차 자료는 `docs/superpowers/research/2026-12-22-windows-hardware.md`에 둔다.

### 5.1 하드웨어 프로파일

새 `worker/hardware.py`와 `src/hardware.ts`가 같은 스키마를 사용한다. NPU 모델/TOPS 매핑은 `worker/npu-catalog.json`에 고정한다.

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
```

- `asrModel`은 파일 경로가 아니라 프로파일 키다. recipe가 이 키를 모델 repo/revision/`modelFiles`로 해석하고, 실제 경로는 기존 `local-runtime.json`의 `model`에 기록한다.
- `worker/hardware.py`는 CPU/RAM, OS 빌드, 설치 드라이브 여유 공간, GPU, NPU, ONNX Runtime provider를 감지한다. `psutil`·`onnxruntime`·NVML은 선택 의존성이며 import 실패가 감지 실패로 끝나면 안 된다.
- NVIDIA VRAM은 설치 전 `nvidia-smi --query-gpu=name,uuid,memory.total,driver_version,compute_cap --format=csv,noheader,nounits`로 읽고, 런타임에서는 가능하면 NVML로 보강한다. `Win32_VideoController.AdapterRAM`은 uint32라 4GiB 이상을 정확히 표현할 수 없으므로 등급 판정에 단독 사용하지 않는다.
- CUDA 자동 등급은 Compute Capability 7.0 이상과 실제 모델 로드 성공을 요구한다. `nvidia-smi`가 없거나 VRAM/CC를 확인할 수 없으면 `vramBytes:null`로 두고 GPU를 자동 선택하지 않는다.
- NPU는 `Win32_PnPEntity`의 장치 ID를 `npu-catalog.json`과 대조하고, ONNX Runtime provider와 Windows 빌드를 함께 확인한다. WMI에서 TOPS를 직접 읽는다고 가정하지 않으며 카탈로그에 없으면 `tops:null`로 두고 자동 NPU를 켜지 않는다.
- `installer/hardware_probe.py`가 설치 전에 CPU/RAM/디스크/GPU/NPU/OS를 감지해 `hardware.json`을 쓴다. `candidates`는 provider와 무관하게 설치할 후보 lock을 정하고, 환경 설치 후 `--python <env python>`으로 provider를 다시 조사한 뒤 `setup_runtime.py`가 최종 프로파일을 선택한다.
- `local-runtime.json`에 `hardwareTier`, `hardwareProfile`, `installedProfiles`, `profileRuntimes`, `diarizationAvailable`, `asrDevice`, `diarizationDevice`, `asrModel`, `accelerationMode`, `fallbackReason`을 기록한다. `pipeline.json`에는 요청 장치·실제 사용 장치와 CPU 폴백 모델을 기록한다.

### 5.2 최소 사양과 분기

| 등급 | 최소 하드웨어(제안) | ASR 경로 | 화자 분석 | 동시 처리 | 비고 |
|---|---|---|---|---|---|
| CPU | x64 4코어/8스레드, RAM 16GB, 여유 디스크 12GB | `faster-whisper small` int8, CPU | CPU | RAM 32GB 이상에서만 이전 회의 후처리 동시 실행 | GPU/NPU가 없거나 인식 실패 시 기본 |
| CPU 확장 | 8코어/16스레드, RAM 32GB, 여유 디스크 12GB | `medium` int8 후보, 벤치마크 통과 시 | CPU | ASR 우선, 무거운 작업 1개 | 자동 상향은 품질·RTF 검증 후 |
| NPU-Intel | Windows 11 24H2(build 26100)+, Intel Core Ultra, NPU 40+ TOPS, RAM 16GB, 여유 디스크 14GB | OpenVINO Plugin EP + 검증된 Whisper ONNX. 인코더 우선, 디코더는 검증 후 | CPU | CPU와 동일 | NPU 드라이버·EP·모델/캐시가 모두 일치할 때만 자동 선택 |
| NPU-AMD | Windows 11 24H2(build 26100)+, Ryzen AI 300/400, NPU 40+ TOPS, RAM 16GB, 여유 디스크 14GB | VitisAI EP + 검증된 Whisper ONNX. 인코더 우선 | CPU | CPU와 동일 | Ryzen AI Software·드라이버·컴파일 캐시 필요 |
| GPU 4GB | NVIDIA CC 7.0+, VRAM 4GB, RAM 16GB, 여유 디스크 16GB | `small` 기본, `medium`은 검증 후. CUDA `int8_float16` | CPU | GPU ASR 작업 1개 | VRAM 4GB 미만/미확인은 CPU 등급 |
| GPU 6GB | 위와 같음, VRAM 6GB | `large-v3`, CUDA `int8_float16` | CPU | GPU ASR 작업 1개 | 화자 분석은 CPU |
| GPU 8GB | VRAM 8GB | `large-v3`, CUDA `int8_float16` 또는 `float16` | CPU 기본 | ASR과 화자 분석을 동시에 GPU에 올리지 않음 | CUDA 화자 분석은 별도 검증 후 opt-in |
| GPU 12GB | VRAM 12GB | `large-v3`, CUDA `float16`/`int8_float16` | 긴 오디오 검증을 통과하면 CUDA, 아니면 CPU | 순차 실행 기본 | 동시 GPU 상주는 허용하지 않음 |
| GPU 16GB+ | VRAM 16GB 이상, RAM 32GB 권장 | `large-v3`, CUDA `float16`/`int8_float16` | CUDA | 결합 피크 시험을 통과한 경우에만 ASR 1개 + 화자 분석 1개 | `postprocessConcurrency=auto`에서도 제한적으로만 허용 |

- Qualcomm QNN의 Windows Python NPU 추론은 ARM64 경로이므로 **현재 x64 범위에서 Qualcomm NPU 자동 가속을 제외**한다. ARM64 런타임을 별도 지원할 때만 재검토한다.
- NPU는 Windows 10 지원 대상으로 두지 않는다. Intel/AMD NPU는 벤더별 실험 등급이며 검증 전에는 CPU로 폴백한다.
- AMD/Intel GPU는 1차에서 CUDA GPU 등급으로 취급하지 않는다. DirectML은 NPU가 아니라 GPU 경로이므로 별도 PoC 후 추가한다.
- VRAM 등급은 `nvidia-smi`의 MiB 값을 기록하고 GB/GiB 표기 오차와 드라이버 예약 영역을 고려해 경계값을 판정한다. 최종 등급은 실제 모델 로드와 OOM 시험으로 확정한다.
- `validation.gpuDiarization`과 `validation.gpuConcurrent`는 기본값이 false다. 12GB CUDA 화자 분석과 16GB 동시 GPU 후처리는 각각 긴 오디오·결합 피크 E2E를 통과한 빌드에서만 true로 켠다.
- 사용자가 `가속 모드`를 `CPU`, `GPU`, `NPU`로 강제할 수 있지만, OS·벤더·CC·TOPS·provider·최소 사양을 만족하지 않으면 경고 후 CPU로 폴백한다.

### 5.3 오프로딩 범위

- **NPU:** 검증된 ASR ONNX 서브그래프만 오프로드한다. 1차는 인코더를 우선하고 디코더는 연산자·정확도·지연 검증 후 추가한다. 오디오 리샘플링, VAD, log-Mel/특징 추출, 토큰화·생성 제어, 화자 분리, 로컬 LLM은 CPU에 남긴다. `faster-whisper`/CTranslate2는 NPU를 사용하지 않으므로 NPU 등급은 별도 ONNX Whisper 모델과 벤더 EP가 필요하다.
- **GPU:** ASR은 `faster-whisper` CTranslate2 CUDA를 사용한다. 오디오 디코딩·특징 추출·생성 제어는 CPU에 남긴다. 화자 분리는 8GB에서 CPU를 기본으로 하고, 12GB는 긴 오디오 검증 후 순차 CUDA, 16GB 이상은 결합 피크 검증 후 제한적 동시 실행을 허용한다.
- **CPU:** ASR과 화자 분석을 모두 CPU에서 실행한다. NPU/GPU가 있어도 드라이버·EP·모델이 준비되지 않으면 이 경로로 폴백한다.

### 5.4 런타임 폴백

- `asrDevice`/`diarizationDevice`가 요청한 장치를 사용할 수 없으면 `fallbackReason`을 기록하고 CPU로 재시도한다.
- CUDA OOM은 GPU 작업을 중단하고 `pipeline.json`의 `cpuFallback` 모델로 재시도한다. 녹음·원문·기존 전사 결과는 보존한다.
- NPU EP 로드·모델 컴파일·캐시 검증 실패는 설치 실패로 만들지 않는다. CPU 프로파일을 함께 설치해 즉시 폴백한다.
- 설치 시점의 모델 검사 실패는 `local-runtime.json`의 활성 `hardwareProfile`/`hardwareTier`/`asrDevice`를 `cpu`로 낮추고 `fallbackReason`을 남긴다. 런타임 OOM은 `pipeline.json`에 `requestedAsrDevice`, 실제 `asrDevice`, `fallbackReason`을 남기고, `local-runtime.json`에는 `lastFallbackReason`만 기록해 사용자가 고른 프로파일을 조용히 바꾸지 않는다.
- `pipeline.json`의 실제 백엔드·모델·장치를 복구 시 그대로 사용해 조용히 다른 모델로 바뀌지 않게 한다.

### 5.5 설치기 분기

- `installer/hardware_probe.py`가 1차로 CPU/RAM/디스크/GPU/NPU/OS를 감지해 `hardware.json`을 만든다. 아직 Python 환경이 없으므로 ONNX provider는 비어 있을 수 있다.
- 설치기는 후보에 따라 CPU 기본 lock과 NVIDIA CUDA lock 또는 Intel/AMD NPU lock을 선택한다. **CPU 폴백 환경과 작은 ASR 모델은 항상 함께 설치한다.**
- 환경 설치 후 `hardware_probe.py --python <env python>`으로 `onnxruntime.get_available_providers()`와 실제 장치 배치를 확인하고 최종 `hardwareTier`를 확정한다.
- `installer/recipes/windows-x64.json`은 `hardwareProfiles`에 등급별 `asrBackend`, `asrModel`, `computeType`, `diarizationDevice`, `locks`, `minRamGb`, `minVramMb`, `minDiskGb`, `fallback`을 둔다.
- PowerShell/Inno 설치기는 감지된 등급을 보여주고 `자동(권장)`, `CPU만`, `NVIDIA GPU`, `NPU(지원 시)` 중 선택하게 한다.
- 선택한 등급이 최소 사양에 미달하면 설치를 중단하지 않고 CPU 프로파일로 낮춘 뒤 이유를 표시한다.
- NPU lock은 `requirements-asr-windows-npu-intel.lock`과 `requirements-asr-windows-npu-amd.lock`으로 분리한다. Qualcomm lock은 x64에서 만들지 않는다. 검증되지 않은 벤더는 CPU 폴백만 제공한다.
- NPU 모델 변환·양자화·컴파일은 설치기에서 수행하지 않는다. 검증된 ONNX/EPContext/컴파일 캐시를 모델 자산으로 배포하고, 사용자 PC에서는 로드와 무음 추론만 검사한다.

### 5.6 CPU 전용·NVIDIA CUDA 프로파일 분리 구현

CPU와 GPU를 서로 다른 제품이나 코드베이스로 나누지 않는다. 하나의 녹음·전사·화자 분석 파이프라인을 유지하고, 하드웨어 프로파일이 **백엔드·모델·연산 장치·설치 자산·검증 범위**만 결정한다. CPU 프로파일은 항상 설치되는 기본 경로이고, NVIDIA CUDA 환경에서는 CUDA 프로파일을 추가로 설치해 선택한다.

#### 공통 계층과 프로파일 경계

- `worker/asr_backend.py`의 백엔드 팩토리가 `backend`, `device`, `compute_type`, `providers`를 받는다. CPU는 `faster-whisper` + `device='cpu'`, `compute_type='int8'`, GPU는 같은 백엔드 클래스에 `device='cuda'`, `compute_type='int8_float16'` 또는 `float16`을 넘긴다. 백엔드 코드는 하나이고 런타임 설정만 다르다.
- 모델 선택은 경로가 아니라 프로파일 키(`small`, `medium`, `large-v3` 등)로 한다. `installer/recipes/windows-x64.json`의 `hardwareProfiles.cpu`와 `hardwareProfiles.gpu-cuda`가 각각 모델 키, lock 파일, compute type, 예상 저장 공간, 검증 상태를 정의하고 실제 경로는 `local-runtime.json`에 기록한다.
- `local-runtime.json`의 `installedProfiles`와 `profileRuntimes`에 CPU와 CUDA 런타임을 함께 기록한다. GPU 장치가 감지되지 않거나 CUDA DLL 로드가 실패해도 `profileRuntimes.cpu`로 바로 시작할 수 있어야 한다.
- `pipeline.json`에는 요청한 프로파일과 실제 사용한 `asrBackend`, `asrModel`, `asrDevice`, `asrComputeType`, `hardwareProfile`, `hardwareTier`, `fallbackReason`을 기록한다. 재개·재전사·복구는 이 기록을 따르고, 모델이나 장치가 준비되지 않았을 때 임의로 다른 모델로 바꾸지 않는다.

#### 프로파일별 설치 자산

| 항목 | CPU 프로파일 | NVIDIA CUDA 프로파일 |
| --- | --- | --- |
| 설치 필요성 | 항상 기본 설치 | NVIDIA GPU + CC 7.0 + VRAM 확인 시 선택 설치 |
| ASR 백엔드 | `faster-whisper` CPU `int8` | `faster-whisper` CUDA `int8_float16` 또는 `float16` |
| ASR 모델 | 4코어/16GB 기준 `small`, 8코어/32GB 검증 후 `medium` | VRAM 4GB `small`, 6GB+ `large-v3` 후보, 실제 모델 로드·OOM 검증 후 확정 |
| CUDA 라이브러리 | 없음 | CUDA 12용 cuBLAS·cuDNN 9 DLL을 lock한 버전으로 함께 설치·검증 |
| 화자 분석 | pyannote CPU | 기본 CPU, 12GB+ 긴 오디오 검증 후 순차 CUDA 허용 |
| 동시 처리 | RAM 32GB+에서 제한적 이전 회의 후처리 | 16GB+ 결합 피크 검증 전까지 GPU 작업 1개만 허용 |
| 설치 크기·디스크 | CUDA 자산 없는 경량 패키지 | 모델·CUDA 자산 포함 별도 lock/아카이브 |

- GPU 프로파일을 설치하더라도 **CPU 프로파일(최소 모델 포함)을 항상 함께 설치**한다. GPU 드라이버 교체·노트북 외장 GPU 분리·OOM 상황에서 사용자가 재설치 없이 계속 녹음·전사할 수 있어야 한다.
- Windows ARM64는 1차 대상이 아니다. AMD/Intel GPU의 DirectML 경로는 CUDA 프로파일과 별개의 후속 PoC로 두고, Intel/AMD NPU는 40+ TOPS·Windows 11 24H2+·검증된 EP/모델이 모두 확인될 때만 실험 등급으로 켠다. Qualcomm QNN은 x64에서 제외한다.

#### 감지·선택·폴백

- 설치 전 `installer/hardware_probe.py`가 `nvidia-smi --query-gpu=name,uuid,memory.total,driver_version,compute_cap`과 CPU/RAM/디스크를 조사해 `hardware.json`을 만든다. `Win32_VideoController.AdapterRAM`은 4GiB 이상을 정확히 표현하지 못하므로 VRAM 판정에 단독 사용하지 않는다.
- 드라이버·VRAM·Compute Capability를 확인할 수 없거나 `nvidia-smi`가 실패하면 GPU를 자동 선택하지 않고 CPU 후보만 설치한다. 설치 후 실제 CUDA 장치 생성·모델 로드·무음 추론 검증이 실패해도 설치는 중단하지 않고 활성 프로파일을 CPU로 낮추며 `fallbackReason`을 남긴다.
- CUDA OOM·cuDNN/cuBLAS 로드 실패·드라이버 오류가 발생하면 진행 중인 GPU 작업을 중단하고 같은 요청을 CPU `int8` 모델로 한 번 재시도한다. 녹음 원본, 이미 확보한 전사·화자 결과, 복구용 큐는 보존한다.
- 사용자는 설정에서 `자동(권장)`, `CPU만`, `NVIDIA GPU`를 고를 수 있다. 강제한 프로파일이 하드웨어·검증 조건을 만족하지 않으면 조용히 실행하지 않고 CPU 폴백 이유를 표시한다.
- GPU와 CPU 프로파일을 오가도 녹음 세션과 원본 파일 형식은 같다. 전사 결과의 `asrModel`·`asrBackend` 차이는 `pipeline.json`과 단계 지문에 남겨 캐시가 다른 모델의 결과를 재사용하지 않게 한다.

#### 검증 매트릭스와 CI

- **CPU 자동 검증:** `windows-latest` GitHub-hosted 러너에서 플랫폼 경로·잠금·ACL·CPU `faster-whisper` 계약·설치기 dry-run·패키지 검증을 실행한다.
- **GPU 별도 검증:** GitHub-hosted Windows 러너에는 NVIDIA GPU가 없으므로 self-hosted Windows GPU 러너 또는 실제 장비에서 CUDA/cuDNN DLL, 모델 로드, 무음 추론, 마이크 녹음 전사, VRAM 4/6/8/12/16GB 경계, OOM→CPU 폴백, 재시작 후 프로파일 복원을 검증한다. GPU 자동 테스트가 없는 PR은 GPU 릴리스 후보로 표시하지 않는다.
- **공통 회귀:** 두 프로파일 모두에서 마이크 녹음, 원본 보존, 한국어/영어 전사, `recording.wav` 재생, 업데이트 후 런타임 재사용, 프로파일 불일치 시 경량 업데이트 거부를 검사한다.
- 각 릴리스의 `windows-x64` 번들 manifest에는 CPU 패키지와 GPU 선택 자산의 이름·크기·SHA-256·CUDA/cuDNN 버전·모델 리비전을 분리해 기록한다.

## 6. 사용자 경험

### Windows 최초 설치

1. GitHub Release에서 `LocalMeetingSetup-<version>-windows-x64.exe` 또는 ZIP을 받는다.
2. 설치기를 실행하면 감지된 CPU/NPU/GPU 등급과 `자동(권장)`, `CPU만`, `NVIDIA GPU`, `NPU(지원 시)` 선택을 보여준다. 확인 후 `%LOCALAPPDATA%`에 Python·모델·지원 파일을 준비한다.
3. Obsidian으로 돌아와 **자동으로 다시 연결**을 누른다.
4. 플러그인이 `windows-x64` 런타임과 `hardwareProfile`을 찾고, macOS용 런타임이 있으면 사용하지 않는다.

### 업데이트

- 경량 업데이트 ZIP은 지원 파일만 교체하고 모델·환경을 재사용한다.
- `platform`, `backend`, 모델 리비전이 다르면 경량 업데이트를 거부하고 전체 설치를 안내한다. 설치된 `installedProfiles` 안의 활성 프로파일 전환은 허용하지만, 새 프로파일·lock·모델 스펙이 필요하면 설치기를 다시 실행한다.
- macOS와 Windows 자산이 섞이면 `supportStatus`가 `incompatible`을 반환한다.

### 미지원 기능 표시

- Windows에서 캘린더 native helper, 앱별 오디오, warm ASR가 필요하면 해당 버튼을 숨기거나 “Windows에서는 아직 지원하지 않음”을 표시한다.
- Qualcomm NPU는 “Windows x64 미지원, ARM64 지원 시 재검토”로 표시하고, DirectML을 NPU 가속으로 표시하지 않는다.
- macOS 전용 권한 안내 문구를 Windows에서는 보여주지 않는다.

## 7. 테스트 전략

### 자동 테스트

- `tests/platform.test.ts`: `platformFor('windows-x64', 'C:\\Users\\me', {LOCALAPPDATA:'D:\\Local'})` 경로, `isPathInside` 대소문자·드라이브·상위 경로.
- `tests/support-files-windows.test.ts`: `%LOCALAPPDATA%` support root, 플랫폼별 필수 파일, macOS/Windows 혼용 거부.
- `tests/local-runtime-windows.test.ts`: `Scripts/python.exe`, `schemaVersion:2`, 플랫폼 불일치 거부.
- `tests/installer-actions-windows.test.ts`: Windows 자산 이름 인식, macOS DMG 거부.
- `tests/test_platform.py`: `runtime_root`, `python_executable`, `rss_bytes`, `file_lock`, 권한 함수의 플랫폼별 동작.
- `tests/test_asr_backend.py`: 백엔드 팩토리가 `pipeline.json`의 `asrBackend`를 존중하고, 모르는 백엔드를 거부.
- `tests/test_windows_capture.py`: 실제 장치 없이 WASAPI/loopback 백엔드를 mock으로 검증.
- `tests/hardware.test.ts`, `tests/test_hardware.py`: CPU/NPU/GPU 등급, Qualcomm x64 제외, Windows 빌드·TOPS·provider 불명 시 CPU 폴백, VRAM 경계와 CC 7.0 미만 폴백.
- Windows CI에서 `npm test`, Python 단위 테스트, `npm run build`, 설치기 dry-run을 실행한다.

### 수동 E2E

- Windows 10 22H2와 Windows 11 x64, 관리자 권한 없는 계정, 경로에 공백·한글이 포함된 사용자 이름.
- 최초 설치 → Obsidian 연결 → 마이크 녹음 → 한국어/영어 전사 → 노트 저장.
- 시스템 오디오 루프백, 화자 구분 on/off, 재시작 후 복구, 경량 업데이트.
- 오프라인 설치, 네트워크 차단, 디스크 부족, 설치 취소, 기존 macOS 런타임이 있는 폴더와의 혼용.
- CPU만 있는 환경, Intel/AMD NPU 환경, NVIDIA GPU 환경의 처리 시간·메모리·실제 NPU/GPU 오프로드 비율 기록.
- VRAM 4/6/8/12/16GB 경계, CUDA OOM, EP 로드 실패, CPU 폴백과 녹음·원문 보존 확인.

## 8. 위험과 대응

| 위험 | 영향 | 대응 |
|---|---|---|
| MLX 대체 ASR의 한국어 품질 저하 | 전사 품질 하락 | `faster-whisper`/`whisper.cpp`를 같은 fixture로 비교하고 기준 미달이면 Windows 출시를 보류 |
| pyannote의 Windows/CUDA 설치 불안정 | 화자 구분 실패 | CPU를 기본으로 검증하고, 필요하면 화자 구분 없이 설치하는 `asr-only` 제공 |
| WASAPI 루프백의 장치별 편차 | 시스템 오디오 누락 | 마이크는 항상 유지하고 루프백 실패 시 마이크만으로 계속 |
| NPU 벤더별 EP·모델 차이 | NPU 가속 실패 또는 설치 실패 | CPU 프로파일을 함께 설치하고, Intel/AMD만 개별 검증. Qualcomm x64는 제외 |
| VRAM 부족/OOM | 전사·화자 분석 중단 | VRAM 등급별 모델을 선택하고 CPU로 폴백, 녹음·원문 보존 |
| Windows Defender SmartScreen | 설치 차단 | Authenticode 서명과 서명 검증을 릴리스 게이트로 둠 |
| 경로·권한 차이 | 복구/삭제 실패 | `path.relative` 기반 검증, ACL PoC, 공백·한글·긴 경로 테스트 |
| macOS 회귀 | 기존 사용자 피해 | macOS 테스트를 그대로 유지하고 플랫폼별 자산을 섞지 않음 |

## 9. 단계별 완료 기준

1. **추상화 완료:** macOS에서 `npm run check`가 그대로 통과하고, Windows 경로 단위 테스트가 추가된다.
2. **설치 PoC 완료:** Windows에서 하드웨어 감지와 등급별 지원 패키지 설치·검증·삭제가 되고, 플러그인이 `windows-x64` 런타임과 가속 등급을 인식한다.
3. **기능 PoC 완료:** 마이크 녹음과 한국어/영어 전사가 Windows에서 동작하고, 결과가 `meeting.json`과 노트에 저장된다.
4. **패키지 완료:** Windows ZIP/EXE, 체크섬, 서명, 경량 업데이트가 검증된다.
5. **릴리스 후보:** Windows 수동 E2E와 macOS 회귀가 모두 통과하고 문서가 갱신된다.

## 10. 확정하지 않은 사항

- Windows ASR 최종 모델과 백엔드. PoC 벤치마크 후 결정한다.
- Intel/AMD NPU의 ONNX 모델·EP 조합과 실제 오프로드 범위. Windows 11 24H2 Intel/AMD 기기에서 검증한다.
- GPU VRAM 등급별 모델/동시 처리 임계값. 8/12/16GB 경계와 긴 오디오 OOM 시험으로 확정한다.
- CPU/NPU/GPU의 RAM·디스크 제안값. 실제 설치 크기와 회의 길이별 피크로 확정한다.
- WASAPI 루프백을 Python 라이브러리로 할지 네이티브 helper로 할지. 안정성 PoC 후 결정한다.
- Authenticode 인증서 발급 주체와 서명 인프라. 릴리스 전에 별도로 준비한다.
- 앱별 오디오 캡처와 Windows 캘린더 통합의 구체적인 일정. 1차 범위 밖이다.
