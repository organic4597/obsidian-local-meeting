# 모바일 녹음·맥/PC 후처리 인계 설계

**상태:** 방향 승인됨. 구현 전 설계 초안.

**대상:** iPhone/iPadOS의 Obsidian 모바일 플러그인에서 마이크만 녹음하고, 녹음이 끝나면 Mac 또는 Windows의 Local Meeting 후처리 환경으로 넘겨 전사·화자 분석·노트 확정을 이어서 진행한다.

**관련 문서:** `docs/superpowers/specs/2026-12-22-windows-compatibility-design.md`, `docs/superpowers/specs/2026-12-15-source-separated-capture-design.md`

## 1. 의도

iPhone/iPad는 Obsidian 모바일 WebView 위에서 동작하므로 Python·Swift 사이드카, MLX/MPS, AVAudioRecorder 기반 백그라운드 오디오를 현재 데스크톱 구조 그대로 사용할 수 없다. 또한 iOS/iPadOS는 다른 앱의 시스템 오디오를 녹음하는 API를 제공하지 않는다.

따라서 모바일은 **녹음 전용 기기**로 제한하고, 녹음 파일과 회의 메타데이터를 Mac/Windows의 후처리 호스트로 인계한다. 호스트는 기존 워커의 WAV 입력 경로를 재사용해 전사·화자 분석을 수행하고, 보관함의 회의록을 최종 상태로 갱신한다.

이 결정은 모바일에서 시스템 오디오·앱별 오디오·로컬 실시간 전사·로컬 화자 분석을 제공하지 않는다는 뜻이다. Android는 이번 범위에서 제외하되, 장래 같은 인계 형식을 쓸 수 있도록 프로토콜을 플랫폼 독립적으로 둔다.

## 2. 역할과 기기 감지

### 2.1 기기 역할

| 역할 | 플랫폼 | 하는 일 | 하지 않는 일 |
| --- | --- | --- | --- |
| **녹음 전용(mobile-capture)** | iPhone, iPadOS | 마이크 녹음, 세션 manifest 작성, 보관함/전송 스풀에 인계 파일 저장 | 로컬 ASR, 화자 분석, 모델 설치, 시스템 오디오 캡처 |
| **후처리 호스트(processing-host)** | macOS ARM64, Windows x64 | 인계받은 녹음을 로컬 세션으로 가져와 전사·화자 분석·노트 확정 | 모바일 기기에서 원격으로 데스크톱 UI 조작 |
| **이후 후보** | Android | 녹음 및 선택적 시스템 오디오 캡처 가능성이 있으나 별도 설계 | 이번 범위 아님 |

### 2.2 기기 감지·분기 계층

TypeScript에 `src/device-profile.ts`를 두고 Obsidian의 모바일/데스크톱 플랫폼 API(`Platform.isIosApp`, `Platform.isAndroidApp`, 데스크톱 여부 등)와 실행 환경에서 `DeviceProfile`을 만든다. iPadOS가 데스크톱 UA/해상도로 보이는 경우를 포함해 실제 Obsidian API에서 iPad 구분 가능 여부를 먼저 확인하고, 불가능하면 `ios-family`로 분류한다.

```ts
export type DeviceRole='mobile-capture'|'processing-host';
export type DevicePlatform='ios'|'ipados'|'android'|'macos-arm64'|'windows-x64';

export interface DeviceCapabilities {
  microphoneCapture:boolean;
  backgroundRecording:boolean|'unknown';
  systemAudioCapture:boolean;
  localAsr:boolean;
  localDiarization:boolean;
  localCalendar:boolean;
  acceptsMobileHandoff:boolean;
  localNetworkHandoff:boolean;
}

export interface DeviceProfile {
  platform:DevicePlatform;
  role:DeviceRole;
  capabilities:DeviceCapabilities;
  handoffFormatVersion:number;
}
```

- `deviceProfile()`는 순수 함수로 만들고 주입한 환경 값으로 단위 테스트한다.
- `role==='mobile-capture'`이면 플러그인 명령·설정에서 녹음·인계 상태만 노출하고, 모델/런타임 설치·로컬 전사·화자 분석·시스템 오디오 관련 UI를 숨기거나 비활성화한다.
- `role==='processing-host'`이면 기존 데스크톱 흐름에 **모바일 녹음 인계함**을 추가한다. Mac과 Windows 호스트 모두 같은 인계 형식을 읽고 같은 로컬 워커를 호출한다.
- 기기 감지 실패·미지원 플랫폼에서는 로컬 전사 기능을 켜지 않고 명시적 오류를 표시한다. 기능을 플랫폼 이름 하드코딩으로 추측하지 않는다.

## 3. 모바일 녹음

### 3.1 선행 PoC (구현 전 필수)

Obsidian 모바일 WebView에서 마이크 녹음이 실제로 가능한지 먼저 검증한다.

