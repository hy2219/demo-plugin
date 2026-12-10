---
description: "Create a feature specification as one vertical slice with testable acceptance criteria."
---

## Harness rules (apply before writing the spec)

Read `AGENTS.md` and `.harness/config.yml`. Mirror the shape of an earlier spec under `paths.specs` when there is one.

- One spec = one **vertical slice**: one role, one input, one outcome, through every layer it needs (screen, API, domain, storage). Split anything larger into several specs.
  Never split a feature by layer (a backend slice, then a screen slice): layers are test tasks inside a slice. Only the walking skeleton is split by capability (skill `harness-start`).
- Every spec is **INVEST**. `slice init` refuses a slice that fails the checkable parts:
  - **Independent:** it can ship on its own. `Prerequisites:` lists the specs that must be merged first, or `none`. No two in-flight specs change the same behaviour.
  - **Negotiable:** the spec states outcomes, not implementation. The how belongs in plan.md. Open business rules stay `[NEEDS CLARIFICATION]` until the requester answers.
  - **Valuable:** the brief's `Value:` line names who benefits and how. A purely technical slice states the user-visible risk it removes.
  - **Estimable:** no open clarifications, and every external system and human gate is named.
  - **Small:** one user value, never split across slices.
  - **Testable:** every AC is Given / When / Then and becomes at least one test task.
- At most 8 acceptance criteria, written as `**AC-n**`. Each is **Given / When / Then**, and uses words from `paths.glossary`.
- Include rejection and failure ACs: unauthenticated, not found, invalid transition, external system down, concurrent requests.
- A user-visible AC states the whole journey: where the person starts, what they do, and **where they land and what they see** after success and after each failure.
  A landing nobody has decided is `[NEEDS CLARIFICATION]`, like any other open rule.
- No AC leaves a person without feedback or on a dead end. When an answer is still open, the provisional default tells the person what happened and what they can do next,
  and is recorded as provisional in `paths.open_questions`. Doing nothing is never the safe default for a person.
- Reference feature-map IDs (`paths.feature_map`) for every user-visible behaviour, new or changed.
- Specs and docs describe the product as it is once the slice is done. They carry no progress words (planned, not built yet, pending): progress lives in the slice state and the PR, so nothing goes stale when the slice lands.
- Never invent a business rule. Mark it `[NEEDS CLARIFICATION]` and add it to `paths.open_questions`.
- Header lines: `Prerequisites: <spec numbers or none>`, `Touches: <path globs this slice changes>`, `Feature map: <IDs of the user-visible journeys this slice adds or changes, or none>`, `Human gates: <patterns from human_gates or none>`, and `Temporary: <path> until <slice>` for each stand-in this slice leaves for a later slice to take out (a skip until a file exists, a placeholder).
  `Touches:` lets independent slices run in parallel (`slice parallel`). Shared files (`parallel.shared` in `.harness/config.yml`) belong to a prerequisite slice.
  `Touches:` also lists what the change brings along and `Human gates:` every gate it reaches: run `slice plan <dir>` (harness-loop §1).

{CORE_TEMPLATE}
