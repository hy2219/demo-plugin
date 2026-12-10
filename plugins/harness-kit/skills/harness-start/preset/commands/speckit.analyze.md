---
description: "Cross-artifact consistency and quality analysis. Read-only."
---

## Harness rules

Strictly read-only. In addition to spec, plan and tasks, check against `AGENTS.md`, `paths.architecture`, `paths.glossary`,
`.github/instructions/*` and `human_gates`.

- A conflict with `AGENTS.md` or the constitution is **CRITICAL**.
- An AC without a test task, a test task without an Exemplar to mirror, or an external call without a mock is **HIGH**.
- A spec that fails INVEST (see `speckit.specify`): two in-flight specs changing the same behaviour, implementation details in the spec, no `Value:`, or more than 8 ACs is **HIGH**.
- A plan that skips "Codebase analysis", is **HIGH**.
- A test task that tests a kind of file this repository proves another way (a test that exists only so a file has one), or a rule left to e2e that a unit or screen test can prove (unit ≥ integration ≥ e2e), is **HIGH**.
- If a required document cannot be read, report CANNOT_JUDGE. Never pass.

{CORE_TEMPLATE}
