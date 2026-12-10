---
name: reference
description: "Get and use the reference codebase (`reference.repo` in .harness/config.yml) as the source of practices: fetch it read-only, pinned to its release tag, then look up the practice for whatever you are about to write and read its files. Every file written from it must be needed now, belong to this repository and be tested; the rules for each area are in `.github/instructions/`. Use before writing any code, test, mock, contract, doc or spec."
---
# reference

**Rule:** the reference gives the **how** (structure, practices, tests, checks), never the **what** (domain).
- Mirror this repository's Exemplars (`docs/ARCHITECTURE.md`) first. Use the reference for practices this repository does not show yet.
- `reference.repo: self`: this repository is its own reference. The Exemplars are the practices, §1 and §2 do not apply, and a concern no Exemplar covers is a question for the requester.
- Read the reference's files, then write this repository's code. Never import or link a reference file.
- Every file you write, whatever it was learned from, meets three tests:
  1. **Needed now:** the current task's test cannot pass without it. Nothing is brought ahead of its task.
  2. **This repository's:** its names, words, settings and structure are this repository's.
  3. **Tested:** the way the reference tests that kind of file, never by a test that exists only so the file has one.
- Domain words, business rules and data come from this repository's glossary, specs and code, or from the requester.
- A practice's structure is followed as it is: files and directories, module layout, test structure, stubbing (fixtures, doubles, stand-ins, mocks) and the unit / integration / e2e split. Inside it, write the practice's idioms (framework use included) in this repository's names; note a different implementation in the PR.
- Never invent a practice from memory for an area that no practice covers. Then stop and ask (or propose one upstream with skill `harness-evolve`).

## 1. Make the reference available (read-only)
- Run `bash .harness/bin/fetch-reference.sh`.
  - It reads `reference.repo` and `reference.ref` from `.harness/config.yml` and writes `.harness/reference/`, which is git-ignored.
  - `reference.ref` is one of the reference's release tags (`v<version>`), so every session sees the same practices. Moving it is an update step (skill `harness-start`, Update).
  - `.github/workflows/copilot-setup-steps.yml` fetches it with `--optional` and only warns when it cannot. If `.harness/reference/` is missing in a session, run the script yourself; if it still fails, report the reference as unavailable in the PR instead of writing from memory.
- Nothing in the repository may depend on `.harness/reference/`. Every check must pass with that folder deleted.
- `glob`, `rg` and other search tools skip `.harness/reference/` because it is git-ignored, so an empty search proves nothing.
  Open reference files by their exact path: from the brief, from the manifest, or from `.harness/reference/FILES`, which lists every file.

## 2. Find the practice
`.harness/reference/harness.manifest.yml` → `practices` is the index: each practice id (for example `e2e`, `task-runner`) has `what` (one line) and `files` (the files that show it).
`capabilities` says which practices a capability brings. Rules and plans name practices by **id**, never by a reference file name.
The orchestrator turns the id into the exact file paths from `files` and puts them in each stage's brief (`Reference example:`), so no stage has to search for them.

## 3. Where the rules are
The repository's `.github/instructions/*.instructions.md` hold the rules for each area, applied by `applyTo`.
The plugin brings the stack-free ones (this skill's `references/`: code rules, secrets and authorization).
Every rule that names a language, framework or tool comes from the reference's stack pack (`harness.manifest.yml` → `stack`), installed for the chosen capabilities (skill `harness-start`).
Commands come from `commands.*` in `.harness/config.yml`.
- A design value `docs/DESIGN.md` leaves open (token, variant, state) is a question for the requester, never a guess.
- Append `.env.template` keys from the shell: Copilot's edit tools refuse `.env*` files.

## 4. How to mirror
1. Read the practice's files, including their tests and the checks that keep them (architecture tests, code rules).
2. Write this repository's version: the same files and directories, error handling, test structure, stubbing, test layers and checks, in this repository's glossary words. Never its dependency versions: pick current stable ones (skill `upgrade-dependencies`) and write the config those versions expect.
3. Name the practice id in your brief, commit or PR (for example "follows practice `task-runner`").
4. When local code and the reference disagree, local code that passes its checks wins in this repository. Report the drift (skill `harness-start`, Update).
