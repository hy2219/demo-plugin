---
name: explain-plainly
description: "Explain one feature to a non-developer requester in plain words, from the real files: the whole flow, what they put in, what they get out, what is kept, and every setting with its current value and where it lives. Use for the plan approval (brief), the result hand-off, after any change to a setting, and whenever the requester asks to have something explained or summarised (\"쉽게 설명해 주세요\", \"한눈에 정리해 주세요\")."
---
# explain-plainly

Writes **"한눈에 보기"** in `language.user` (the page below is its ko form): the page a non-developer reads to approve a plan or a result. It shows the **flow**, **input**, **output** and **settings**, in their words.

| Moment | Where | What |
|---|---|---|
| Plan approval (harness-loop §2) | top of the brief and the PR body | the feature as planned |
| Result (harness-loop §4) | top of the PR body | as built, plus what changed since the plan |
| A setting changed / the requester asks | a PR comment | before and after / the part asked |

## Rules
1. **Read, never recall.** Every value comes from this commit's files (spec, migrations and seed data, application configuration, `.env.template`, i18n resources, compose, tests); open the file first. A value not found is "정해지지 않음" and a line of the brief's `## Choices`.
2. **Their words.** No technical terms (table below); screen names and messages word for word from the i18n resources.
3. **Concrete.** Each rule has one example from this repository's files; each message is quoted exactly as shown.
4. **Every setting:** what it is, current value, who may change it, what changes for the person. Where it lives goes only in the developer column.
5. **Evidence out of the way:** each section ends with a collapsed `<details><summary>개발자용 근거</summary>` holding every value's `path:line`.
6. **Short:** one screen per section, sentences under about 25 words.

| Instead of | Write |
|---|---|
| API, endpoint, request | 화면과 서버가 주고받는 요청 |
| database, table, migration | 저장 공간 / 저장 공간의 구조 변경 |
| environment variable, config | 설정 값 |
| mock, stand-in, mock server | 시험용 가짜 (예: 시험용 가짜 로그인) |
| SSO, OIDC | 회사 계정 로그인 |
| 401 / 403 / 404 / 409 / 503 | 로그인이 필요함 / 권한 없음 / 찾을 수 없음 / 이미 바뀌었거나 겹침 / 잠시 사용할 수 없음 |
| deploy, container, image | 실제 서비스에 올리기 |
| test, e2e, mutation | 자동 확인 |
| validation, constraint | 입력 규칙 |

## The page (fill every section)

~~~markdown
## 한눈에 보기: <기능 이름>

### 1. 전체 흐름
1. <사람이 하는 일> → <화면이나 시스템이 하는 일>
2. …
(필요하면 흐름 그림 하나: `mermaid` flowchart, 상자 안에는 쉬운 말과 화면 문구만)

### 2. 넣는 것
| 무엇을 | 어디서 | 규칙 | 예 |
|---|---|---|---|

### 3. 나오는 것
| 언제 | 보이는 것 (화면 문구 그대로) |
|---|---|
| 잘 됐을 때 | |
| 안 될 때 | |

### 4. 저장되거나 보내지는 것
| 무엇 | 어디에 (다른 시스템 포함) | 얼마나 오래 | 개인정보인가 | 누가 볼 수 있나 |
|---|---|---|---|---|

### 5. 설정 값
| 설정 | 지금 값 (시험용 / 실제 서비스) | 누가 바꾸나 | 바꾸면 달라지는 것 | 위치 (개발자용) |
|---|---|---|---|---|

### 6. 바뀐 점과 정해 주실 것
- 지난 승인 이후 바뀐 것: <없음 | 목록>
- 정해 주셔야 할 것 (계획 승인): 기능 설명서의 `## Choices` 그대로, 번호와 a/b 선택지로

<details><summary>개발자용 근거</summary>

| 항목 | 근거 (path:line) |
|---|---|
</details>
~~~

## Done when
All six sections are filled from files with a `path:line` for every value, no term from the table's left column appears, and a setting the brief or PR changes is in sections 5 and 6.
