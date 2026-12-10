---
name: behaviour-map
description: "Keep the user-visible behaviour written down where agents can execute and check it - docs/FEATURE_MAP.md (every capability, how to reach it, evidence, checks). Use when user-visible behaviour changes, when asked how to reach or test something, or in drift checks."
---
# behaviour-map

Few-shot: practice `docs` in the reference.

## Feature map
Row: `| ID | Feature (user words) | Entry | Preconditions | Steps | Expected evidence | Checks |`
- IDs are stable (`<AREA>-03`). Specs, test titles and PRs refer to them.
- An agent with a browser and no prior knowledge must be able to follow the steps.
- **Checks** lists every test, and every other doc or model the reference's practices keep, that covers the row. A row without checks goes under **Unverified**.
- Repeated setup becomes a task-runner recipe (practice `task-runner`), so tokens go to verification, not clicking.