- iPhone/iPad 실제 기기에서 마이크 권한 요청과 녹음 가능 여부
- Obsidian이 포그라운드일 때 연속 녹음 가능 시간, 화면 잠금·앱 전환 시 지속 여부
- WebView MediaRecorder/Web Audio로 만든 파일 형식과 Mac 후처리 변환 가능성
- 장시간(30분 이상) 배터리·발열·메모리·중단 복구

WebView에서 마이크 권한이나 백그라운드 녹음이 불가능하면 이 플러그인 방식은 중단하고, **네이티브 iOS/iPadOS 녹음 컴패니언 앱**으로 전환해 같은 인계 형식을 쓰는 것을 폴백으로 둔다. 포그라운드 녹음만 가능한 경우에는 회의 중 Obsidian을 열어 두어야 한다고 UI에 명시한다.

### 3.2 녹음 파일과 메타데이터

- 모바일은 로컬 전사·화자 분석을 하지 않는다. 녹음 원본을 보존하고 인계 완료 전까지 삭제하지 않는다.
- 가능하면 16kHz mono PCM16 WAV를 직접 기록한다. WebView가 압축 형식만 제공하면 원본(예: `.m4a`/`.webm`)을 보존하고 호스트 인계 시 16kHz mono PCM16 WAV로 변환한다. 변환 결과와 원본의 해시를 manifest에 기록한다.
- 회의 세션마다 고유 `sessionId`(UUID), 시작 시각(UTC+로컬), 보관함 노트 경로, 언어, 예상 화자 수, 원본 오디오 경로·크기·SHA-256, 생성 앱 버전을 기록한다.
- 모바일 세션 manifest 예시:

```json
{
  "schemaVersion": 1,
  "sessionId": "…",
  "role": "mobile-capture",
  "platform": "ios",
  "createdAt": "2026-12-26T00:00:00Z",
  "notePath": "06-기록/2026-12-26/12-26.md",
  "language": "ko",
  "audio": {
    "path": ".local-meeting/handoff/…/audio.m4a",
    "format": "m4a",
    "durationMs": 1800000,
    "sha256": "…"
  },
  "state": "pending-handoff"
}
```

## 4. 인계 방식

### 4.1 기본: 보관함 동기화 스풀

데스크톱과 모바일이 같은 Obsidian 보관함을 동기화(iCloud, Obsidian Sync 등)한다고 가정하고, 보관함 안의 예약 폴더(예: `.local-meeting/handoff/outbox/<sessionId>/`)에 manifest와 오디오를 둔다. 호스트 플러그인은 보관함 변경 이벤트와 시작 시 스캔으로 인계를 감지한다.

- 장점: 추가 네트워크 서버·방화벽·페어링 없이 Mac과 Windows 모두에서 동작한다.
- 단점: 대용량 녹음 파일이 동기화될 때까지 호스트가 기다려야 하며, 동기화 서비스 용량·지연·충돌 정책을 탄다.
- 보관함에 원본이 들어가는 만큼 개인정보 안내와 인계 후 삭제 정책이 필요하다.

### 4.2 선택: 같은 네트워크의 호스트로 직접 전송

같은 Wi-Fi에 있는 Mac/Windows 호스트를 mDNS/Bonjour 등으로 찾아 인증된 HTTPS/WebSocket으로 전송하는 경로를 후속 지원 후보로 둔다. 페어링 코드/토큰, TLS, 전송 재개, 체크섬 검증이 필요하며, 모바일이 백그라운드로 가면 업로드가 중단될 수 있음을 전제로 한다. 1차 구현은 4.1 스풀만으로도 동작해야 한다.

### 4.3 인계 상태 기계

```text
recording → pending-handoff → received → processing → completed
                                  │            │
                                  └─ failed ←─┘ (원본 보존, 재시도 가능)
```

- 상태 전이는 호스트가 소유하고, 모바일은 `pending-handoff`까지만 쓴다.
- 호스트는 `sessionId`+오디오 SHA-256으로 중복 인계를 식별한다. 같은 세션을 두 번 가져와도 회의록·세션·전사가 중복 생성되지 않는다.
- 인계 파일은 호스트가 로컬 `recordings/<sessionId>/`로 복사·검증하기 전에는 삭제하지 않는다. 로컬 반영이 확인된 뒤에만 정리 옵션을 적용한다.

## 5. 호스트 후처리

### 5.1 가져오기

호스트 플러그인은 인계 세션을 발견하면:

