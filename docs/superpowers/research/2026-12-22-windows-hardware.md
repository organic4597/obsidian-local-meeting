# Windows 노트북 CPU/NPU/GPU 가속 1차 자료 조사

- 조사일: 2026-12-22
- 대상: Windows 10/11 x64, Python 3.11 사이드카를 사용하는 Local Meeting의 ASR·화자 분석 하드웨어 등급화
- 범위: 공식 문서·공식 저장소·공식 패키지 메타데이터만 사실 근거로 사용. 구현이나 벤치마크는 수행하지 않음.
- 한 줄 결론: **CPU를 기본 지원선으로 두고, NVIDIA CUDA를 1차 가속 경로로 삼는 것이 가장 안전하다. NPU는 Copilot+라는 이름만으로 통합 지원할 수 없고 Intel/AMD/Qualcomm별 EP·모델·OS·아키텍처를 각각 검증해야 하는 실험적 등급이다. DirectML은 NPU 경로가 아니라 GPU 경로다.**

## 표기와 판정 기준

- **[공식]**: 제조사/프로젝트의 공식 문서나 소스가 직접 명시한 요구사항·지원 범위.
- **[제안]**: 공식 요구사항이 아니라, 본 앱의 지원 등급을 정하기 위해 보수적으로 제안하는 수치·정책. 실제 기기에서 OOM·성능·설치 크기 검증 전에는 확정 사양이 아님.
- **[미검증]**: 공식 문서만으로 확인되지 않아 실제 하드웨어/패키지 조합 시험이 필요한 사항.
- 특히 아래의 **RAM/VRAM/디스크/코어 수치는 앱 고유의 요구사항이 아니라 모두 [제안]**이다. 공식 벤치마크 수치는 최소 사양이 아니라 제안의 참고 근거로만 사용한다.

---

## 1. Microsoft Copilot+ PC, Windows ML, DirectML

### 1.1 Copilot+ PC의 40+ TOPS와 16GB RAM

