---
description: "Build the listed slices, first unfinished one first, through slice-pipeline (replaces stock implement)."
---

## User Input

```text
$ARGUMENTS
```

Do not implement directly. Run skill **`slice-pipeline`** as its orchestrator (agent `slice-orchestrator` when slices run in parallel) for the feature directory
(run `.specify/scripts/bash/check-prerequisites.sh --json --paths-only` to find `FEATURE_DIR`; `plan.md` and `tasks.md` are written at stage 1 of each slice).

Before you start, check:

1. The prerequisite specs are implemented. Check code and tests, not docs.

Start with the first slice under `## Slices` in the feature brief that `slice status` does not show as finished. Tick tasks only with evidence. After the last listed slice, finish with `verify-done` and `harness-loop`.
