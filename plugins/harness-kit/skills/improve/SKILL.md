---
name: improve
description: "Turn recurring mistakes into deterministic checks. Weekly retro over merged PRs, CI failures and review comments; any cause seen twice becomes an architecture rule, lint rule, type, test or contract - not more prose. Use during retro, or whenever the same correction happens twice."
---
# improve

## Retro (weekly, or "what keeps going wrong?")
1. Collect merged PRs, failed runs and human review comments since the last retro (`gh pr list --state merged`, `gh run list --status failure`).
2. Group them by cause. Keep the causes seen **twice or more**.
3. Open one issue labelled `retro`: `cause | occurrences | proposed check | layer`.

## Mistake → check (strongest layer that fits)
| Mistake | Where the check goes (reference example) |
|---|---|
| Wrong dependency or import, forbidden API, raw controls or colours | the architecture test of the package and its linter configuration, as the reference's practices show them |
| The UI and the server or its mocks disagree, or a mock and its provider | the check the reference's mock practice keeps them in step with |
| Illegal state | a type: enum, closed type, a constructor check |
| Wrong behaviour | a failing test first |
| Race or ordering | a regression test, plus whatever model check the reference's practices name |
| Process skipped (review, Red, evidence) | upstream: skill `harness-evolve` |
| Secret | a `.gitleaks.toml` rule |

1. Write the failure message as **the fix**.
2. Prove it fails on the bad code and passes on the fixed code.
3. Fix the existing violations. A suppression needs a reason on the same line.
4. Delete the prose rule the check replaces.
5. If it is general, take it upstream with skill `harness-evolve`.
