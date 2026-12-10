---
name: investigate
description: "Observe before changing code - map the codebase (Understand Anything knowledge graph, architecture doc), and inspect the running system (health, logs, e2e traces, browser console/network, mock failure stubs). Use for onboarding, planning in unfamiliar code, blast-radius review, hangs, slow requests, flaky tests or \"works on my machine\"."
---
# investigate

## Map the code
- Read `docs/ARCHITECTURE.md` (exemplars, dependency rules), `docs/DOMAIN.md` and `.harness/reference/harness.manifest.yml` first. To build or refresh those maps, use skill `study`.
- Optional: a knowledge graph (Understand Anything: `/understand` for a first look, `/understand-explain <path>` when planning, `/understand-diff` for a PR's blast radius).
  The graph is a map: confirm in code and tests before acting.

## Watch it run
| Symptom | Do this |
|---|---|
| API hangs, is slow or stuck | the reference's diagnostic recipe for it (practice `task-runner`). Look for blocked work and lock waits |
| Error seen by a user | search the logs for what the error response identifies it by |
| UI misbehaves | the e2e trace, browser console and network. Reproduce against this repository's UI with its mocked API to rule out the server |
| Flaky test | run it 20 times (`commands.test_one`). Check clocks, random seeds and shared rows |
| External system | reproduce with the stand-in's failure and slow stubs first |

Put the redacted evidence in the PR. A race becomes a regression test. A repeated diagnostic becomes a task-runner recipe (practice `task-runner`).
