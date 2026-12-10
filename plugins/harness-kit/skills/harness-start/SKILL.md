---
name: harness-start
description: "The one way into the harness, whatever the repository holds - an empty repository gets an interview, the install and a walking skeleton learned from a reference codebase; a repository with code gets the harness fitted to it and may follow its own code as the reference; an installed one is brought up to a newer plugin. Use for \"start a new project\", \"adopt the harness\", \"update the harness\", after a plugin update, or whenever the repo has no harness yet."
---
# harness-start

Every section runs in this repository's Codespace. A session outside it runs `bash <this skill's folder>/../harness-loop/plugin.sh` first and does only what its answer says: it signs the requester in, then names the relay, whose `new` asks for the reference and sends this skill as the first run.

## 0. Where this repository stands
`node <plugin>/bin/install.mjs status` says it:

| It says | Do |
|---|---|
| `empty` | §1 to §5 |
| `code` | Existing code |
| `outdated` | Update |
| `installed` | skill `harness-loop` |

The reference (`reference.repo`) is where practices are learned: a harness reference (`owner/name`, a library of practices; the repository is written in its own names, Rules), or `self`, this repository's own code, when the requester is satisfied with how it is written.
With `self` nothing is fetched and there is no stack pack, capability or foreign domain word: the practices are the Exemplars in `docs/ARCHITECTURE.md` (skill `study`).

## 1. Interview (two handbacks, harness-loop §5; recorded only in `.scratch/interview.md`)
Every step reads `harness.manifest.yml` in `.harness/reference/` (`.harness-ref` names its repository and tag). If `plugin:` in its `.harness/config.yml` is newer than the plugin loaded here, stop and ask for a plugin update.
First handback: questions 0–4 together, recommendation first, in the language of the request and in skill `explain-plainly`'s words. Second: question 5.

0. Whether to explain everything in plain words without technical terms (`language.plain`; yes for a non-developer): with yes, every later handback follows skill `explain-plainly`'s table.
1. Product in one sentence and the first user-visible feature. Ask for written domain material or a visual design (HTML with styles and images, or screen images): the relay copies it into `.scratch/domain/`, where it is committed as evidence and never deleted.
2. Capabilities: each of the manifest's `capabilities` except `always` and `backend`, in its order, by its `ask` with its `default` as the recommendation (no `ask`: its id and its practices' `what`). A need no capability covers is not improvised (Rules).
3. The product's name in their words. Never ask a technical value: derive the product id and root package from it and take the other `product.*` values from the stack pack's and chosen capabilities' `config`; show them once with question 5 and change only what they ask.
4. Languages for people (`language.user`, with `language.plain` from the first question), documents (`language.docs`), commits and PR (`language.commits`). Code and agent files stay English.
5. Consent to installing the harness and building the walking skeleton as feature 0. Say that a yes lets the agent commit and push to `feat/walking-skeleton` and its draft PR; offer no option without the push. The skeleton's slices and gates get their own consent in §4.

§3 writes the answers:

| Answer | Goes to |
|---|---|
| reference repository and tag (`.harness/reference/.harness-ref`), languages | `.harness/config.yml` → `reference.repo`, `reference.ref`, `language.*` |
| capabilities; product name and derived values | `.harness/config.yml` → `capabilities` (via `capabilities.mjs`); `product` |
| product sentence, first feature, domain material | §3a (skill `study`); the first feature is §5 |
| visual design | §3b `docs/DESIGN.md` |
| consent (question 5), their literal words | `Consent: "<words>"` in `.scratch/interview.md`; the draft PR quotes it |

## 2. Prepare the session
The Codespace installs the toolchain, spec-kit included; `start` says when it is missing.

## 3. Install the harness
`git switch -c feat/walking-skeleton`: the install, the domain map, the design and the skeleton are its commits, in one PR.

Run the Install steps below: 0, 1 with the §1 answers written into `.harness/config.yml` (`product`, `language`, `reference`), 3 and 4 (no `.ua/` yet).

- `node .harness/bin/capabilities.mjs apply <ids>` merges the fragments and keeps the §1 answers; follow what it prints and resolve a conflict with the requester.
- Gate, all green: `bash .harness/bin/commit-hook.sh --check && node .harness/bin/code-rules.mjs && node .harness/bin/slice.mjs check --all` (`commands.fast_check` applies from feature 0 on).
- Commit everything the install wrote, `.specify/` and spec-kit's `.github/` files included, as `[no-story] Install harness-kit <version>`. Push, open the draft PR, and end the run with "follow harness-start from §3a" on `feat/walking-skeleton`.

## 3a. First domain map (once)
Sort `.scratch/domain/`: a visual design goes to §3b, everything else (and the words on the design's screens) is domain material; ask about a file you cannot place.
Run skill `study` §0 and §2, then commit `.scratch/domain/`, `docs/GLOSSARY.md`, `docs/DOMAIN.md`, `docs/OPEN_QUESTIONS.md` and `docs/ARCHITECTURE.md` as `[no-story] Domain map from the requester`. `.scratch/domain/` is read only here and in §3b.

## 3b. Design input (once, with a visual design)
Without the design-system capability, tell the requester the design is not used. Otherwise write `docs/DESIGN.md` in `language.docs`, the design system's specification, never its code:

| Section | Content |
|---|---|
| Tokens | colour, spacing, type, radius, shadow, motion: value and source file; named by role (`surface`, `space-4`), never by a domain word or screen |
| Components | each repeated element with variants, sizes and states (hover, focus, disabled, error, empty), named by what it is (`Card`); domain content only through props, children or slots (`domain_free`) |
| Screens | each screen and its components: candidate features listed for the requester (§5), never built in the skeleton |
| Gaps | a value left open or contradicted → `docs/OPEN_QUESTIONS.md`; ask, recommendation first |

Never copy the design's markup or styles: the design-system slice (§4) rebuilds each token and component, test first. Commit as `[no-story] Design from the requester`.

## 4. Feature 0: the walking skeleton (through harness-loop)
Plan the slices and ask for consent here (harness-loop §1–2: the brief lists every slice and gate); the run after the answer says "continue `specs/<first slice>` on `feat/walking-skeleton` with harness-loop §3".
Scope: the thinnest end-to-end path the first feature (§1 question 1) will take, with no business rules: the `skeleton` of `always`, `backend` and each chosen capability that path uses, nothing else.
A chosen capability the path does not use stays installed but unbuilt; the first feature slice that needs it builds its `skeleton` (harness-loop §1).
Slices, in brief order (they share the task runner): a first slice for the shared foundation (task runner, build files, CI, contracts), then one per part a person can run or see on its own; a capability with nothing to run alone joins the slice whose path first uses it. Each touches only its own area.
- The first slice creates the task runner, every recipe `.harness/config.yml` names and the `.gitignore` lines for its stack's build outputs; its first cycle adds `commands.fast_check` and its tools before its test (every Red needs a green fast check).
- Each recipe passes while its subject does not exist yet (practice `task-runner`), so no cycle waits for a later one; every commit passes `commands.fast_check`.
- Each piece names its practice (skill `reference`): read its files, then write this repository's version, test first, on current stable dependency versions (skill `upgrade-dependencies`), never the reference's.
- Done when every `.harness/config.yml` command exists here and passes.

## 5. The first feature
The skeleton's last handback names what follows the human's merge of its PR: `Branch:` the default branch, `Next:` `harness-loop: <the first-feature sentence in .scratch/interview.md, quoted>`. A screen in `docs/DESIGN.md` is built from the design-system components; its evidence shows the design screen next to the built one.

## Install steps
Copilot reads rules, hooks and setup steps only from the repository, so they are written there: stack-free files from `templates/` and the plugin, the rest from the reference.
`install.mjs` copies the stack pack's `files` (its `.devcontainer/` included), instructions and `gitleaks_allow` and the reference's spec-kit preset; `capabilities.mjs apply` merges the pack's and capabilities' `env`, `setup_steps`, `config` and `code_rules` and adapts the package roots. Nothing reads the fetched reference in between: every check passes with `.harness/reference/` deleted.

0. **spec-kit** (harness-loop §1): `specify init --here --integration copilot --force --non-interactive` first, so `git status` shows any project file it changed; restore those (`git checkout -- <file>`).
   After step 1: `specify preset add --dev .harness/presets/harness-slice`, then check that `specify preset resolve speckit.implement` points at harness-slice.
   Commit `.specify/` and its `speckit-*` files under `.github/` with the install. If spec-kit cannot be installed, say so in the PR (harness-loop §1 fallback).
1. `node <plugin>/bin/install.mjs install [--self] [<capability id>...]` copies every file and enables the commit hook. Repository-owned files (config, code rules, `.env.template`, `.gitleaks.toml`, PR template, setup steps) are written only when missing; review each file it reports replaced with `git diff`.
   Set `plugin:`, `reference:` and `product:` in `.harness/config.yml`, then run the `capabilities.mjs apply` it names. Never edit instruction or agent files by hand.
3. **Copilot sandbox:** step 1 writes `.github/workflows/copilot-setup-steps.yml`; `capabilities.mjs` adds the setup steps, each with `if: hashFiles('<a file it needs>') != ''`. A private reference needs the Agents secret `HARNESS_REFERENCE_TOKEN`.
4. **Plugins:** step 1 writes `.github/copilot/settings.json` (harness-kit and Understand Anything). Commit `.ua/` except `intermediate/` and `diff-overlay.json`.

## Existing code
The relay's `new` asked whether this repository follows its own code (`install.mjs status` then names `self` after the install) or a reference, which must match the stack of the code here; otherwise stop and say so. Not asked yet: ask it as harness-loop §5, "(a) follow this repository's code as it is (b) follow a reference for what this code lacks or does against its rules".
On branch `chore/harness-<version>`, Install steps 0 to 4, with `--self` for (a). Then, before any rule:

- Ask for requester material (domain or visual design) in `.scratch/domain/`, as §1 question 1.
- Run skill `study` §1, then §1a on the material, then §2. With a visual design and the design-system capability, write `docs/DESIGN.md` as §3b, compared with the existing design system. `.scratch/domain/` is read only here.
- Set every command, path, role glob and human gate in `.harness/config.yml` from the analysis, and fit `code-rules.json` to the layout (`node .harness/bin/code-rules.mjs` names what it still lacks).
  With a reference: each command a `just` recipe, written as practice `task-runner` shows; run `capabilities.mjs apply <ids>` for the capabilities the code uses; fit `.devcontainer/devcontainer.json` (install keeps one that exists) with the stack pack's bootstrap and secret and the ports of every service the code runs.
  With `self`: each command is what `status` listed, as the repository runs it today. Ask the requester once, together, about every command nothing here gives: add it, or leave it empty (an empty `commands.mutation` skips that run; `commands.accept` is always set, to the thinnest check against the running product).
- Store `node .harness/bin/code-rules.mjs baseline` as `legacy`: existing violations stay visible without blocking; new files never join it, and it only shrinks.
- A human approves the Exemplars, "Do not copy" and `legacy`.
- Run every `commands.*` and open `[no-story] Adopt harness-kit <version>` with the evidence block (skill `verify-done`).

## Update
1. Read `CHANGELOG.md` for every version newer than `plugin:` in `.harness/config.yml`.
2. On branch `chore/harness-<version>`, apply each **Migration** in order, one `[no-story]` commit per version. Product code goes through a slice.
   `install.mjs update` refreshes plugin-owned files; repository-owned ones change only through a Migration. Fix what new checks find; never disable one. Rerun `capabilities.mjs apply` when the manifest's capabilities change.
3. With a reference, ask whether to move `reference.ref` to the newest release (`fetch-reference.sh <repo> latest`); keep `reference.repo` unless they name another. When it moves: `fetch-reference.sh <repo> <tag>` (if it cannot read it, `start` says so), `install.mjs update`, `capabilities.mjs apply` (a refused scalar is resolved with the requester).
   A better pattern in a changed exemplar becomes its own refactor slice, never mixed with feature work.
4. Set `plugin:` to the new version, run `commands.check` and `commands.test`, attach the evidence.

## Rules
- Every file meets the three tests of skill `reference` (needed now, this repository's, tested). Never point anything into `.harness/reference/`.
- A practice the reference does not have (a queue, file upload, …) is not improvised: stop and propose it to the reference (skill `harness-evolve`).

## References
Known harness references. Show the list from here.

| Reference | Stack |
|---|---|
| [hy2219/demo-reference](https://github.com/hy2219/demo-reference) | TypeScript, Next.js, React, a mock API server, Playwright |
