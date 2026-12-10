## 한눈에 보기 (skill explain-plainly)

<!-- For the requester: flow, input, output, kept data, settings with values, changes and questions. Plain words only. -->

## Feature

[#<story>] <persona> can <behaviour> · Feature brief: `specs/NNN-name/brief.md` · Feature map: <IDs>

Consent: "<the requester's literal words, from the brief>"

One pull request per feature. Slices, in build order:

| Slice | Spec | Status |
| ----- | ---- | ------ |

## What changed (one line per acceptance criterion, grouped by slice)

| AC  | Change | Test that proves it |
| --- | ------ | ------------------- |

## Evidence (skill verify-done, one table per slice)

| Check         | Command                                   | Exit | Key output | Status |
| ------------- | ----------------------------------------- | ---- | ---------- | ------ |
| Static checks | `commands.check`                          |      |            |        |
| Tests         | `commands.test`                           |      |            |        |
| Acceptance    | `commands.accept`                         |      |            |        |
| Mutation      | `commands.mutation`                       |      |            |        |
| CI            | `gh pr checks` on the pushed commit       |      |            |        |
| Secrets       | `commands.secrets`                        |      |            |        |

Screenshots and traces:

## Risk and blast radius

- Modules:
- Human gates touched (`.harness/config.yml`): none | <pattern>. Operator check:
- Data or personal information impact:

## Decisions the agent made

<!-- Where guidance was unclear or conflicting: the decision, the rule that decided it, and how to reverse it. -->

## Not verified

<!-- Everything that was not run, and why. -->

## Mistakes turned into checks

<!-- New architecture rules, lint rules or tests that came out of review. -->

## Agent usage

<!-- Which slice-pipeline stages ran in independent agents. Models used. -->