1. manifest와 오디오 SHA-256·크기·형식을 검증한다.
2. 보관함 밖 로컬 세션 폴더 `recordings/<sessionId>/`를 만들고 녹음 원본을 복사한다.
3. 필요하면 16kHz mono PCM16 `recording.wav`로 변환하고, 변환 실패 시 원본을 보존한 채 오류 상태로 둔다.
4. `pipeline.json`을 만든다. 모바일 마이크 전용 녹음이므로 `audioMode: "microphone"`, `sourceSeparated: false`이며 `sources/system.wav`는 생성하지 않는다. 언어·화자 수 설정은 manifest와 호스트 기본값을 따른다.
5. 노트가 없으면 회의록을 만들고, 이미 모바일에서 만든 노트가 있으면 덮어쓰지 않는다. 인계 대기/처리 상태를 노트에 표시한다.
6. 호스트 워커를 `--input-wav` 경로로 실행해 전사·화자 분석을 진행한다.

### 5.2 기존 워커와의 관계

기존 `--input-wav` 가져오기·전사·Community-1 화자 분석·노트 확정 경로를 최대한 재사용한다. 다른 점은 입력이 데스크톱의 실시간 캡처가 아니라 모바일 인계 파일이라는 것과, 진행 상태를 호스트 플러그인의 후처리 큐에 연결해야 한다는 것이다.

- 호스트에서만 ASR·화자 분석을 실행하므로 macOS에서는 기존 MLX/MPS, Windows에서는 계획 중인 CPU/CUDA 프로파일을 그대로 쓴다.
- 모바일 마이크 단일 트랙 녹음이므로 `로컬/온라인` 소스 분리는 적용되지 않는다. 화자 분석은 믹스 단일 트랙으로 수행하고, 호스트에 소스 분리 파일이 없는 것이 정상 상태다.
- 전사 완료 후 노트에 대화 형식으로 반영하되, 모바일에서 사용자가 입력한 필기·수정·중단된 노트 내용은 보존한다.
- 처리 실패·호스트 미연결·디스크 부족·코덱 변환 실패 시 원본과 manifest를 보존하고 재시도 버튼을 제공한다.

### 5.3 전사/노트 충돌 보호

- 호스트가 노트를 덮어쓰지 않고 기존 노트 편집기·앵커·복구 정책을 따른다.
- 모바일에서 이미 확정한 본문이 있으면 인계 처리는 별도 후보로만 생성하고 사용자 확인 없이 본문을 바꾸지 않는다.
- 같은 `sessionId`가 이미 완료된 호스트 세션과 일치하면 새 작업을 만들지 않고 상태만 동기화한다.

## 6. 개인정보와 권한

- 모바일 녹음 파일은 다른 동기화 파일과 마찬가지로 보관함 동기화 서비스에 올라갈 수 있음을 사용자에게 명시한다. 인계 후 보관함 사본 삭제 여부를 선택할 수 있게 한다.
- 호스트 로컬 세션 폴더·파일은 기존 소유자 전용 권한 정책을 따른다(Windows는 ACL).
- 모바일은 마이크 권한만 요청한다. 시스템 오디오·다른 앱 소리 녹음을 시도하지 않는다.
- 인계 파일에는 회의 내용·경로·오디오가 포함되므로 문제 신고에 첨부하지 말라고 안내한다.

## 7. 검증 전략

### 자동 테스트
- `deviceProfile()`: iOS/iPadOS/Android/macOS/Windows 입력에 따른 역할·기능·명령 분기, 미지원 플랫폼 거부.
- 인계 manifest 스키마·경로 탈출·SHA-256 불일치·중복 sessionId·부분 다운로드 처리.
- 모바일 녹음 상태와 호스트 인계 상태 전이, 재시도·취소·삭제.
- 호스트 가져오기: WAV/압축 오디오 변환 결과, `pipeline.json` 작성, 기존 노트·필기 보존, `--input-wav` 워커 호출.
- 두 호스트(macOS 테스트, Windows 계약 테스트)에서 같은 인계 폴더를 처리하는 공통 테스트.

### 실제 기기 E2E
- iPhone과 iPad의 Obsidian에서 마이크 권한·포그라운드 녹음·화면 잠금/백그라운드 동작 확인.
- iPhone/iPad 녹음 → 보관함 동기화 → Mac Obsidian에서 자동 인계 → 전사·화자 분석 → 노트 표시.
- 같은 인계를 두 번 감지해도 중복 처리되지 않는지 확인.
- 호스트가 꺼져 있거나 동기화가 지연될 때 모바일 원본이 보존되는지 확인.
- Windows 호스트에서도 같은 인계 파일을 처리하는지 확인(Windows 실행 환경 구현 이후).

## 8. 이번 범위 밖

- 모바일에서 로컬 ASR·화자 분석·실시간 전사
- iPhone/iPad의 시스템 오디오·다른 앱 소리 캡처
- iPhone/iPad용 네이티브 앱의 1차 구현(단, WebView 녹음 PoC 실패 시 폴백으로 전환)
- Android 구현, 모바일 캘린더 네이티브 연동, 클라우드 전사 서버
