---
name: verify-done
description: "Produces the evidence block that proves a slice is done (AC to test map, checks, acceptance, secret scan, screenshots) with real exit codes. Use before saying any work is finished or before asking for review."
---
# verify-done

"Done" is a table of evidence, not a sentence.

1. Build the **AC → test map** from `spec.md` and the test files. Every AC has a test that ran and passed.
2. Run the commands from `.harness/config.yml` and record each one:

| Check | Command | Exit | Key output: the facts checked (status, code, counts), never raw dumps | Status |
|---|---|---|---|---|
| Static checks | `commands.check` | | | confirmed / failed / not run |
| Tests | `commands.test` | | | |
| Acceptance | `commands.accept` | | | |
| Mutation (changed files; `mutation.mode` in `.harness/config.yml`) | `commands.mutation`: the slice's stage-8 run, never run again here | | per-package score vs `mutation.threshold`, or `mutation: off` with the reason | |
| Secrets | `commands.secrets` | | | |
| Each other `commands.*` a practice of the reference names for what changed | that command | | | |
| CI (a slice that touches `.github/workflows/`, build files, lockfiles or a recipe a CI job runs; and once per feature before the PR leaves draft) | push, then `gh pr checks --watch --fail-fast` | | each check ✓ or ✗ on the pushed commit; on ✗, read `gh run view --log-failed`, fix, push and run it again; without a remote, `not run` with the reason | |

3. Record what a manual or smoke check observed as facts (status, problem code), never raw output, which can carry secrets or session values.
   Attach a screenshot or e2e trace per feature-map ID, and walk each journey in the running app to where the person lands after success and after a failure, noting whether it matches the AC.
   Judge every finding on this slice's own files (`Touches:`). A finding in another slice's file goes to that slice's `tasks.md` if it has not started, otherwise to `paths.open_questions`; it never reopens this slice.
4. Status words are only `confirmed`, `failed`, `not run` or `unknown`; never "should pass".
5. In a slice, run each command through `slice run <dir> <current stage> -- <command>`; outside one (the install before feature 0, the feature run after the last slice), record command, exit code and output yourself, never in a fake slice. Paste the block into the PR template's **Evidence** as this slice's section.
6. Run `slice check --all`; it must print ✓.
