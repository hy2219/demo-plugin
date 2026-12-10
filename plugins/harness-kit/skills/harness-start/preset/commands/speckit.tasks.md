---
description: "Generate an actionable, dependency-ordered tasks.md."
---

## Harness rules

Use the harness `tasks-template`.

- Task lines, the cycle unit and the limits are in `node .harness/bin/slice.mjs help`; list only test tasks.
- Each test lives where this repository puts that kind of test (the table in `speckit.plan`): never add a task for a test that exists only so a file has one.
- Prove a rule with a unit test and a screen with one screen test that walks its flow. Add an E2E task once per feature-map row.
- No "setup everything first" phase.

{CORE_TEMPLATE}
