# demo-plugin

**harness-kit** GitHub Copilot 플러그인과 그 마켓플레이스를 담은 레포입니다.

플러그인은 일하는 방법(규칙, 절차, 에이전트, 검사)을 가지고 있고, 어떤 스택도 이름으로 부르지 않습니다.
실행되는 예시와 스택에 관한 모든 것은 **레퍼런스 레포**에 따로 있습니다. 셋업할 때 어느 레퍼런스를 볼지 고릅니다.

| 레퍼런스 | 스택 |
|---|---|
| [hy2219/demo-reference](https://github.com/hy2219/demo-reference) | TypeScript, Next.js, React, 흉내 API 서버, Playwright |

## 구조와 철학

### 세 층

플러그인은 일하는 방법(규칙, 절차, 검사)을, 레퍼런스 레포는 그 방법으로 만든 실행되는 예시와 스택 팩, spec-kit 프리셋을 가지고 있습니다. 각 프로젝트 레포는 둘을 참고해 자기 이름으로 직접 코드를 씁니다.

코드에 비유하면 이렇습니다.

| 비유 | 실제 | 담는 것 |
|---|---|---|
| interface | 플러그인 | 무엇을 해야 하나: 흐름, 방법론, 단계와 산출물, spec-kit이 만들어야 할 것, 명령은 `just` 레시피 이름으로. 스택은 없음 |
| interface 적합성 테스트 | 플러그인 엔진(`bin/`) | 그 계약을 지켰는지 검사: slice CLI, code-rules, guard |
| 기준 구현 class | 레퍼런스 | 실제 구현: 코드, 파일·디렉터리·테스트 구조, 스텁, 스택 팩, spec-kit 프리셋, 각 `just` 레시피의 로직(`justfile`) |
| 같은 interface의 새 구현 | 각 프로젝트 | 레퍼런스를 상속·복사하지 않고 자기 도메인으로 새로 구현. 구조는 레퍼런스 그대로 |

플러그인에 스택 이름이 나오면 안 되는 것은 interface에 구현이 새면 안 되는 것과 같고, 다른 스택의 레퍼런스는 같은 interface의 또 다른 class입니다.

새 프로젝트는 레퍼런스의 파일을 **복사하지 않고 의존하지도 않습니다.** 관행 색인(`harness.manifest.yml`)으로 예시를 찾아 읽고, 구조는 그대로 따르되 자기 이름과 도메인으로 새로 쓰므로, 레퍼런스 없이도 빌드·테스트·실행됩니다.
설치·업데이트 때 레포로 복사되는 것은 규칙과 도구뿐입니다: 플러그인의 규칙·엔진·에이전트, 레퍼런스의 스택 팩과 spec-kit 프리셋.

### 철학 여섯 가지

1. **코드베이스가 스펙이다.** 에이전트는 보이는 코드를 따라 합니다. 그래서 "잘 쓰라"는 글보다 따라 할 좋은 예제(Exemplars)와 따라 하지 말 레거시 목록이 더 강합니다.
2. **방법은 레퍼런스에서, 내용은 그 레포에서.** 구조, 오류 처리, 테스트 방식은 레퍼런스에서 배우고, 도메인 단어, 업무 규칙, 데이터는 그 레포와 요청자에게서 가져옵니다.
3. **레퍼런스가 모범 답안.** 파일·디렉터리 구조, 모듈 구조, 테스트 구조, 스터빙(픽스처, 대역, 스탠드인, mock), unit·integration·e2e를 나누는 방식과 위치는 레퍼런스를 그대로 따릅니다. 그 안의 구현도 레퍼런스의 관용구(프레임워크 사용 포함)를 자기 이름으로 따르고, 다르게 했으면 PR의 "에이전트가 내린 결정"에 이유를 씁니다.
4. **방법론은 정석대로.** DDD(유비쿼터스 언어, 바운디드 컨텍스트, 불변식을 지키는 애그리거트), TDD(Red → Green → Refactor), BDD(인수 조건과 테스트 모두 Given / When / Then), INVEST 세로 슬라이스, 테스트 피라미드(unit > integration > e2e).
5. **글보다 검사.** 규칙은 가능한 한 결정적 검사로 강제합니다. 리뷰어가 같은 실수를 두 번 지적하면 문장을 늘리지 않고 검사를 만듭니다.
6. **플러그인 우선.** 다른 프로젝트는 플러그인만 설치합니다. 방법이 바뀌면 플러그인 릴리스 한 번으로 모든 레포가 따라옵니다.

| 레퍼런스에서 (방법) | 그 레포에서 (내용) |
|---|---|
| 모듈 구조, 계층, 포트와 어댑터 | 도메인: 용어, 업무 규칙, 데이터, 상태 |
| 오류 처리, 보안, 계약, mock, 설정 방식 | 기존 모델, API, 테이블, 연동 |
| 테스트 배치, 픽스처, 대역, 이름 규칙 | 스펙, 열린 질문의 답, 요청자의 말 |

레퍼런스의 도메인은 베끼지 않습니다. 스펙도 레포도 답하지 않는 업무 규칙은 짐작하지 않고 요청자에게 묻습니다.

## 에이전트 루프

### 진입점과 요청 하나의 흐름

<img src="docs/images/request-flow.svg" alt="진입점과 요청 하나의 흐름" width="680">

### 어디서 도나

```mermaid
flowchart LR
    P["요청자<br/>Copilot 앱"] -->|"요청 · 답 · 승인"| R["중계 세션<br/>gh codespace 명령만"]
    R -->|"run · answer"| C["저장소의 Codespace<br/>플러그인 로드, 빌드 · 테스트 · 실행"]
    C -->|"질문 · 결과(handback)"| R
    C -->|"커밋 · 증거"| PR["draft PR"]
    PR -->|"리뷰 · 머지"| P
    C -.->|"진행 상황"| V["진행 캔버스"]
    V -.-> P
```

### 슬라이스 하나의 단계

<img src="docs/images/slice-stages.svg" alt="슬라이스 하나의 단계" width="680">

8단계는 reviewer가 짚은 것을 builder가 정리합니다.

### 글로 본 전체 흐름

```
요청 → harness-loop → draft PR(동의 전엔 스펙·브리프만) → spec-kit(specify → clarify) → 기능을 세로 슬라이스 N개로 나누고 슬라이스마다 spec.md
     → brief.md(## Slices, ## Choices) + 요청자 동의와 선택 한 번
     → 슬라이스마다(slice parallel이 알려 주는 묶음 순서대로, 같은 묶음은 동시에) slice-pipeline:
          plan · tasks · analyze → 태스크마다(보통 인수 조건 하나) [실패 테스트 + 빈 시그니처(Red) → 구현(Green) → 리뷰 한 번 → 커밋 → 정리할 점이 있으면 리팩터 커밋]
          → 슬라이스 전체 정리(중복 걷어 내기) → mutation 한 번 → e2e 인수 검증 → 문서·모델 drift 확인 → 기능 브랜치에 합치기
     → 모든 슬라이스가 끝나면 verify-done(증거표) → commands.demo로 서비스를 띄워 여는 법 안내(Codespace: `open`이 `gh codespace ports forward`로 포트를 내 PC에 비공개 포워딩) → PR 하나를 사람이 리뷰
     → retro → 결정적 검사로 승격 → harness-evolve → 플러그인 릴리스 → 각 레포 harness-start(업데이트)
```

### 요청 하나가 처리되는 과정

사용자는 요청하고, 질문에 답하고, 계획을 승인하고, 결과를 머지합니다. 그 사이의 일은 에이전트가 나눠 합니다.
요청 하나는 슬라이스 여러 개로 나뉘지만 브랜치와 PR은 하나입니다. 질문과 동의는 기능 전체에 한 번이고, 도중에 슬라이스가 새로 필요해지면 그 슬라이스의 spec과 질문부터 다시 하고 동의를 받습니다.
에이전트는 **누가** 일하는지, 스킬은 **어떤 매뉴얼로** 일하는지입니다. "기본 모델"은 사용자가 Copilot의 모델 선택 목록에서 고른 모델입니다. 스펙·브리프·동의와 슬라이스 지휘는 사용자와 대화하는 메인 세션이 이 모델로 합니다.
일하는 에이전트는 셋이고, 파일에 모델이 정해져 있습니다: 테스트와 코드를 쓰는 builder(MAI Code 2), 모든 검토를 맡는 reviewer(Claude Sonnet 5.5), 스펙·문서를 맞추는 spec-aligner(Gemini 4 Neon). 사이클(태스크 하나)마다 builder 한 번, reviewer 한 번이 돕니다.

각 단계의 결과는 slice CLI가 실제 종료 코드로 기록합니다. 테스트가 모두 통과하고 모든 검사가 초록일 때까지 돌며, 다음 경우에만 멈추고 PR로 사람에게 묻습니다.
같은 산출물이 리뷰 한도(`limits.review_rounds`, 기본 2회)를 넘어 되돌아올 때, 업무 규칙을 모르거나 요청이 모순될 때, 동의가 다루지 않은 `human_gates` 경로·외부 계약·의존성을 바꿔야 할 때, 이 기능 밖의 원인으로 검사가 실패할 때입니다.

### spec-kit을 어떻게 바꿨나

GitHub의 spec-kit을 그대로 쓰되, 프리셋 `harness-slice`로 명령을 감싸거나(wrap) 바꿔 끼웁니다(replace). 스펙 쓰는 흐름은 spec-kit 그대로이고, 구현만 슬라이스 파이프라인으로 넘어갑니다.
각 단계가 무엇을 내야 하는지는 플러그인(`harness-loop` §1)이 정하고, 그 흐름을 구현한 프리셋 파일(명령과 템플릿)은 레퍼런스 레포의 `.harness/presets/harness-slice/`에 있어 설치·업데이트 때 레포로 복사됩니다.

| spec-kit 명령 | 언제 | 방식 | 하네스가 더한 것 |
|---|---|---|---|
| specify | 동의 전, 슬라이스마다 | wrap | 세로 슬라이스로 자르기, Given/When/Then 인수 조건(최대 8개, 거절·실패 포함), 용어집 단어, 기능 지도 ID |
| clarify | 동의 전, 기능에 한 번 | wrap | 요청이 정하지 않은 점마다 준비한 선택지를 브리프의 `## Choices`에 적음(권장안 먼저). 에이전트가 대신 정하지 않고, 동의 때 한 번에 물음 |
| plan | 각 슬라이스 1단계 | wrap, 템플릿 교체 | 도메인 모델(바운디드 컨텍스트, 애그리거트와 불변식, 값 객체, 이벤트), 변경마다 따를 레퍼런스 파일(구조 그대로), 모듈, 인수 조건별 테스트 전략, mock과 계약, UI 컴포넌트, 승인 경로 |
| tasks | 1단계 | wrap, 템플릿 교체 | 테스트 작업만. 인수 조건 하나 = 태스크 ID 하나, 테스트마다 한 줄(Red, Guard, E2E) |
| analyze | 1단계 | wrap | AGENTS.md, 아키텍처 문서, 승인 경로까지 검사. 원칙 위반은 CRITICAL |
| implement | 동의 후 | replace | 직접 구현하지 않고 slice-pipeline으로 브리프의 슬라이스를 차례로 진행 |

spec-kit에 없는 것: 기능 전체에 대한 한 장짜리 브리프(`brief.md`)와 요청자 동의(`Consent:`), 그리고 슬라이스 상태 파일 `.slice-state.json`.
spec-kit을 설치할 수 없을 때만 프리셋의 템플릿으로 같은 파일을 직접 쓰고, PR에 그렇게 했다고 적습니다.

### 슬라이스 단계

1단계 뒤 태스크마다 2~7단계가 한 사이클로 돌고, 마지막 사이클 뒤 8·9·10단계가 돕니다(`slice stages`, `slice help`).

| 단계 | 담당 | 하는 일 |
|---|---|---|
| 1 정렬 | spec-aligner | plan · tasks · analyze를 쓰고, 스펙과 계획을 아키텍처, 용어집, 계약, 코드와 맞춤. 인수 조건마다 후보 테스트 |
| 2 테스트 | builder | 태스크의 테스트들과 빈 시그니처. 필요한 빌드 파일, 모듈, 의존성은 동작 없이 먼저. 의도한 이유로 실패하는 것(Red)을 기록. 컴파일 오류는 Red로 인정 안 함 |
| 4 구현 | builder | 가장 작은 변경으로 통과(Green). 테스트는 Red 때 잠겨서 바꾸면 CLI가 거부 |
| 5 리뷰 | reviewer | 테스트가 인수 조건을 맞게 검증하는지, 변경이 아키텍처에 맞는지. 막는 지적 0개여야 통과. 읽기와 검색만 함 |
| 6·7 정리 | builder 또는 메인 세션 | 리뷰가 정리할 점을 남겼을 때만 builder. 검사와 테스트 통과를 기록하고 커밋 |
| 8 전체 정리와 mutation | reviewer → builder | 태스크가 둘 이상이면 reviewer가 슬라이스 전체 변경에서 중복(두 곳에 만든 규칙, 다른 테스트가 이미 증명하는 테스트, 아무것도 확인하지 않는 테스트)을 짚고 builder가 한 커밋으로 걷어 냄. 그 커밋에서 mutation을 한 번 실행 |
| 9 인수 검증 | builder | 인수 조건과 테스트 대응표, 실제 스택에서 e2e, 화면 캡처 |
| 10 문서와 drift | spec-aligner → reviewer → verify-done | 문서를 실제 코드에 맞추고, 어긋남을 독립 점검하고, 증거표를 만듦. 그다음 브리프의 다음 슬라이스로 |

builder와 reviewer를 다른 모델 계열로 두는 것은 같은 맹점을 공유하지 않게 하려는 것입니다. 각 단계는 `PASS`, `NEEDS_FIX`, `CANNOT_JUDGE` 중 하나로 판정하고, 다른 단계의 산출물에 문제가 있으면 직접 고치지 않고 담당자에게 짧은 메모와 함께 돌려보냅니다(`slice handoff`).

### 9단계에서 실제로 띄웠는데 안 맞으면

남이 만든 것을 직접 고치지 않고, 만든 담당자에게 되돌려 보냅니다.

- 테스트가 틀렸으면 builder에게(2단계). 끝난 사이클의 테스트면 그 태스크 ID를 적어 보내고, 고친 테스트는 가드로 다시 돌아 기존 코드에서 통과해야 합니다.
- 테스트가 없던 동작이면 spec-aligner에게(1단계). 그 인수 조건 밑에 테스트 태스크를 더하고, 새 사이클이 테스트 우선으로 돕니다.
- 같은 산출물이 한도(`limits.review_rounds`)를 넘어 되돌아오면 사람에게 묻습니다.

### 플러그인 파일 지도 (`plugins/harness-kit/`)

| 위치 | 하는 일 |
|---|---|
| `plugin.json`, `CHANGELOG.md` | 이름과 버전, 릴리스별 변경과 Migration (도구 고정 버전은 스택 팩의 `toolchain.yml`) |
| `com.github.copilot/hooks/hooks.json`, `com.github.copilot/scripts/ensure-env.sh`(.ps1) | 세션 시작 시 빠진 도구와 레포의 플러그인 버전이 뒤처졌는지 알림 |
| `com.github.copilot/extensions/harness-pipeline/` | 진행 캔버스: 개발 흐름과 슬라이스별 단계를 읽기 전용으로 보여 줌 |
| `agents/*.agent.md` | 에이전트 4개: builder(MAI Code 2), reviewer(Claude Sonnet 5.5), spec-aligner(Gemini 4 Neon), 병렬 worktree용 slice-orchestrator(Claude Sonnet 5.5). 메인 세션은 Copilot에서 고른 모델 |
| `bin/` | 엔진. Codespace 중계용(`codespace.mjs` 등)을 빼고 레포의 `.harness/bin/`으로 복사: 슬라이스 상태 CLI(`slice.mjs`와 `slice-*.mjs`), 코드 규칙 검사 `code-rules.mjs`(언어 지식은 `.harness/code-rules.json` → `language`에서 읽음), 설정 읽기 `config.mjs`, 설치 `install.mjs`, 기능 블록 적용 `capabilities.mjs`, `adapt-roots.mjs`, `fetch-reference.sh`, `commit-hook.sh` |
| `skills/harness-start/` | 유일한 진입점: 새 레포 시작, 기존 레포 적용, 업데이트. `templates/`에 레포로 복사될 스택 무관 파일, `preset/`에 자기 코드를 따르는 레포용 spec-kit 프리셋 |
| `skills/reference/` (`references/*.md`), `study` | 레퍼런스 받기와 쓰는 법, 스택과 무관한 규칙(나머지 규칙은 스택 팩의 `instructions/`), "어떻게"와 "무엇을" 지도 분리 |
| `skills/harness-loop`, `explain-plainly` | 요청부터 PR까지 총괄(spec-kit 흐름의 기준), 요청자에게 쉬운 말로 설명 |
| `skills/slice-pipeline` | 단계별 담당과 되돌림, 멈춤 조건. CLI가 강제하는 것은 `slice help`에 |
| `skills/verify-done` | 완료 증거표, PR의 GitHub CI 결과 확인 |
| `skills/behaviour-map` | 기능 지도 |
| `skills/investigate`, `improve`, `upgrade-dependencies`, `harness-evolve` | 관찰 먼저, 같은 실수 두 번이면 검사로, 버전업, 하네스 자체 변경과 릴리스 |

## 다른 레포에서 쓰기

| 맞는 경우 | 맞지 않는 경우 |
|---|---|
| 레퍼런스 레포가 있는 스택으로 만든다 | 빠른 프로토타입 |
| GitHub Copilot으로 에이전트를 돌린다 | 레퍼런스가 아직 없는 스택 |
| 모든 변경을 테스트 우선, 리뷰, 증거로 받고 싶고, 그 시간을 받아들인다 | 스펙과 동의 없이 에이전트가 바로 코드를 쓰기를 원할 때 |

### 설치

```text
/plugin marketplace add hy2219/demo-plugin
/plugin install harness-kit@demo-plugin
```

- **새 프로젝트:** 빈 레포에서 "harness-start 스킬로 새 프로젝트를 시작해 주세요" → `harness-start`. 먼저 어느 레퍼런스 레포를 볼지(`owner/name`) 묻고, 그 레퍼런스의 최신 릴리스 태그를 받아 옵니다.
  필요한 기능 블록을 질문하고, 하네스(규칙·검사·샌드박스 설정)를 설치한 뒤, **걸어 다니는 뼈대(walking skeleton)를 첫 기능으로 루프에서 직접 만듭니다.** 뼈대는 첫 기능이 지나갈 경로에 필요한 기능 블록만 만들고, 나머지 블록은 그 블록을 처음 쓰는 기능 슬라이스에서 만듭니다. 그다음 요청한 첫 기능을 루프로 넘깁니다.
- **기존 레포:** "harness-start 스킬로 하네스를 적용해 주세요" → `harness-start`. 지금 코드를 그대로 따를지(`reference.repo: self`), 외부 레퍼런스를 따를지 먼저 묻습니다. 그대로 따르면 레퍼런스를 받지 않고, 이미 쓰는 명령(justfile, Makefile, package 스크립트)을 읽어 설정을 채운 뒤 없는 것만 묻습니다.
  업무 자료(기획서, 용어집, 위키 내보내기)나 디자인 파일이 있으면 먼저 `.scratch/domain/`에 넣어 두세요. 코드로 도메인 지도를 만든 뒤 자료를 한 번 읽어 대조하고, 코드와 다른 곳은 하나씩 질문합니다. 이 자료는 증적으로 레포에 커밋되어 남으니, 실명·고객 데이터·비밀 값은 빼고 넣어 주세요.
- **업데이트:** `copilot plugin update` 후 "harness-start 스킬로 하네스를 업데이트해 주세요" → `harness-start`(Update). 레퍼런스 태그를 최신으로 옮길지 묻습니다.
- **GHCP 앱(내 PC)과 Codespace:** 내 PC에는 Copilot 앱만 있으면 됩니다(앱에 든 gh와 git을 씀, node·bash 불필요, macOS와 Windows 같은 명령). `gh auth login -s codespace`로 한 번 로그인하세요. 인터뷰와 동의, 빌드·테스트·실행은 모두 레포의 Codespace에서 합니다. 내 PC의 세션은 어느 레퍼런스를 쓸지만 묻고 `gh codespace` 명령으로 중계만 하며(질문과 답을 옮김), Codespace 안의 `bin/codespace.mjs`가 Copilot을 실행합니다. 캔버스가 실시간으로 보여 주고 마지막으로 받은 시각과 최신이 아님을 표시합니다. 레포에 Codespaces secret `COPILOT_GITHUB_TOKEN`(Copilot Requests 권한 토큰)을 한 번 등록하세요. Copilot 클라우드 에이전트는 `copilot-setup-steps.yml`이 준비한 자리에서 바로 빌드합니다.

harness-start는 다른 스킬이 끼어들지 않게 요청에 스킬 이름을 적습니다(기능 요청은 이름 없이 됩니다). 자세한 사용법은 [plugins/harness-kit/README.md](plugins/harness-kit/README.md), 버전별 변경과 Migration은 [CHANGELOG](plugins/harness-kit/CHANGELOG.md)에 있습니다.

### 방법이 진화하는 길

새 방법은 레퍼런스의 코드와 검사로 먼저 증명하고, 그다음에 규칙이 됩니다(`harness-evolve`): 회고 → 코드로 보여 주기 → 검사로 강제 → 규칙으로 가르치기 → 릴리스 → 전파.

플러그인 릴리스는 버전 올림(`plugin.json`, 마켓플레이스, 템플릿 config), CHANGELOG Migration, 태그 `harness-kit-v<version>` 순서입니다. 레퍼런스는 다른 레포처럼 `harness-start`(Update)으로 플러그인을 따라온 뒤 `v<version>`으로 릴리스하고, 진행 중인 레포는 `copilot plugin update` 후 `harness-setup`(update)으로 따라옵니다.
플러그인이 다루지 않는 영역(메시지 큐, 파일 업로드 등)이 필요하면, 새 관행은 레퍼런스에서 테스트와 함께 시작해 거기서 퍼집니다.

## 레퍼런스가 되려면

레퍼런스는 다음을 갖춘 레포입니다. `fetch-reference.sh`는 `harness.manifest.yml`, `<stack>/pack.json`, `preset.yml`이 없으면 받지 않습니다.

- `harness.manifest.yml`: 관행 색인(practices), 기능 블록(capabilities), `stack`(스택 팩 폴더), `version`(릴리스 태그 `v<version>`)
- 스택 팩 `<stack>/pack.json`, `instructions/`, `toolchain.yml`, 도구 스크립트
- spec-kit 프리셋 `.harness/presets/harness-slice/`(`preset.yml`, 명령, 템플릿): `harness-loop` §1의 흐름을 구현
- `justfile`: `.harness/config.yml`의 모든 `commands.*`가 가리키는 레시피와 그 로직
- `.harness/config.yml`의 `plugin: harness-kit@<version>`: 마지막으로 적용한 플러그인 버전

## 개발

```bash
python3 scripts/check-plugin.py
node --test 'plugins/harness-kit/**/*.test.mjs'
```

규칙을 바꾸는 순서는 skill `harness-evolve`에 있습니다. 플러그인은 레퍼런스를 읽기만 합니다.
