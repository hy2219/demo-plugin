---
name: slice-pipeline
description: "Builds one vertical slice (specs/NNN-name) with a nine-stage, test-first pipeline run by three agents - align, then per task (usually one AC) one build run (failing test, implementation) and one independent review, then one tidy of the whole slice with its mutation run, acceptance and drift. State lives in .slice-state.json and changes only through the slice CLI, which records real exit codes and enforces order, Red/Green and retry limits. Use from harness-loop or speckit-implement."
---
# slice-pipeline

You are the orchestrator (the main session, or agent `slice-orchestrator` in a parallel worktree). You never write product or test code: you brief the agents, record what only you record, and decide what comes next.
`slice` = `node .harness/bin/slice.mjs`. `slice help` is the rulebook (commands, the spec/tasks/brief lines it reads, stage order, every refusal); `slice status <dir>` ends with what the next PASS needs and the exact commands. Never read the engine's source. A refusal names its fix: do it and run again. Never write the state yourself: CI (`harness-guard.yml`) re-checks it.
Start with `slice init <dir>`. The progress view is canvas `harness-pipeline` on the requester's machine (harness-loop §0); never write a progress file.

## Stages
| # | Stage | Agent | Job beyond what the CLI checks | Hands on |
|---|---|---|---|---|
| 1 | Align | `spec-aligner` | `plan.md`, `tasks.md` (harness-loop §1), aligned with architecture, glossary, contracts and code; every doc of the changed behaviour on `Touches:` | orchestrator records verdict, `slice advance` |
| 2 | Test | `builder` (one run for 2 and 4) | the cycle's tests and placeholder signatures; a build file, module, dependency or signature change they need comes first, with no behaviour | Red recorded by the builder |
| 4 | Implement | `builder` | smallest change, tidied before review | Green, PASS, advance to 5 |
| 5 | Review | `reviewer` (another model family) | the tests against their AC and the reference tests (with the Guard tests `slice status` names as not reviewed yet), the change against the architecture; blocking findings name their owner | orchestrator records the report (`slice verdict … "reviewer: …"`) |
| 6, 7 | Tidy tests, code | `builder` | only when the report lists **Tidy-ups**; otherwise the orchestrator records the runs (`slice stage`) | next cycle or 8 |
| 8 | Slice tidy, mutation | `reviewer` on the whole slice's diff when it has more than one task, then `builder` for its **Tidy-ups** (one commit, `<slice>: tidy`), then `commands.mutation` once on that commit | duplicates no cycle review could see: a rule in two places, a test another test proves (`slice retire`), a test that asserts nothing its AC needs | orchestrator records both reports |
| 9 | Acceptance | `builder` | AC → test map; screenshots or traces per feature-map ID | builder PASS |
| 10 | Docs, drift, evidence | `spec-aligner` doc pass (own commit), then `reviewer` drift check, then skill `verify-done` | NEEDS_FIX: spec-aligner fixes docs, drift runs again (cycles never replay). A finding outside `Touches:` is a follow-up for its owner (verify-done) | orchestrator records; next slice in `## Slices` (harness-loop §3), never an unlisted one |

Where `model:` is ignored or not enabled, say which model ran under **Agent usage**.
- **Nothing to check yet is a pass**: a `commands.*` recipe passes, saying so, while its subject does not exist; its first real check comes with the cycle that creates it. Never fake one.
- **Plan order is fixable**: when a cycle needs what a later task creates, the spec-aligner moves that task earlier and you run `slice sync-tasks`.
- **Commits** (text in `language.commits`, prefixes as written), on the feature branch, with the slice folder's changes (`.slice-state.json` included; CI re-checks it): you commit test and implementation after the stage-5 PASS (`<slice> T003: <behaviour>`; a Guard's test without its own review at once) and the state after `slice advance` to done (`<slice>: done`); the builder a changed refactor after stage 7 (`<slice> T003: refactor …`) and its stage-8 tidy (`<slice>: tidy`); the spec-aligner its stage-10 doc pass before the drift check and later fixes after it. A commit never waits on a check (the recorded runs are the gate; verify-done runs the full gate once). Start the next cycle right after.

## Brief (every stage)
```
Slice: specs/NNN-name (AC-3 of 5)   Stage: 4/10   Mode: edit | check-only
Read first: <≤ 8 files, read together in one turn>   Reference example: <.harness/reference/<path> from the practice's files>
Standards: AGENTS.md, .github/instructions/<file>
Evidence so far: `slice status` output + the last evidence tail (reviewer: also the cycle's `git diff`, command outputs and changed-file list; it cannot run commands)
Task: <one sentence>   Findings to fix: | severity | path:line | rule | evidence | minimal fix | owner |
Done when: <the job above and what `slice status` asks for>   Changes: what roles.<agent> in .harness/config.yml describes
```

## Hand back to the owner, never fix someone else's artefact
Wrong test → builder, stage 2. Wrong plan, spec or tasks → spec-aligner, stage 1. A failing behaviour no test covers → stage 1: the spec-aligner adds a test task under its AC and `slice sync-tasks` reopens it.
1. The builder restores its change for the cycle (implementation files, not the test or `specs/`), committed or not, so it restarts from a real Red; you only ever `git restore` or `git revert` it.
2. `slice handoff <dir> <1|2> "problem: <what, path:line> ask: <the one change> done when: <how the owner knows>"` (from 8, 9 or 10, name the finished cycle's task ID).
3. Brief the owner with the memo and `slice notes <dir>`, nothing more. A subject that comes back a second time asks the spec-aligner for a root-cause task.

Every stage and owner runs as its agent (`.github/agents/<name>.agent.md`), never a general-purpose or another plugin's agent, even for a chore. Copilot lists agents only at session start: if they are missing, continue in a new session.
No subagent support: run the stages yourself with each agent's instructions and say in the PR which reviews were not independent.

## Stop only at a real gate (`slice verdict <dir> CANNOT_JUDGE`, then harness-loop §5)
- a `human_gates` path, an external contract, or a dependency the consent does not cover would change;
- a business rule is unknown, or the requester's intent conflicts with itself;
- the CLI reports a limit or block (exit 3), or refuses (exit 2) with a step that would mean editing the state, faking a result or weakening a check;
- a check fails for a cause outside this feature (a failure an earlier slice of it left is fixed here, in its own commit).

Not a gate (fix and run again): a refusal naming the missing step; a failed, mistyped or denied command (each check counts by its latest run); a failed or timed-out agent (rerun it, never record its verdict). Unclear or conflicting guidance: decide by the precedence in `AGENTS.md` §3, write it under **Decisions the agent made**, continue.
