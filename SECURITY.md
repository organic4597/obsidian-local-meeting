# 보안 정책 (Security Policy)

## 지원 버전

최신 정식 릴리즈 버전과 현재 개발(`develop`) 브랜치에 보안 패치를 제공합니다.

## 취약점 제보 방법

인증 자격정보 유출, 로컬 권한 상승, 경로 탈출(path traversal), 체크섬 우회 등 보안 취약점을 발견한 경우 **공개 GitHub Issue로 등록하지 말고** 아래 비공개 경로로 제보해 주세요.

- **GitHub Security Advisories**: 이 저장소의 **Security → Advisories → Report a vulnerability** 메뉴를 통해 비공개로 제보해 주세요.
- 제보 시 재현 단계, 영향 범위, 사용 중인 플러그인/macOS 버전을 함께 알려주시면 빠르게 확인하겠습니다.

## 보안 설계 원칙

- **로컬 오디오 격리**: 녹음 오디오와 음성 프로필 특징 벡터는 외부 서버로 전송하지 않습니다.
- **자격정보 보호**: OpenAI 연결 정보는 Obsidian `SecretStorage`에 저장하며, Vault 노트나 배포 ZIP에 포함하지 않습니다.
- **설치 무결성 검증**: 동반 설치기는 `BUNDLE-SHA256SUMS.txt` 및 `SUPPORT-SHA256SUMS.txt` 체크섬과 심볼릭 링크 탈출 방지를 검증한 뒤에만 파일을 복사하며, Python 패키지 설치 시 `--require-hashes --only-binary :all:`을 강제합니다.
- **자체 텔레메트리 없음**: 사용자 추적 및 분석 전송을 구현하지 않습니다.
