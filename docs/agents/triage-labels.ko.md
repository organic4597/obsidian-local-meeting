# 트리아지 라벨 (Triage Labels)

> English version: [`triage-labels.md`](./triage-labels.md)

엔지니어링 스킬은 5개의 표준 트리아지 역할을 기준으로 동작합니다. 이 문서는 각 역할을 이 리포지토리의 실제 GitHub 이슈 라벨 문자열에 매핑합니다.

| mattpocock/skills 표준 역할 | 이 리포지토리 라벨 | 의미 |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | 메인테이너의 초기 검토·분류가 필요한 이슈 |
| `needs-info` | `needs-info` | 제보자의 추가 정보나 재현 절차를 기다리는 이슈 |
| `ready-for-agent` | `ready-for-agent` | 요구사항이 명확해 에이전트가 자율 구현할 수 있는 이슈 |
| `ready-for-human` | `ready-for-human` | 사람이 직접 판단·구현해야 하는 이슈 |
| `wontfix` | `wontfix` | 진행하지 않기로 결정된 이슈 |

스킬이 특정 역할(예: "에이전트 준비 완료 라벨 적용")을 언급하면 위 표의 **이 리포지토리 라벨** 문자열을 사용합니다.

라벨 체계를 바꾸고 싶다면 "이 리포지토리 라벨" 열(및 영문 원본 `triage-labels.md`)을 함께 수정하세요.
