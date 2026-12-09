# 도메인 문서 규칙 (Domain Docs)

> English version: [`domain.md`](./domain.md)

엔지니어링 스킬이 코드베이스를 탐색할 때 이 리포지토리의 도메인 문서를 읽고 활용하는 규칙입니다.

## 탐색 전에 먼저 읽을 문서

- 리포지토리 루트의 **`GLOSSARY.md`** (또는 멀티 컨텍스트인 경우 **`GLOSSARY-MAP.md`** 가 가리키는 관련 컨텍스트별 `GLOSSARY.md`)
- **`docs/adr/`**: 작업하려는 영역과 관련된 아키텍처 결정 기록(ADR). 멀티 컨텍스트 리포지토리라면 `src/<context>/docs/adr/`도 함께 확인합니다.

해당 파일이 아직 없다면 **조용히 다음 단계로 진행**합니다. 파일 부재를 지적하거나 미리 만들자고 제안하지 않습니다. 용어나 결정이 실제로 확정될 때 `/domain-modeling` 스킬(`/grill-with-docs`, `/improve-codebase-architecture` 등을 통해 호출)이 필요한 시점에 지연 생성합니다.

## 파일 구조

이 리포지토리는 **단일 컨텍스트(single-context)** 구조를 사용합니다:

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-example-decision.md
│   └── 0002-another-decision.md
└── src/
```

멀티 컨텍스트 리포지토리(루트에 `GLOSSARY-MAP.md`가 존재하는 경우):

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← 시스템 전역 결정
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← 컨텍스트별 결정
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## 용어집(Glossary) 어휘 준수

이슈 제목, 리팩터링 제안, 가설, 테스트 이름 등 산출물에서 도메인 개념을 언급할 때는 `GLOSSARY.md`에 정의된 용어를 그대로 사용합니다. 용어집에서 피하도록 명시한 동의어로 흘러가지 않도록 주의합니다.

필요한 개념이 아직 용어집에 없다면, 프로젝트에서 쓰지 않는 용어를 임의로 만들고 있거나(재고 필요) 실제 도메인 공백이 존재한다는 신호입니다(`/domain-modeling` 후보로 기록).

## ADR 충돌 명시

제안이나 구현이 기존 ADR과 충돌할 경우 조용히 덮어쓰지 말고 명시적으로 알립니다:

> _ADR-0007의 결정과 충돌하지만, 다음 이유로 재검토할 가치가 있습니다…_
