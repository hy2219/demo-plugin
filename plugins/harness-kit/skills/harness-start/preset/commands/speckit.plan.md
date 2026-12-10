---
description: "Execute the implementation planning workflow using the plan template."
---

## Harness rules

Use the harness `plan-template`.

- **Study first (skill `study`).** Refresh the domain map (`docs/DOMAIN.md`) for what the slice touches, from this repository only, and the practice map (`docs/ARCHITECTURE.md`) from this repository's Exemplars. Fill "Codebase analysis" and "Domain model" from the domain map, and "Examples to mirror" from the practice map.
- For every decision, name the example to mirror. Use this repository's Exemplar; a concern it does not cover yet is a question for the requester (skill `reference`).
- Test what this repository's Exemplars test, where and how they do: never plan a test only so that a file has one. Rules are proved by the smallest test that can prove them,
  and one journey per feature-map row by e2e when the repository has e2e (unit ≥ integration ≥ e2e).

- Fill "Domain model": the bounded context, the aggregates the slice changes, the invariants their verbs enforce, value objects, domain events and new glossary terms. A rule that spans two aggregates is a design question for the requester, not a cross-aggregate transaction.
- Modules follow the dependency direction in `docs/ARCHITECTURE.md`. External systems get what the Exemplars give them: a client and a stand-in for tests.
- UI is built from the shared components this repository has (`paths.ui_catalog`, when set).
- Per AC: test name, file, kind, the Exemplar test to mirror, and the expected Red. Each kind of file is proved where `docs/ARCHITECTURE.md` shows this repository proves it.
- List the feature-map rows and the docs of the changed behaviour that this slice adds or changes.
- List human gates touched. The consented feature brief (skill `harness-loop` §2) must already name them; a new one goes back to the requester.

{CORE_TEMPLATE}