- **[공식]** Microsoft의 Windows 11 사양은 Copilot+ PC의 추가 최소 하드웨어로 **40+ TOPS NPU, 16GB DDR5/LPDDR5 RAM, 256GB SSD/UFS**를 명시한다. 프로세서는 AMD Ryzen AI 300/400, Intel Core Ultra 200V/300V, Snapdragon X 시리즈로 한정해 나열한다. 40+ TOPS NPU가 있어도 RAM이나 저장소가 부족하면 Copilot+ PC가 아니라고 설명한다. ([Microsoft Windows 11 specifications — Minimum system requirements for Copilot+ PCs](https://www.microsoft.com/en-us/windows/windows-11-specifications))
- **[공식]** Copilot+ PC 개발자 가이드도 많은 Windows AI 기능이 40+ TOPS NPU를 요구한다고 설명한다. ([Microsoft Copilot+ PCs developer guide](https://learn.microsoft.com/en-us/windows/ai/npu-devices))
- **해석:** 위 16GB/256GB는 **Copilot+ 기기 범주의 요건**이지 Local Meeting의 최소 RAM이나 여유 디스크 요건이 아니다. 본 앱의 NPU 등급을 Copilot+급으로 제한하는 것은 [제안]이며, 256GB를 앱의 필요 디스크로 전용해서는 안 된다.

### 1.2 Windows ML/ONNX Runtime의 NPU 경로

- **[공식]** Microsoft는 NPU 접근의 권장 방식을 DirectML에서 **Windows ML**로 전환했다고 명시한다. Windows ML은 ONNX Runtime을 추론 엔진으로 사용하며, Qualcomm QNN·Intel OpenVINO·AMD VitisAI 같은 벤더 EP를 통해 NPU/GPU/CPU를 가속한다. 하드웨어를 조회하고 적절한 EP를 선택하며, 실패 시 다른 장치로 폴백할 수 있다. ([Copilot+ PC 개발자 가이드](https://learn.microsoft.com/en-us/windows/ai/npu-devices), [Windows ML 개요](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/overview))
- **[공식]** Windows ML의 실리콘-EP 매핑은 NPU를 **OpenVINO(Intel), QNN(Qualcomm), VitisAI(AMD)**로 제시한다. ([Windows ML — Accelerate AI models](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/accelerate-ai-models))
- **[공식]** Windows ML에 포함되는 것은 CPU, 레거시 DirectML, 실험적 Windows ML CG EP이고, QNN/OpenVINO/VitisAI 등은 필요 시 내려받는 별도 EP다. 하드웨어 최적화 NPU EP는 **Windows 11 24H2(build 26100) 이상**과 장치/드라이버 호환성이 필요하다. ([Windows ML execution providers](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers))
- **[공식]** Windows ML에서는 `GetEpDevices`/`get_ep_devices()`로 EP 장치를 열거하고 `HardwareDevice.Type == NPU`로 필터링할 수 있다. 장치 목록은 EP·드라이버 업데이트로 바뀔 수 있으므로 런타임에 다시 조회해야 한다. ([Select execution providers using ONNX Runtime in Windows ML](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/select-execution-providers))
- **해석:** 네이티브 Python 사이드카에서는 Windows ML과 별개로 각 벤더의 Python EP 패키지·드라이버·모델 변환 경로를 검증해야 한다. Windows ML의 EP 자동 획득만 근거로 Python 런타임의 NPU 지원을 단정할 수 없다.

### 1.3 DirectML은 NPU 경로가 아님

- **[공식]** Microsoft는 DirectML을 **DirectX 12 기반 GPU 실행용 저수준 ML API**로 정의하고, Windows ML의 레거시 GPU EP이며 **NPU 실행 경로가 아니라고 명시**한다. ([Choose your Windows AI solution — Terminology decoder](https://learn.microsoft.com/en-us/windows/ai/windows-ai-comparison))
- **[공식]** ONNX Runtime DirectML EP도 DirectX 12 capable GPU를 요구하며, 지원 예시로 NVIDIA/AMD/Intel/Qualcomm **GPU**를 나열한다. 현재 DirectML은 sustained engineering 상태이고 새 Windows 프로젝트에는 WinML을 권고한다. ([ONNX Runtime DirectML EP](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html))
- **결론:** DirectML을 “NPU 가속” 또는 “모든 Copilot+ NPU 가속”의 근거로 사용하면 안 된다. AMD/Intel/NVIDIA/Qualcomm의 **DirectX 12 GPU**를 대상으로 한 별도 GPU 경로로만 취급해야 한다.

---

## 2. ONNX Runtime 벤더 EP: QNN·OpenVINO·Vitis AI

| EP | Windows/Python 지원 — 공식 근거 | NPU 실행에 필요한 조건 — 공식 근거 | x64 계획에 대한 의미 |
|---|---|---|---|
| **Qualcomm QNN** | 현재 QNN EP 저장소는 Python wheel의 **Windows ARM64 = on-device inference**, **Windows x86_64 = AOT compilation/quantization**으로 구분한다. Python 3.11–3.14, NumPy 1.25.2 또는 1.26.4+를 명시한다. ([QNN EP README — Platform Support/Install](https://github.com/onnxruntime/onnxruntime-qnn), [QNN EP 문서](https://onnxruntime.ai/docs/execution-providers/QNN-ExecutionProvider.html)) | HTP 백엔드가 NPU로 오프로드한다. HTP는 양자화 모델만 지원하고 동적 shape를 고정해야 하며, Loop/If 등 미지원 연산이 있다. Windows ML 경유 시 Snapdragon X Elite/Plus와 NPU 드라이버 30.0.140.0+ 요구가 명시돼 있다. ([QNN EP — HTP/model requirements](https://onnxruntime.ai/docs/execution-providers/QNN-ExecutionProvider.html), [Windows ML EP 요구사항](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers)) | **현재 x64 Python 런타임에서는 Qualcomm NPU를 자동 가속 대상으로 삼을 수 없다.** ARM64 네이티브 런타임을 별도 제품 범위로 추가할 때만 재검토한다. x64 wheel이 있어도 NPU 추론용이 아니라 변환/AOT용이라는 점이 중요하다. |
| **Intel OpenVINO** | 현재 권장 경로는 내장형이 아니라 **OpenVINO Plugin EP**다. `onnxruntime-ep-openvino` wheel은 Windows x64와 Linux x86_64용이며 Python 3.10+, ONNX Runtime 1.23+를 요구한다. OpenVINO/TBB 런타임이 wheel에 포함된다. ([OpenVINO Plugin EP User Guide](https://github.com/onnxruntime/onnxruntime-ep-openvino/blob/main/docs/UserGuide.md), [PyPI 공식 메타데이터](https://pypi.org/project/onnxruntime-ep-openvino/)) | Intel Core Ultra의 AI Boost NPU를 `NPU` 장치로 열거하며 NPU 드라이버가 필요하다. 정적 shape가 선호되고 동적 차원은 `reshape_input`으로 제한할 수 있다. 미지원 연산은 CPU EP에 남는다. 기존 내장형 OpenVINO EP는 deprecated이고 Plugin EP가 권장된다. ([OpenVINO Plugin EP — Device support/Troubleshooting](https://github.com/onnxruntime/onnxruntime-ep-openvino/blob/main/docs/UserGuide.md), [ORT OpenVINO EP 안내](https://onnxruntime.ai/docs/execution-providers/OpenVINO-ExecutionProvider.html)) | **x64 Python에서 시도 가능한 1순위 Intel NPU PoC 경로**다. 다만 Whisper 인코더/디코더의 shape·연산자·정확도·CPU 폴백 비율을 모델별로 확인해야 한다. |
| **AMD Vitis AI** | ORT Vitis AI EP 표는 **AMD64 + Ryzen AI NPU + Windows**를 지원 대상으로 하고 Python API 예시를 제공한다. Ryzen AI Software 설치가 필요하다. 현재 Ryzen AI 1.9 설치 문서는 Windows 11 build 26100+, Python venv, NPU 드라이버를 요구한다. ([ORT Vitis AI EP](https://onnxruntime.ai/docs/execution-providers/Vitis-AI-ExecutionProvider.html), [Ryzen AI 설치 문서](https://ryzenai.docs.amd.com/en/latest/inst.html)) | INT8 또는 BF16 양자화를 지원한다. 세션 시작 시 모델을 컴파일하며 첫 컴파일은 몇 분 걸릴 수 있고 이후 캐시를 사용할 수 있다. Windows ML 경유 시 Adrenalin 25.6.3+ 및 NPU 드라이버 32.00.0203.280+ 요구가 명시돼 있다. ([ORT Vitis AI EP — Quantization/Runtime options](https://onnxruntime.ai/docs/execution-providers/Vitis-AI-ExecutionProvider.html), [Windows ML EP 요구사항](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers)) | **x64 Python에서 시도 가능한 AMD NPU 경로**다. Python 마이너 버전과 Ryzen AI 제공 venv의 조합을 고정하고, 첫 컴파일 시간과 캐시 배포 정책을 검증해야 한다. |

### EP 조사에서 나온 중요한 제약

1. **NPU 모델은 아무 ONNX 파일이나 되는 것이 아니다.** QNN은 양자화·정적 shape, OpenVINO는 정적/제한 shape 선호, VitisAI는 INT8/BF16과 사전 컴파일/캐시가 중요하다. ([QNN](https://onnxruntime.ai/docs/execution-providers/QNN-ExecutionProvider.html), [OpenVINO](https://github.com/onnxruntime/onnxruntime-ep-openvino/blob/main/docs/UserGuide.md), [VitisAI](https://onnxruntime.ai/docs/execution-providers/Vitis-AI-ExecutionProvider.html))
2. **EP가 설치됐다는 사실과 실제 NPU에 연산이 배치됐다는 사실은 다르다.** OpenVINO는 미지원 연산을 CPU에 남기고, QNN은 기본적으로 미지원 연산을 CPU EP로 폴백할 수 있다. 따라서 provider 목록뿐 아니라 실제 세션의 장치 배치/로그를 확인해야 한다. ([OpenVINO Plugin EP — Operator support](https://github.com/onnxruntime/onnxruntime-ep-openvino/blob/main/docs/UserGuide.md), [QNN EP — `session.disable_cpu_ep_fallback`](https://onnxruntime.ai/docs/execution-providers/QNN-ExecutionProvider.html))
3. **NPU 벤더별 락 파일을 분리하는 기존 방향은 타당하다.** 반대로 하나의 `onnxruntime` 패키지로 세 벤더를 모두 해결한다고 가정하면 안 된다.

---

## 3. faster-whisper / CTranslate2

### 3.1 Windows·CUDA·cuDNN 요구사항

- **[공식]** CTranslate2 Python wheel은 **Windows x86-64, Python 3.9+, Visual C++ runtime**을 요구한다. GPU 사용 시 CUDA 12.x가 필요하고, convolution 계층을 쓰는 음성 모델에는 cuDNN 안내를 별도로 둔다. ([CTranslate2 설치 문서](https://opennmt.net/CTranslate2/installation.html))
- **[공식]** faster-whisper의 현재 README는 GPU 실행에 **CUDA 12용 cuBLAS와 cuDNN 9**를 요구한다. 최신 CTranslate2는 CUDA 12/cuDNN 9만 지원하고, CUDA 12/cuDNN 8 조합은 CTranslate2 4.4.0으로 낮추는 우회책을 안내한다. ([faster-whisper README — Requirements/GPU](https://github.com/SYSTRAN/faster-whisper))
- **[공식]** CTranslate2 4.5.0 릴리스 노트도 “cuDNN 9 지원, 더 이상 cuDNN 8과 호환되지 않음”을 명시한다. ([CTranslate2 v4.5.0 release](https://github.com/OpenNMT/CTranslate2/releases/tag/v4.5.0))
- **문서 버전 차이 주의:** 조사일 현재 CTranslate2 4.9 설치 페이지는 CUDA 12.x와 함께 cuDNN 8 링크를 안내하는 반면, faster-whisper README와 CTranslate2 4.5.0 변경 이력은 cuDNN 9를 기준으로 한다. 따라서 “cuDNN 8/9 중 하나가 모든 버전에 정답”이라고 쓰지 말고, **실제 lock한 faster-whisper/CTranslate2 버전과 DLL 세트를 하나의 조합으로 검증**해야 한다. 1차 계획은 faster-whisper README에 맞춰 **CUDA 12 + cuBLAS + cuDNN 9 후보**로 두되, 설치 후 실제 Whisper 모델 로드를 게이트로 삼는 것이 안전하다. ([CTranslate2 설치 문서](https://opennmt.net/CTranslate2/installation.html), [faster-whisper README](https://github.com/SYSTRAN/faster-whisper))
- **[공식]** faster-whisper 1.2.1의 패키지 의존성은 `ctranslate2>=4.0,<5`, Python 3.9+다. Python 3.11 자체는 이 범위와 충돌하지 않는다. ([faster-whisper PyPI 공식 메타데이터](https://pypi.org/project/faster-whisper/))

### 3.2 CPU int8과 GPU float16/int8

- **[공식]** faster-whisper 사용 예시는 CPU `compute_type="int8"`, GPU `compute_type="float16"`, GPU `compute_type="int8_float16"`를 명시한다. ([faster-whisper README — Usage](https://github.com/SYSTRAN/faster-whisper))
- **[공식]** CTranslate2의 INT8은 x86-64 CPU의 Intel MKL/oneDNN 및 NVIDIA GPU에서 지원되고, FP16은 NVIDIA Compute Capability 7.0+에서 지원된다. INT8은 CC 7.0+ 또는 6.1에서 지원된다. 이는 “NVIDIA GPU가 있으면 모두 동일하게 FP16/INT8 가능”이 아님을 뜻한다. ([CTranslate2 Quantization — Supported types](https://opennmt.net/CTranslate2/quantization.html))
- **[공식]** CTranslate2의 하드웨어 지원 목록은 x86-64 CPU(SSE 4.1 이상), NVIDIA CUDA, AMD ROCm, Apple MPS를 나열하며 Windows NPU는 없다. ([CTranslate2 Hardware support](https://opennmt.net/CTranslate2/hardware_support.html))
- **결론:** faster-whisper/CTranslate2는 **CPU int8과 NVIDIA CUDA float16/int8_float16 경로**로 계획하고, NPU 경로로 간주하지 않는다.

### 3.3 공식 벤치마크가 말해주는 것과 말해주지 않는 것

- **[공식, 최소 사양 아님]** faster-whisper의 large-v2, 13분 오디오, RTX 3070 Ti 8GB, beam size 5 측정에서 FP16은 4,525MB, INT8은 2,926MB VRAM을 사용했다. 배치 8에서는 각각 6,090MB/4,500MB였다. ([faster-whisper README — Large-v2 model on GPU](https://github.com/SYSTRAN/faster-whisper))
- **[공식, 최소 사양 아님]** small, CPU, 8 threads 측정에서 INT8은 1,477MB RAM, INT8 배치 8은 3,608MB RAM을 사용했다. 같은 표의 FP32 small은 2,257MB였다. ([faster-whisper README — Small model on CPU](https://github.com/SYSTRAN/faster-whisper))
- **해석:** 이 수치는 특정 모델·오디오·배치·백엔드의 피크 사용량이지 4GB/6GB/8GB 보장선이 아니다. Windows 디스플레이 사용량, CUDA 컨텍스트, pyannote, 긴 오디오, 다른 프로세스까지 포함하면 더 큰 여유가 필요하다. 아래 등급 수치를 [제안]으로 표시하는 이유다.

---

## 4. pyannote.audio의 CPU/CUDA와 메모리

- **[공식]** `pyannote/speaker-diarization-community-1` 모델 카드는 파이프라인이 **기본 CPU에서 실행**되며, GPU는 `pipeline.to(torch.device("cuda"))`로 명시적으로 선택한다고 안내한다. ([공식 모델 카드 — Processing on GPU](https://huggingface.co/pyannote/speaker-diarization-community-1))
- **[공식]** pyannote.audio 저장소 README도 community-1 예시에서 `pipeline.to(torch.device("cuda"))`를 사용한다. CPU와 CUDA를 모두 선택할 수 있는 구조지만, 자동으로 빠른 장치를 선택하는 정책은 앱이 구현해야 한다. ([pyannote.audio README](https://github.com/pyannote/pyannote-audio))
- **[공식]** 현재 pyannote.audio는 Python 3.11+를 요구하고, 오디오 디코딩에 FFmpeg/TorchCodec이 필요하다. 따라서 프로젝트의 Python 3.11은 맞지만 Windows용 FFmpeg·torchcodec·torch/torchaudio 조합은 별도 설치 검증이 필요하다. ([pyannote.audio pyproject.toml](https://github.com/pyannote/pyannote-audio/blob/main/pyproject.toml), [pyannote.audio README — 설치](https://github.com/pyannote/pyannote-audio))
- **[공식] 메모리 관련:** `segmentation_batch_size`와 `embedding_batch_size`는 변경 가능하며 기본값은 1이다. 긴 오디오의 `Inference.aggregate()` 메모리 사용을 줄인 PR도 병합됐다. 이 PR의 기여자 측정에서는 6시간 이상 오디오에서 30GB+ RAM이 관찰됐고 최적화 후 9시간 파일에서 20GB 미만으로 줄었다고 보고하지만, 이는 특정 과거 버전의 사례이지 현재 버전의 보장 수치가 아니다. ([pyannote.audio CHANGELOG](https://github.com/pyannote/pyannote-audio/blob/main/CHANGELOG.md), [공식 저장소 PR #1713](https://github.com/pyannote/pyannote-audio/pull/1713))
- **[공식] 오디오 선로딩:** 모델 카드는 오디오를 메모리에 미리 올리면 처리가 빨라질 수 있다고 안내한다. 즉 속도 개선과 RAM 증가가 교환 관계이므로, 긴 회의를 무조건 preload하는 정책은 피해야 한다. ([공식 모델 카드 — Processing from memory](https://huggingface.co/pyannote/speaker-diarization-community-1))
- **공식 최소 RAM/VRAM은 확인되지 않음:** 공식 모델 카드·README·CHANGELOG에서 Windows x64 전용 지원 매트릭스나 “N GB VRAM 필요”라는 최소 사양은 확인하지 못했다. 이것은 미지원의 뜻이 아니라 **제조사가 하한을 보증하지 않는다**는 뜻이다.
- **비공식 위험 신호:** 공식 저장소 이슈에는 pyannote.audio 4.0.3의 72분 파일 처리에서 약 9.54GB allocated, 후속 측정에서 12.09GB reserved가 보고된 사례가 있다. 사용자 보고이고 공식 사양은 아니지만, 8GB에서 CUDA 화자 분석을 기본 활성화하거나 12GB에서 ASR과 동시 실행하는 설계가 위험할 수 있음을 보여준다. 배치 크기를 4로 낮춰 피크를 줄였다는 후속 보고도 있으므로, 실제 제품에서는 배치와 오디오 길이를 함께 시험해야 한다. ([공식 저장소 이슈 #1963 — 사용자 측정, 공식 사양 아님](https://github.com/pyannote/pyannote-audio/issues/1963))

---

## 5. Windows에서 NVIDIA VRAM을 감지하는 공식 방법

### 5.1 `nvidia-smi`

- **[공식]** NVIDIA는 64비트 Windows용 `nvidia-smi`를 제공하며, `--query-gpu`로 쉼표 구분 속성을 조회하고 `--format=csv,noheader,nounits`로 스크립트용 출력을 만들 수 있다. `memory.total`은 FB 메모리의 전체 크기다. 장치 선택은 재부팅 간 순서가 보장되지 않는 인덱스보다 UUID 또는 PCI bus ID를 권고한다. ([NVIDIA-SMI 공식 문서](https://docs.nvidia.com/deploy/nvidia-smi/index.html))
- 따라서 계획의 조회 후보인 다음 명령은 공식 인터페이스를 사용한다.

```powershell
nvidia-smi --query-gpu=name,uuid,memory.total --format=csv,noheader,nounits
```

- **[공식]** `nvidia-smi`는 내부적으로 NVML을 사용한다. NVIDIA는 `nvidia-smi` 출력은 하위 호환을 보장하지 않는 반면 NVML과 Python 바인딩은 하위 호환되므로, 유지보수되는 도구에는 NVML을 우선 선택지로 권고한다. ([NVIDIA-SMI 공식 문서 — Description](https://docs.nvidia.com/deploy/nvidia-smi/index.html))

### 5.2 NVML

- **[공식]** NVML의 `nvmlDeviceGetMemoryInfo()`는 장치의 used/free/reserved/total 메모리를 **바이트 단위**로 반환한다. 최신 문서에는 `nvmlDeviceGetMemoryInfo_v2()`도 있다. Python용 `nvidia-ml-py` 바인딩이 공식 안내돼 있다. ([NVML Device Queries](https://docs.nvidia.com/deploy/nvml-api/615/api/group__nvmlDeviceQueries.html), [NVML 개요](https://docs.nvidia.com/deploy/nvml-api/index.html))
- **계획상 권고 [제안]:** 설치기에서는 `nvidia-smi`를 1차로 사용하고, 플러그인/런타임에서는 가능하면 NVML을 사용한다. 실행 파일 부재·드라이버 오류·`N/A`·파싱 실패 시 `vramBytes=null`로 두고 GPU 등급을 자동 선택하지 않는다.

### 5.3 `Win32_VideoController.AdapterRAM`의 32비트 제한

- **[공식]** Microsoft의 `Win32_VideoController.AdapterRAM` 자료형은 **uint32**, 단위는 bytes다. ([Microsoft Win32_VideoController](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-videocontroller))
- **자료형에서 직접 도출되는 제한:** 부호 없는 32비트 정수의 최댓값은 4,294,967,295 bytes이므로 4GiB 이상의 VRAM을 하나의 정확한 바이트 수로 표현할 수 없다. 따라서 4GB 초과 여부를 판정하는 데 이 속성만 사용하면 안 된다. 초과 시 정확히 어떤 포화/래핑/드라이버별 값이 나오는지는 공식 클래스 문서가 보장하지 않으므로 실제 장치에서 추정하지 않는다.
- **[공식]** 같은 문서는 WDDM 비호환 하드웨어에서는 속성 값이 부정확할 수 있다고 경고한다. ([Win32_VideoController — 개요](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-videocontroller))
- **결론:** `AdapterRAM`은 GPU 이름/보조 정보 정도로만 쓰고, VRAM 등급은 **`nvidia-smi`/NVML 값 + CUDA 장치 생성 + 실제 모델 로드 시험**으로 결정한다. VRAM이 충분해 보여도 CUDA/cuDNN/드라이버가 실패하면 CPU로 폴백한다.

---

## 6. ONNX Whisper와 whisper.cpp의 NPU/DirectML/CUDA 지원

### 6.1 ONNX Whisper

“ONNX Whisper”는 단일 런타임 이름이 아니라 ONNX로 내보낸 Whisper 모델이다. 따라서 실제 지원 여부는 **모델 그래프 + ONNX Runtime EP + 벤더 드라이버/SDK**의 조합으로 판단해야 한다.

- **CUDA — [공식] 지원 경로 있음.** Microsoft의 Whisper ONNX 변환 문서는 FP32/FP16/INT8 CPU 및 CUDA 내보내기와 최적화를 안내한다. ([ONNX Runtime Whisper 변환 문서](https://github.com/microsoft/onnxruntime/blob/main/onnxruntime/python/tools/transformers/models/whisper/README.md))
- **DirectML — GPU 경로로는 가능하나 모델별 검증 필요.** ONNX Runtime의 DirectML EP는 공식 GPU EP이고, ONNX Runtime GenAI 지원표는 모델에 Whisper, 하드웨어 가속에 DirectML을 각각 “Supported now”로 나열한다. 그러나 이 프로젝트 전체 매트릭스가 모든 Whisper ONNX 그래프의 모든 연산자/융합 커널을 DirectML에서 보증한다는 뜻은 아니다. DirectML은 GPU이지 NPU가 아니며, 공식 Whisper 변환 문서의 provider 예시는 CPU/CUDA다. ([ORT DirectML EP](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html), [ONNX Runtime GenAI 지원표](https://github.com/microsoft/onnxruntime-genai), [Whisper 변환 문서](https://github.com/microsoft/onnxruntime/blob/main/onnxruntime/python/tools/transformers/models/whisper/README.md))
- **NPU — 벤더·모델별 공식 레시피는 있으나 일반 지원으로 단정할 수 없음.**
  - Microsoft Olive Recipes에는 Whisper-large-v3-turbo를 QNN EP로 변환·양자화하고 `QNNExecutionProvider`, `device_str="npu"`로 실행하는 공식 레시피가 있다. 다만 이는 특정 모델/툴체인 레시피이며 QNN의 ARM64 추론 조건을 없애지 않는다. ([Whisper-large-v3-turbo QNN EP 레시피](https://github.com/microsoft/olive-recipes/tree/main/openai-whisper-large-v3-turbo/aitk))
  - 같은 레시피 트리에는 OpenVINO NPU 워크플로 파일도 있다. ([OpenVINO NPU 워크플로 예시](https://github.com/microsoft/olive-recipes/tree/main/openai-whisper-large-v3-turbo/aitk))
  - AMD 공식 RyzenAI-SW도 Whisper ONNX 인코더/디코더를 NPU에서 실행하는 예제를 제공한다. Whisper-Base에서 인코더 연산 100%, 디코더 연산 93.4%를 NPU에 배치했다고 보고하지만, 첫 NPU 컴파일이 약 15분 걸릴 수 있다고 안내한다. ([AMD RyzenAI-SW Whisper 데모](https://github.com/amd/RyzenAI-SW/tree/main/Demos/ASR/Whisper))
- **변환 요구사항을 실행 최소 사양으로 혼동하지 말 것:** QNN 레시피의 30GB RAM/64GB 권장, 약 164GB 변환 데이터 공간은 **모델 변환·양자화 과정**의 요구사항이지 NPU 추론 시 최소 RAM/디스크가 아니다. ([QNN 레시피 — conversion requirements](https://github.com/microsoft/olive-recipes/tree/main/openai-whisper-large-v3-turbo/aitk))

### 6.2 whisper.cpp

조사일 현재 공식 `master` README 기준이다. 릴리스 태그별로 기능이 다를 수 있으므로 실제 채택 시 태그/커밋을 고정해야 한다.

- **CUDA — [공식] 지원.** NVIDIA GPU에서 cuBLAS와 자체 CUDA 커널을 사용하며 `GGML_CUDA=1` 빌드 경로를 제공한다. Windows도 MSVC/MinGW 지원 플랫폼으로 명시한다. ([whisper.cpp README](https://github.com/ggml-org/whisper.cpp), [NVIDIA GPU support](https://github.com/ggml-org/whisper.cpp#nvidia-gpu-support))
- **DirectML — 공식 문서화된 백엔드로 확인되지 않음.** 공식 README의 GPU/가속 백엔드 목록은 CUDA, Vulkan, ROCm, OpenVINO, VitisAI 등이며 DirectML 백엔드는 없다. 따라서 DirectML 가속을 whisper.cpp의 공식 지원으로 간주하지 않는다. 크로스벤더 GPU가 필요하면 공식 문서화된 Vulkan 경로를 별도 PoC로 비교하는 편이 낫다. ([whisper.cpp README](https://github.com/ggml-org/whisper.cpp), [Vulkan GPU support](https://github.com/ggml-org/whisper.cpp#vulkan-gpu-support))
- **AMD Ryzen AI NPU — [공식] 특정 벤더/모델 캐시 조건으로 지원.** Ryzen AI 300/400의 전용 NPU에서 VitisAI를 통해 Whisper 인코더를 오프로드할 수 있다. Windows 11과 Linux를 지원하며 XRT, FlexML 런타임, 미리 생성된 VitisAI 인코더 캐시가 필요하다. 캐시에 따라 인코더만 또는 인코더+cross-projection이 오프로드된다. ([whisper.cpp — AMD Ryzen AI NPU support](https://github.com/ggml-org/whisper.cpp#amd-ryzen-ai-npu-support))
- **Intel NPU — 현재 OpenVINO 안내만으로 일반화하면 안 됨.** whisper.cpp의 OpenVINO 절은 인코더 실행 대상을 x86 CPU와 Intel 내장/외장 GPU로 설명한다. Intel NPU를 공식 지원 대상으로 명시하지 않았으므로, OpenVINO가 NPU를 지원한다는 일반 사실만으로 whisper.cpp의 Intel NPU 지원을 추정하지 않는다. ([whisper.cpp — OpenVINO support](https://github.com/ggml-org/whisper.cpp#openvino-support))
- **메모리 참고치:** 공식 표의 모델별 대략적 메모리는 tiny 273MB, base 388MB, small 852MB, medium 2.1GB, large 3.9GB다. 디스크와 RAM을 구분한 표이며, 전체 회의 파이프라인의 최소 RAM은 아니다. ([whisper.cpp README — Memory usage](https://github.com/ggml-org/whisper.cpp#memory-usage))

---

## 7. CPU/NPU/GPU 등급별 최소 사양과 오프로딩 제안

### 7.1 공통 원칙

- **[제안]** 아래 표의 모든 코어/RAM/VRAM/디스크 수치는 앱의 지원·검증 등급을 위한 제안이다. 공식적인 앱 최소 사양이 아니다.
- **[공식 제약]** x64 CTranslate2의 실제 CPU 하한은 SSE 4.1이고, faster-whisper CPU INT8과 CUDA FP16/INT8 경로를 사용한다. ([CTranslate2 Hardware support](https://opennmt.net/CTranslate2/hardware_support.html), [faster-whisper README](https://github.com/SYSTRAN/faster-whisper))
- **[제안]** 모든 등급에 동일한 CPU 폴백 모델과 런타임을 설치한다. GPU/NPU 감지 실패·EP 로드 실패·모델 컴파일 실패·CUDA OOM은 녹음/전사 전체 실패가 아니라 CPU 재시도로 처리한다.
- **[제안]** NPU는 “Copilot+ 자동 가속”이 아니라 **검증된 벤더+SoC+EP+모델+캐시가 모두 일치할 때만 자동 선택**한다. 하나라도 불명확하면 CPU로 둔다.

### 7.2 CPU 등급

| 항목 | 제안 최소 사양 | ASR/화자 분석 경로 | 오프로딩·동시 처리 |
|---|---|---|---|
| **CPU 기본** | **x64 4코어/8스레드 [제안]**, **RAM 16GB [제안]**, **여유 디스크 12GB [제안]**, Windows 10/11 x64 | faster-whisper `small` + CPU `int8` [제안]. 실패 시 `base` int8로 하향 [제안]. pyannote는 CPU | ASR·화자 분석·VAD·특징 추출·클러스터링을 모두 CPU에서 수행. GPU/NPU가 없거나 인식 실패 시 기본 등급 |
| **CPU 확장 [제안]** | **8코어/16스레드, RAM 32GB [제안]** | 여유가 있으면 `medium` int8까지 허용하되 한국어/영어 품질·실시간 배율 검증 후 선택 | 이전 회의 후처리와 새 녹음 처리를 제한적으로 병행할 수 있으나 ASR 우선, 무거운 작업은 동시 1개로 제한 |

**근거와 한계:** 4코어/8스레드·16GB·12GB는 공식 수치가 아니다. 16GB는 Windows, Python, faster-whisper, pyannote, 오디오 버퍼를 함께 올리기 위한 보수적 시작점이고, 12GB는 런타임·모델·임시 파일·캐시를 위한 시작점이다. 공식 small CPU INT8 벤치마크가 1,477MB였더라도 그것만으로 앱 전체 16GB 필요성이 증명되지는 않는다. 실제 회의 길이와 동시 작업 수로 재측정해야 한다. ([faster-whisper CPU 벤치마크](https://github.com/SYSTRAN/faster-whisper))

### 7.3 NPU 등급 — 벤더별 실험 등급

| 항목 | 공통 제안 최소 사양 | 벤더별 추가 조건 | ASR/화자 분석 경로 |
|---|---|---|---|
| **NPU-Intel [제안]** | **Copilot+급 40+ TOPS NPU, RAM 16GB [제안: Copilot+ 정의를 앱 최소로 채택]**, **여유 디스크 14GB [제안]**, Windows 11 24H2 build 26100+ | Intel Core Ultra + NPU 드라이버 + OpenVINO Plugin EP + 검증된 Whisper ONNX/EPContext 캐시 | 검증된 ONNX Whisper 인코더를 우선 오프로드하고, 디코더는 연산자/정확도/지연 검증 후 추가. pyannote는 CPU |
| **NPU-AMD [제안]** | 위와 동일 | Ryzen AI 300/400 + Ryzen AI Software/NPU 드라이버 + VitisAI EP + 검증된 INT8/BF16 모델과 컴파일 캐시 | ONNX Whisper 또는 whisper.cpp의 검증된 인코더 경로를 우선 적용. AMD 공식 ONNX 예제처럼 디코더까지 배치하는 것은 별도 검증 후 허용. pyannote는 CPU |
| **NPU-Qualcomm** | **현재 Windows x64 범위에서는 자동 NPU 등급 제외 [제안]** | ARM64 네이티브 Python/설치 패키지와 QNN HTP 경로를 별도 지원할 때만 재검토 | x64 앱에서는 CPU/CUDA 경로를 사용. ARM64 지원 시 QNN용으로 변환·양자화한 ONNX Whisper만 대상으로 함 |

- 40+ TOPS/RAM 16GB는 Copilot+ 기기 정의로는 공식이지만, 이를 본 앱의 NPU 지원선으로 채택하는 것은 **[제안]**이다. 앱에 필요한 디스크 14GB도 **[제안]**이며 벤더 EP·변환 모델·컴파일 캐시를 함께 두기 위한 시작값이다. ([Microsoft Windows 11 사양](https://www.microsoft.com/en-us/windows/windows-11-specifications))
- Windows ML의 하드웨어 최적화 NPU EP와 Ryzen AI 1.9는 Windows 11 build 26100+를 요구하므로, NPU 등급은 Windows 10 호환 대상으로 두지 않는다. ([Windows ML EP 요구사항](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers), [Ryzen AI 설치 문서](https://ryzenai.docs.amd.com/en/latest/inst.html))
- **오프로딩 범위 [제안]:** NPU에는 검증된 ASR ONNX 서브그래프만 배치한다. 오디오 디코딩/다운믹스/리샘플링, VAD, log-Mel/특징 추출, 토큰화·생성 루프·타임스탬프 후처리, 화자 분리/임베딩/클러스터링, 로컬 LLM은 CPU 또는 별도 검증된 GPU에 남긴다.
- **동시 처리 [제안]:** NPU 등급에서는 ASR과 화자 분석을 동시에 NPU에 올리지 않는다. 화자 분석은 CPU에서 순차 처리하고, NPU ASR과 CPU 화자 분석의 병행도 긴 회의에서 열·메모리·전력 시험 후 결정한다.

### 7.4 NVIDIA GPU 등급

**공통 조건:** CUDA 12용 cuBLAS/cuDNN과 실제 faster-whisper/CTranslate2 lock 조합 [공식 요구사항, 세부 cuDNN 버전은 lock별 검증]. FP16/INT8을 일관되게 쓰기 위해 Compute Capability 7.0+를 앱의 GPU 등급 조건으로 제안한다. RAM 16GB와 여유 디스크 16GB는 모두 **[제안]**이다. ([faster-whisper GPU 요구사항](https://github.com/SYSTRAN/faster-whisper), [CTranslate2 지원 타입](https://opennmt.net/CTranslate2/quantization.html))

| 등급 | VRAM 및 기타 최소 사양 | ASR 경로 [제안] | pyannote/화자 분석 [제안] | GPU 동시 처리 [제안] |
|---|---|---|---|---|
| **GPU 4GB** | **VRAM 4GB [제안]**, RAM 16GB [제안] | `small` 또는 `medium`, CUDA `int8_float16`. OOM 시 더 작은 모델/CPU | CPU 고정 | GPU ASR 작업 1개만 |
| **GPU 6GB** | **VRAM 6GB [제안]**, RAM 16GB [제안] | `large-v3` 또는 `turbo`, CUDA `int8_float16` 우선 | CPU 고정 | GPU ASR 작업 1개만 |
| **GPU 8GB** | **VRAM 8GB [제안]**, RAM 16GB [제안] | `large-v3`/`turbo`, CUDA `float16` 또는 `int8_float16` | **CPU를 기본**으로 한다. CUDA는 배치 1·길이 제한·장시간 OOM 시험을 통과한 경우에만 opt-in | ASR과 화자 분석을 동시에 GPU에 올리지 않음 |
| **GPU 12GB** | **VRAM 12GB [제안]**, RAM 16GB [제안] | `large-v3`/`turbo`, `float16`/`int8_float16` | 긴 오디오 검증을 통과하면 CUDA 허용. 기본은 순차 실행 | ASR과 화자 분석을 **순차 실행**. 기본 동시 GPU 상주는 허용하지 않음 |
| **GPU 16GB+** | **VRAM 16GB 이상 [제안]**, RAM 32GB 권장 [제안] | `large-v3`/`turbo`, `float16`/`int8_float16` | CUDA 허용. 배치와 길이에 따른 피크를 기록 | 결합 피크 시험을 통과한 경우에만 ASR 1개 + 화자 분석 1개의 제한적 동시 실행 허용 |
| **VRAM 4GB 미만/미확인** | VRAM `<4GB` 또는 조회 실패 [제안] | CPU 등급으로 폴백 | CPU | 없음 |

**왜 기존안의 8GB/12GB 동시 처리안을 보수적으로 조정했는가:**

1. faster-whisper 공식 large-v2 측정에서 FP16 4,525MB, INT8 2,926MB였으므로 6–8GB 등급은 합리적인 출발점이지만, 다른 모델·긴 입력·배치에 대한 보장은 아니다. ([공식 GPU 벤치마크](https://github.com/SYSTRAN/faster-whisper))
2. pyannote는 공식 최소 VRAM을 제시하지 않고, 긴 오디오의 메모리 사용이 크다는 공식 PR과 8–12GB에서 문제가 될 수 있다는 사용자 보고가 있다. 따라서 **8GB에서는 pyannote CUDA를 기본 비활성화하고, 12GB에서도 순차 실행을 기본**으로 하는 편이 안전하다. 16GB 동시 실행도 [제안]이며 실제 결합 피크 측정이 선행돼야 한다. ([pyannote PR #1713](https://github.com/pyannote/pyannote-audio/pull/1713), [비공식 사용자 측정 이슈 #1963](https://github.com/pyannote/pyannote-audio/issues/1963))
3. VRAM 총량만 보지 말고 Windows WDDM 환경에서 실제로 사용 가능한 VRAM, 디스플레이가 점유한 메모리, CUDA/cuDNN 컨텍스트를 반영해야 한다. 최종 등급은 더 작은 모델로의 자동 하향과 CPU 폴백을 포함해야 한다.

---

## 8. 단계별 오프로딩 범위 요약

| 처리 단계 | CPU 등급 | NPU 등급 [제안] | NVIDIA GPU 등급 [제안] |
|---|---|---|---|
| 오디오 디코딩, 다운믹스, 16kHz 리샘플링 | CPU | CPU | CPU |
| VAD, log-Mel/특징 추출 | CPU | CPU | CPU |
| ASR 음향 인코더/디코더 | faster-whisper CTranslate2, CPU int8 | 검증된 ONNX Whisper 서브그래프만 OpenVINO/VitisAI NPU에 배치. 실패 시 CPU | faster-whisper CTranslate2, CUDA float16 또는 int8_float16 |
| 토큰화, 생성 루프, 빔 탐색 제어, 타임스탬프 후처리 | CPU | 원칙적으로 CPU. 벤더 레시피에 포함된 경우에만 예외적으로 확장 | 토큰/제어·후처리는 CPU, 행렬 연산은 CTranslate2 CUDA |
| pyannote 세분화·화자 임베딩 | CPU | CPU | VRAM 등급과 긴 오디오 검증을 통과한 경우에만 CUDA |
| 화자 클러스터링, 스무딩, 결과 병합 | CPU | CPU | CPU |
| 로컬 LLM 요약/후처리 | CPU 또는 별도 순차 정책 | NPU로 확장하지 않음 | 이번 VRAM 표만으로 보장하지 않음. 모델별 별도 측정 후 순차/상주 결정 |
| 장애 처리 | 기본 경로 | EP/모델/컴파일 캐시 실패 시 CPU ASR로 재시도 | CUDA 초기화·모델 로드·OOM 실패 시 CPU ASR로 재시도, 녹음과 원문 보존 |

---

## 9. 계획 확정 전에 필요한 검증

1. **QNN x64 제외 여부 확정:** x64 설치 범위에서 Qualcomm NPU를 UI의 지원 항목으로 노출하지 않아야 한다. ARM64를 지원하지 않는 한 “Snapdragon Copilot+ = NPU 가속” 문구는 부적절하다. ([QNN EP 플랫폼 표](https://github.com/onnxruntime/onnxruntime-qnn))
2. **Intel/AMD NPU 실제 배치 확인:** provider 목록만 보지 말고 OpenVINO의 `dump_subgraphs`/ORT 로그, VitisAI의 연산 배치 리포트로 실제 NPU 오프로드 비율과 CPU 폴백을 기록한다. ([OpenVINO Plugin EP](https://github.com/onnxruntime/onnxruntime-ep-openvino/blob/main/docs/UserGuide.md), [Ryzen AI 설치 검증 예시](https://ryzenai.docs.amd.com/en/latest/inst.html))
3. **faster-whisper lock 검증:** faster-whisper/CTranslate2/CUDA/cuBLAS/cuDNN을 고정한 뒤 `get_supported_compute_types("cuda")`와 실제 모델 로드/전사를 확인한다. cuDNN 8/9 문서 차이를 설치 오류가 아니라 버전 lock 문제로 관리한다. ([faster-whisper](https://github.com/SYSTRAN/faster-whisper), [CTranslate2 v4.5.0](https://github.com/OpenNMT/CTranslate2/releases/tag/v4.5.0))
4. **pyannote 길이별 피크 측정:** 최소 1시간/2시간/최대 지원 길이에서 `torch.cuda.max_memory_allocated()`와 `max_memory_reserved()`를 측정하고, ASR과 순차/동시 실행 시 결합 피크를 비교한다. 배치는 1부터 시작하고, CPU 폴백 시 처리 시간을 기록한다. 공식 최소 VRAM이 없으므로 이 시험 전까지 8/12/16GB는 모두 [제안]이다. ([pyannote 모델 카드](https://huggingface.co/pyannote/speaker-diarization-community-1))
5. **DirectML과 NPU를 분리한 UI/진단:** DirectML 성공을 NPU 성공으로 기록하지 않는다. GPU 벤더/이름, VRAM, CUDA 사용 가능 여부, NPU 벤더/EP/장치 유형을 별도 필드로 남긴다. ([Microsoft DirectML 정의](https://learn.microsoft.com/en-us/windows/ai/windows-ai-comparison))
6. **디스크 수치 재측정:** Python/venv, CUDA/cuBLAS/cuDNN, 벤더 EP, ASR 모델, pyannote 모델, NPU 컴파일 캐시, 임시 오디오를 합한 실제 설치 크기를 측정해 12/14/16GB [제안]을 확정하거나 수정한다. 공식 QNN 변환 레시피의 대용량 변환 공간을 런타임 디스크 요구사항으로 사용하지 않는다.

## 최종 권고

- **기본 출시는 CPU + NVIDIA CUDA의 이원화**가 가장 근거가 탄탄하다. CPU int8과 CUDA float16/int8_float16은 프로젝트 공식 문서로 확인된다.
- **NPU는 Intel/AMD의 별도 실험 등급으로 제공**하고, Qualcomm은 x64 범위에서 제외한다. Copilot+ 40+ TOPS/16GB는 기기 범주의 공식 정의일 뿐 Whisper NPU 동작 보장이 아니다.
- **DirectML은 NPU 대체재가 아니라 별도 GPU PoC 후보**로만 취급한다.
- 화자 분석은 공식 VRAM 하한이 없으므로 **8GB 기본 CPU, 12GB 순차 검증, 16GB+ 제한적 동시 처리 [모두 제안]**처럼 보수적으로 시작하고, 긴 회의 피크 측정으로만 문턱을 낮춘다.