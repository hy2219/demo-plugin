# harness-kit changelog

Every release lists **Migration** steps for repositories that already use the plugin (skill `harness-start`, Update).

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
