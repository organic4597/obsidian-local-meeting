# newmean-pii 조사 노트

- 조사일: 2026-12-22
- 범위: PyPI `newmean-pii` 1.2.0 및 최신 메타데이터, GitHub 공식 README/소스, Hugging Face 공식 모델·데이터셋 카드
- 한 줄 결론: **Python 전용이 아니라 브라우저/Node.js용 TypeScript SDK도 공식 제공하므로 Obsidian Electron 플러그인에 적용 가능한 후보다. 다만 Obsidian/Electron 공식 지원·검증은 확인되지 않았고, 한국어 실사용 정확도와 모델 다운로드/WASM 번들링은 별도 검증이 필요하다.**

## 1. 패키지·버전·라이선스

| 항목 | 확인 내용 |
|---|---|
| Python 패키지 | `newmean-pii`, import 이름 `newmean_pii`, 최신 버전 **1.7.3**. 사용자가 지정한 **1.2.0**은 2026-11-02 배포된 이전 릴리스. 모델 버전은 SDK와 별도로 **1.1.0**. ([PyPI 1.2.0](https://pypi.org/project/newmean-pii/1.2.0/), [최신 PyPI 메타데이터](https://pypi.org/pypi/newmean-pii/json), [Python README](https://github.com/newmean-ai/pii/blob/main/python/README.md)) |
| JS/TS 패키지 | `@newmean-ai/pii`, 최신 **1.7.3**, `dist/index.d.ts` 타입 제공, ESM. 브라우저와 Node.js를 모두 공식 대상으로 명시. ([npm 메타데이터](https://registry.npmjs.org/@newmean-ai/pii/latest), [js/package.json](https://github.com/newmean-ai/pii/blob/main/js/package.json), [JS README](https://github.com/newmean-ai/pii/blob/main/js/README.md)) |
| 기타 공식 바인딩 | Swift(iOS/macOS), Kotlin/Android, Flutter/Dart, Rust도 같은 모델·C 코어 사용. ([루트 README](https://github.com/newmean-ai/pii#install)) |
| 라이선스 | SDK 코드와 모델 가중치 **Apache-2.0**, 상업적 사용 가능. “Powered by newmean.ai” 표기는 요청사항이지 라이선스 조건은 아님. 공개 테스트 데이터셋은 별도 **CC BY-NC 4.0**. ([LICENSE](https://github.com/newmean-ai/pii/blob/main/LICENSE), [모델 카드](https://huggingface.co/newmean-ai/pii-medium), [데이터셋 카드](https://huggingface.co/datasets/newmean-ai/pii-dataset)) |

## 2. 언어·모델

- **54개 언어**를 지원하며 한국어(`ko`)와 영어(`en`)가 모두 포함된다. 데이터셋 카드의 전체 언어 코드: `ar az bg bn ca cs da de el en es et fa fi fr ga he hi hr hu id is it ja ka kk km ko lt lv mr ms mt nl no pl pt ro ru sk sl sq sr sv sw te th tl tr uk ur uz vi zh`. ([데이터셋 카드](https://huggingface.co/datasets/newmean-ai/pii-dataset/blob/main/README.md))
- 한국어·영어는 실제 평가 대상이기도 하다: 한국어는 KDPII, 영어는 Nemotron-PII 외부 평가를 별도 보고한다. ([기술 보고서 §6](https://github.com/newmean-ai/pii/blob/main/docs/report/REPORT.md))
- 라벨: `PERSON`, `EMAIL`, `PHONE`, `ADDRESS`, `ID_NUMBER`, `FINANCIAL`, `ORG`, `USERNAME`, `URL`, `DATE_OF_BIRTH`, `SECRET` 및 간접식별자용 `PERSON_L2`, `URL_L2`. IP 주소는 `ID_NUMBER`로 학습됐다. 이메일·URL·카드/계좌·전화·**한국 주민등록번호** 정규식 보조 레이어도 있으나 기본값은 꺼짐이다. ([JS README](https://github.com/newmean-ai/pii/blob/main/js/README.md))

| 크기 | 기본 다운로드 | 구조/파라미터 | 기본 variant |
|---|---:|---|---|
| nano | 2.6 MB | 공유 레이어 1개를 4회 적용, rank-32, 3.1M | q4 |
| small | 7.1 MB | 4 layers, rank-64, 9.6M | q4 |
| medium(기본) | 11.3 MB | 6 layers, rank-192, 17.7M | q4e |
| large | 15.5 MB | 6 layers, full pruned-vocabulary embeddings, 24.4M | q4e |

공용 토크나이저가 약 0.8 MB 추가된다. q4는 4-bit 가중치, q4e는 임베딩까지 4-bit다. ([모델 카드](https://huggingface.co/newmean-ai/pii-medium), [기술 보고서 §5](https://github.com/newmean-ai/pii/blob/main/docs/report/REPORT.md))

## 3. 설치·실행 환경

- **Python**: 3.9+, 런타임 의존성 없음(`dependencies = []`). Linux x86-64/arm64, macOS arm64/x86-64, Windows x86-64용 wheel 제공. 그 외 플랫폼은 sdist를 C11 컴파일러로 빌드. ([pyproject.toml](https://github.com/newmean-ai/pii/blob/main/python/pyproject.toml))
- **Node/브라우저**: `npm install @newmean-ai/pii`. 기본 엔진은 자체 WebAssembly 엔진(약 13 KB, brotli)이고 선택적으로 `onnxruntime-web` 1.31.1(약 2.4 MB)을 사용한다. 브라우저에서 relaxed SIMD를 지원하면 fused multiply-add 경로를 쓴다. 긴 텍스트는 호출 스레드에서 추론하므로 필요하면 Web Worker 사용을 권고한다. ([JS README](https://github.com/newmean-ai/pii/blob/main/js/README.md))
- Node 버전은 `package.json`에 명시돼 있지 않다. 릴리스 노트상 `require()` 로드는 ESM을 require할 수 있는 Node **20.19+ / 22.12+**에서 지원된다고 하므로 ESM 사용이 안전하다. ([package.json](https://github.com/newmean-ai/pii/blob/main/js/package.json), [루트 README 1.4.1](https://github.com/newmean-ai/pii#readme))
- `Intl.Segmenter`가 있으면 grapheme cluster 단위로 span을 확장하고, 없으면 code point 경계에 머문다. WebAssembly 실행 시 컴파일이 가능한 런타임이어야 한다. ([JS README](https://github.com/newmean-ai/pii/blob/main/js/README.md))

## 4. 로컬/오프라인 추론과 네트워크·텔레메트리

- **추론은 로컬/온디바이스**다. 텍스트를 newmean.ai 서버로 보내 탐지하는 API가 아니다. 최초 사용 시 Hugging Face에서 모델·토크나이저를 받고 이후에는 캐시/번들 파일로 동작한다. ([Python README](https://github.com/newmean-ai/pii/blob/main/python/README.md), [JS README](https://github.com/newmean-ai/pii/blob/main/js/README.md))
- Python은 캐시 위치가 기본 `~/.cache/newmean-pii`이며 `NEWMEAN_PII_OFFLINE=1`로 다운로드를 금지하거나, `model_dir=`로 다운로드 자체를 없앨 수 있다. `python -m newmean_pii download`로 미리 받을 수도 있다. ([Python README — Offline use](https://github.com/newmean-ai/pii/blob/main/python/README.md#offline-use))
- JS는 기본적으로 Hugging Face의 `newmean-ai/pii-<size>`에서 받고 Cache API에 저장한다(`cache: false` 가능). `modelUrl`로 자체 호스팅할 수 있고, `fetch`를 주입해 파일 로딩을 바꿀 수 있다. ([loader.ts](https://github.com/newmean-ai/pii/blob/main/js/src/loader.ts), [redactor.ts](https://github.com/newmean-ai/pii/blob/main/js/src/redactor.ts))
- 두 SDK 모두 다운로드 파일의 크기와 고정 SHA-256을 검사한다. 브라우저에서 `crypto.subtle`을 쓸 수 없는 비보안 컨텍스트에서는 해시 검증이 생략되고 `info.verified`가 false가 된다. ([loader.ts](https://github.com/newmean-ai/pii/blob/main/js/src/loader.ts))
- **텔레메트리**: 검토한 공식 SDK 문서와 로더/리댁터 소스에서 SDK 자체의 사용량 수집 호출은 확인되지 않았다. 로더의 네트워크 대상은 모델 파일과 토크나이저(및 `.gz` 사본 시도)다. 다만 이는 전수 감사가 아니므로 “텔레메트리 없음”의 증명은 아니다. 루트 README는 **데모 사이트**에 한정해 “사용량 측정값은 보내지만 텍스트는 보내지 않는다”고 명시한다. ([loader.ts](https://github.com/newmean-ai/pii/blob/main/js/src/loader.ts), [루트 README FAQ](https://github.com/newmean-ai/pii#does-the-text-leave-the-browser-or-the-device))

## 5. 인라인 마스킹 API

### JavaScript / TypeScript

```ts
import { createRedactor } from "@newmean-ai/pii";

const redactor = await createRedactor({ size: "medium" });
const { text, spans } = await redactor.redact(
  "제 메일은 kim@example.com, 전화는 010-1234-5678입니다"
);
// text: "제 메일은 [EMAIL], 전화는 [PHONE]입니다"
```

- `createRedactor(options) -> Promise<Redactor>`
- `redactor.detect(text) -> Promise<Span[]>` — `{start, end, label, source}`, 정렬·비중첩
- `redactor.redact(text, options?) -> Promise<{text, spans}>` — `mode: "tag" | "mask" | "blank"`, `maskChar`, `replace(span, original)` 지원
- `applyRedaction(text, spans, options?)`, `detectTable`/`redactTable`, `setSensitivity`, `dispose` 제공
- 오프셋은 **UTF-16 코드 유닛 인덱스**이며 `String.prototype.slice`와 같은 기준이다. Python은 code point 인덱스다.
- 주요 옵션: `size`, `variant`, `engine`, `modelUrl`, `sensitivity`, `labels`, `regex`, `keepEmoji`, `wholeWords`, `strictShortNames`, `allow`, `block`, `cache`, `verify`, `fetch`, `wasmPaths`, `threads`. ([JS README — API](https://github.com/newmean-ai/pii/blob/main/js/README.md#api))

### Python

```python
from newmean_pii import create_redactor

redactor = create_redactor(size="medium")
result = redactor.redact("제 메일은 kim@example.com, 전화는 010-1234-5678입니다")
# result.text == "제 메일은 [EMAIL], 전화는 [PHONE]입니다"
```

`detect(text) -> list[Span]`, `redact(text, mode="tag") -> RedactResult(text, spans)`, `apply_redaction(...)`, `detect_table`/`redact_table`, `fetch_model(...)` 등을 제공한다. ([Python README — API](https://github.com/newmean-ai/pii/blob/main/python/README.md#api))

### 스트리밍·부분 텍스트

- `detect`/`redact`는 **문자열 전체를 받는 비동기 API**다. 긴 입력은 내부적으로 겹치는 256-token 윈도(모델 설정상 stride 64)로 나눠 처리한다. 증분 탐지, 조각 간 상태 유지, 스트리밍 PII 탐지용 공식 API는 확인되지 않았다. ([config.json](https://huggingface.co/newmean-ai/pii-medium/blob/main/config.json), [JS redactor.ts](https://github.com/newmean-ai/pii/blob/main/js/src/redactor.ts))
- 문자열을 나눠 넣는 것 자체는 가능하지만 문맥이 바뀌면 span/label이 달라질 수 있다. 실시간 부분 마스킹의 품질·지연은 **미검증**이다.
- 문서에 있는 스트리밍 기능은 탐지가 아니라 **LLM 응답 복원**이다: `vault.restorer()`가 청크 경계에 걸친 placeholder를 복원하고, AI SDK 미들웨어는 `streamText`/`streamObject`를 지원한다. LangChain.js의 토큰 콜백은 여전히 placeholder를 본다. ([JS README — vault](https://github.com/newmean-ai/pii/blob/main/js/README.md#putting-the-values-back-vault))

## 6. 성능·정확도 주장과 주의점

- 속도(제조사 측정):
  - Python, Apple M5 Pro 1스레드: 짧은 텍스트 nano 약 6.5 ms / medium 약 10 ms, 1,000 토큰 nano 0.22 s / medium 0.35 s. ([Python README](https://github.com/newmean-ai/pii/blob/main/python/README.md))
  - 브라우저 내장 엔진, M5 Pro·headless Chrome·medium q4e: 40토큰 약 14 ms, 252토큰 약 91 ms(relaxed SIMD). 휴대폰 4대 평균 medium 40토큰 약 26 ms. ([기술 보고서 §5](https://github.com/newmean-ai/pii/blob/main/docs/report/REPORT.md))
  - 이들은 특정 하드웨어·런타임의 제조사 측정치이며 **Obsidian/Electron에서의 성능은 미검증**이다.
- 모델 단독 PII 문자 miss율(낮을수록 좋음):

| 평가 세트 | large | medium | small | nano |
|---|---:|---:|---:|---:|
| 자체 공개 테스트 54개 언어 | 1.6% | 1.9% | 2.4% | 2.9% |
| KDPII(한국어, 외부) | 9.6% | 11.5% | 10.0% | 9.5% |
| Nemotron-PII(영어, 외부) | 6.1% | 7.7% | 8.4% | 9.9% |
| Gretel finance(외부) | 21.4% | 21.5% | 22.3% | 21.4% |

출처: [루트 README — Results](https://github.com/newmean-ai/pii#results). 자체 공개 테스트는 학습과 같은 설계·합성 가이드라인이라 in-distribution 이점이 있고, 외부 세트가 더 공정한 비교라고 제작자가 명시한다. 수치는 단일 실행이며 seed/run 편차가 있다.

- 한국어 전체 miss율만으로 안심하면 안 된다. 공개 테스트의 한국어 medium miss는 2.3%지만, KDPII 라벨별로는 medium이 `PERSON` 27.4%, `ORG` 72.0%를 놓쳤다. 반대로 전화·이메일은 0%였다. ([언어·라벨별 결과](https://github.com/newmean-ai/pii/blob/main/docs/results/models-v1.1-by-language-label.md))
- v1.1은 짧은 일반 단어를 이름으로 과다 마스킹하는 문제를 줄이는 대신 단독 이름 재현율과 KDPII 성능을 일부 희생했다. 합성 데이터 학습이므로 희귀 형식·매우 긴 문서·54개 외 언어는 더 약할 수 있다. 탐지 결과를 익명성 보장이 아니라 “전송량을 줄이는 1차 방어”로 취급해야 한다. ([모델 카드 — Limitations](https://huggingface.co/newmean-ai/pii-medium#limitations), [기술 보고서 §7](https://github.com/newmean-ai/pii/blob/main/docs/report/REPORT.md))

## 7. Obsidian Electron 플러그인 적합성

**가능성이 높지만, 공식 지원이 확인된 것은 아니다.**

- 적합한 점: Python 사이드카 없이 `@newmean-ai/pii`를 npm 의존성으로 쓰는 TypeScript 경로가 공식 제공된다. 모델·WASM이 플러그인/로컬 캐시에서 실행되므로 노트 원문을 외부 탐지 API로 보내지 않는 구성이 가능하다.
- 확인된 제약·미검증 사항:
  1. **Obsidian/Electron 전용 문서나 테스트는 찾지 못했다(미검증).** Electron 렌더러의 WASM 컴파일/CSP, ESM 번들링, Web Worker 구성을 실제 플러그인 환경에서 검증해야 한다.
  2. 최초 실행 모델 다운로드를 허용할지, 플러그인에 모델을 번들링하고 `modelUrl`/커스텀 `fetch`로 읽을지 결정해야 한다. 오프라인 우선이라면 번들링이 필요하다.
  3. Cache API와 `crypto.subtle` 가용성에 따라 캐시·해시 검증 동작이 달라질 수 있다. 로드 후 `redactor.info.verified`를 확인해야 한다.
  4. 패키지가 Node 버전을 선언하지 않으므로 Obsidian이 사용하는 Electron/Node 조합에서의 호환성은 별도 확인이 필요하다.
  5. 한국어 노트에 대해서는 위 KDPII의 `PERSON`/`ORG` 누락을 고려해 medium 이상과 `allow`/`block` 목록, `sensitivity`, 필요 시 `strictShortNames`를 실제 노트 표본으로 평가해야 한다. 설정 권고의 정답은 아직 **미검증**이다.

따라서 “Python으로만 가능한 라이브러리”는 아니며, **로컬 TypeScript PII 마스킹 후보로 PoC를 진행할 가치가 있다**는 것이 1차 출처 기반 결론이다. PoC 전까지는 Obsidian 적합성과 한국어 실사용 품질을 확정 사실로 간주하지 않는 것이 안전하다.