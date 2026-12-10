---
name: harness-loop
description: "Entry point for any feature, change or bug request. Turns a request into a spec (spec-kit), a plain-language brief the requester consents to, builds it with slice-pipeline, proves it with verify-done and hands it to a human. Also defines how to ask a human anything. Use whenever someone asks to build, change or fix behaviour, even if they name no skill."
---
# harness-loop

One request = one feature = one branch (`feat/<feature>`) = one pull request, built as one or more vertical slices (`specs/NNN-name/`) by `slice-pipeline`. Commands and paths come from `.harness/config.yml`. Few-shot for every artefact: practice `spec` (skill `reference`).

## 0. Where it runs, draft PR first
Everything from §1 on, specs included, runs where the session hook says this machine builds: the repository's Codespace. A session outside the Codespace runs `bash <this skill's folder>/plugin.sh` before anything else, even when a hook named `<plugin>`, and does only what its answer says: it signs the requester in and prints `<plugin>`, fetching the rest of the plugin first. Elsewhere only relay, by the USAGE text of `<plugin>/bin/codespace.mjs` (read it): `start <the feature branch, else the default branch>`, `run` with the request (skill and section, the requester's words), canvas `harness-pipeline` open; give the requester the run's handback, and their answer back with `answer`.
In the Codespace: without a GitHub remote, stop and say so in `language.user`; there is no other path. Reuse an open PR for the same request (some agents open one themselves), or create the branch and a **draft PR** now. Progress and evidence go in its body; questions go to the requester (§5).
Until consent (§2) commit only the proposal: specs, briefs and the maps they cite. No test or code before it.

## 1. Specify (with spec-kit)
Use spec-kit's commands. The reference's `harness-slice` preset (in `paths.presets`, harness-start Install steps) wraps or replaces each so that it produces this:

| Command | When | Preset | What it must produce |
|---|---|---|---|
| `/speckit-specify` | before consent, per slice | wrap | `spec.md`: one vertical INVEST slice, `**AC-n**` Given/When/Then (max 8) with rejection and failure ACs, glossary words, feature-map IDs, header lines (`slice help`) |
| `/speckit-clarify` | before consent, once per feature | wrap | every point the request leaves open, as a line of the brief's `## Choices` with options prepared (`slice help`), never asked one at a time and never settled by the agent |
| `/speckit-plan` | stage 1, against the code as it is then | wrap, template replaced | `plan.md`: domain model (bounded context, aggregates and the invariants their verbs enforce, value objects, domain events, new glossary terms), the reference files each change mirrors (structure as it is, AGENTS.md §1), per-AC test strategy by layer, mocks and contracts, UI from the catalog, human gates |
| `/speckit-tasks` | stage 1 | wrap, template replaced | `tasks.md`: test tasks only, usually one task ID per AC, a line per test (`slice help`) |
| `/speckit-analyze` | stage 1 | wrap | also checks AGENTS.md, the architecture doc and human gates; no CRITICAL finding left |
| `/speckit-implement` | after consent | replace | runs the brief's slices through `slice-pipeline` (§3) |

spec-kit has no brief, consent or slice state: §2 and the slice CLI add them. Only if spec-kit cannot be installed, write the same files by hand from `paths.presets` and say so in the PR under **Decisions the agent made**.

- First refresh the domain and practice maps for what the request touches (skill `study`). Domain input is the request: its text and the files it names. Quote each rule from it, with source and date, under Clarifications. A document describing several features becomes one request per feature: propose the split, ask which comes first.
- **Slice the whole feature before consent**: vertical slices, each one value a person can use through every layer it needs, never split smaller. With several slices, the first holds what more than one of them uses (contracts, data schema, shared types, routes, the signatures another slice calls, with placeholder bodies) and the others name it alone on `Prerequisites:`, so they build together. Write every slice's `spec.md` now (ACs, `Prerequisites:`, `Touches:`, `Human gates:`) and clarify once for all of them. A chosen capability whose `skeleton` (reference manifest) is not built yet comes first, in the first slice that needs it (harness-start §4).
- Run `slice plan <dir>` for every slice: it names what the change brings along (`companions`, the feature map) and the gates they reach. Put those on `Touches:` and `Human gates:`, with the docs of the changed behaviour (`paths.domain`, `paths.glossary`, and the docs and models the reference's practices keep for it).

## 2. Brief and consent (approval 1 of 2: the plan)
- Write the feature brief `specs/<first slice>/brief.md` from `brief-template.md` in `language.user`: gates, choices and every slice under `## Slices` in build order.
- Put the requester's page first (skill `explain-plainly`: what happens, what is stored or sent, settings and stand-ins); they approve that page, not the technical brief.
- Ask once, as §5 (from a Codespace run, the page and the question are its handback): the choices as a numbered list, each with its lettered options and the recommended one marked, so one line answers all ("1a 2b, go ahead"). Write their words on each choice's `Answer:` and bring the specs in line before `slice init`. Say in plain words what a yes lets the agent do: build every listed slice and commit and push its tests and code to this PR; they approve the result by merging. Offer no option without the push. Ask about every human gate here by pattern, once for every slice of the feature (the brief's "Human gates touched"), in their words, never mid-cycle.
- Put their **literal words** on `Consent:`, quoted again in the PR; never consent for them. A touched gate also needs `Operator check:` with the person's answer.
- Every later slice gets a short `brief.md` (`Value:`, what changes) with `Consent: see specs/<first slice>/brief.md`. A slice found later is added to the feature brief and needs consent again.

## 3. Build (no human unless the loop stops)
Run `slice parallel <every slice of the brief>`: it prints the build order in rounds. Build round by round with `slice-pipeline`; ask nothing except through §5.
A round of one slice runs on the feature branch. The slices of one round run together, once the specs and briefs are committed: each in a worktree and branch (`git worktree add ../<repo>--<slice> -b feat/<feature>--<slice>`) with its own orchestrator (agent `slice-orchestrator`, its brief starting `Repository: <the worktree's absolute path>`), at most `parallel.max` at once.
Such a slice is done only on the feature branch as it is by then: the CLI says when to merge it in and runs the checks and acceptance on the merged code. Merge each done branch into the feature branch as it finishes. Remove merged worktrees.

## 4. Finish
After the last slice: skill `verify-done`, then `explain-plainly` for the result ("한눈에 보기" at the top of the PR body, with what changed since the plan). Run `commands.demo` and give the requester what it prints (how to open the running app), here and whenever they ask to see it.
Fill every section of `.github/pull_request_template.md` (mistakes turned into checks: skill `improve`), run agent `reviewer` on the PR (its pull-request mode, given `git diff <base>...HEAD`, the changed files and the PR body), send each blocking finding to its slice (`slice handoff`, slice-pipeline), then move the PR out of draft (approval 2 of 2).
Never merge. Never start another feature, or a slice the brief does not list, on your own.

## 5. Asking a human
In `language.user` (with `language.plain: true`, in skill `explain-plainly`'s words): **what happened** (1–2 sentences), **why it matters**, **options** (2–3 as a lettered list they answer by letter, recommended first, each with its trade-off and what happens next; when the cause is the agent's own work, the first option is to fix it and carry on), **one concrete question**.
Record it in `paths.open_questions` (Q-NNN), never in the PR body, and block the running slice if it has state (`slice verdict <dir> CANNOT_JUDGE`). Ask it with the session's ask-the-user tool when there is one, so the requester is notified; otherwise end with the question. Then stop.
Resume on the answer in the session: record it with `slice unblock` and next to the question.
