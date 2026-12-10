# harness-kit changelog

Every release lists **Migration** steps for repositories that already use the plugin (skill `harness-start`, Update).

## 0.0.4 (2026-12-11)
- **The Codespace is an 8-core machine** (`premiumLinux`, 32 GB): mutation testing, the full test suite and the browser check take less of each slice.

### Migration
1. Update the harness (skill `harness-start`, Update) and set `plugin: harness-kit@0.0.4`.
2. If `.devcontainer/devcontainer.json` has `hostRequirements`, set `"cpus": 8, "memory": "32gb"`.

## 0.0.3 (2026-12-10)
- **A run is everything in its session.** `stop` ends every process the run started, so no agent lives on after it, and `run`, `answer` and `resume` refuse while any of them is still there.
- **`status` shows the run's last activity**, sub-agents included (`run: going, last activity <n>s ago`), and calls a run stuck only after 15 minutes without any; `wait` keeps waiting while it is going.

### Migration
1. Update the harness (skill `harness-start`, Update) and set `plugin: harness-kit@0.0.3`.
2. Nothing else.

## 0.0.2 (2026-12-10)
- **A session outside the Codespace always starts with `plugin.sh`**, which signs the requester in for Codespaces and says the session only relays.
- **The relay waits for a Codespace run until it ends**, so a question it stops on is asked at once.
- **A request is planned and built on its own branch, enforced**: `slice plan`, `slice init` and `slice guard --staged` refuse new slices, specs and product code on the default branch; the Codespace prompt says branches, commits, pushes and the draft PR are harness steps.
- **The guard names a slice that was never started** instead of a finished slice beside it.

### Migration
1. Update the harness (skill `harness-start`, Update) and set `plugin: harness-kit@0.0.2`.
2. Work in progress on the default branch: `git switch -c feat/<feature>` there, push it and open its draft PR, then continue.

## 0.0.1 (2026-12-09)
- First release.

### Migration
1. Nothing: start a repository with skill `harness-start`.
