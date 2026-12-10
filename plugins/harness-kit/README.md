# harness-kit

A GitHub Copilot plugin (Agent Plugins 1.0) that lets agents **start or adopt** a project and build it
the way a **reference codebase** does. The plugin is the interface (rules, procedures, agents, checks) and names no stack; a reference is one implementation of it.
The reference is a separate repository you choose at setup: the body of running examples, pinned by one of its release tags (`v<version>`),
and its stack pack (`harness.manifest.yml` → `stack`) holds everything specific to its languages, frameworks and tools. The reference decides the stack.

## References
Any repository with a practice index (`harness.manifest.yml`) and a stack pack can be the reference, and a repository with code may follow its own code instead (`reference.repo: self`); `harness-start` asks first.

| Reference | Stack |
|---|---|
| [hy2219/demo-reference](https://github.com/hy2219/demo-reference) | TypeScript, Next.js, React, a mock API server, Playwright |

## Who it is for
harness-kit is an **opinionated harness**, not a general-purpose toolbox. It fits a team that:
- builds on the **stack of the reference codebase** it pins (the stack pack brings its rules, tools and checks; another stack needs its own reference and pack);
- runs its agents in **GitHub Copilot** (cloud agent, app, CLI or VS Code). Hooks and agents use Copilot's formats on purpose;
- wants every change **test-first, reviewed and backed by evidence**, and accepts the time that costs;
- follows DDD, TDD, BDD (Given / When / Then) and INVEST by the book, and the reference's file, test and stub structure as it is.

The method itself assumes a few tools and shapes whatever the stack: `just` recipes, local stand-ins for external systems, spec-kit, gitleaks, and, with a UI, a shared component catalog and translated screen text.

It is not a good fit for quick prototypes, for a stack no reference codebase shows yet, or for a team that wants the agent to write code without a spec and a consent step.

## What a request goes through
Every build, change or fix request runs the same loop, however small:

```
request → draft PR (only specs and brief until consent) → spec (spec-kit) → plain-language brief → requester consents
        → per slice: plan and tasks → for each task (usually one AC): failing tests → implement → review → commit → refactor commit when the review lists tidy-ups
        → one tidy of the whole slice (duplicates removed) → mutation once → acceptance (e2e) → drift check → evidence table → pull request → human review
```
The flow diagrams (where a request starts, where it runs, the stages of a slice), the spec-kit table and the stage table are in the repository's [README](../../README.md), in Korean.

- One feature is one branch and one pull request, built as one or more vertical slices.
- A human is needed twice: to consent to the brief, picking from the choices it lists for every point the request leaves open, and to merge. The loop also stops for an open business rule, a review limit or a `human_gates` path.
- The slice CLI (`.harness/bin/slice.mjs`) records the real exit code of every test and check. It refuses a skipped stage, a compile error offered as a failing test, and a review without its reports.

## What it costs
Agent time measured on a feature, without time spent waiting for people:

| Part | Time |
|---|---|
| Spec, brief and consent | about 10 minutes per feature |
| One cycle (test → implement → review → commit) | 2 to 3.6 minutes |
| Fixed cost per slice (plan, acceptance, drift check, wrap-up) | about 20 minutes |

A slice should hold at most 10 cycles, one task ID each (`limits.tasks_per_slice`). One full slice with a couple of review fix rounds takes about **1 to 1.5 hours**;
a feature of two slices takes about 2 to 2.5 hours. Plan in hours per feature, not minutes.
When a slice passes stage 10, the agent goes on to the next slice in the brief without waiting.

## Before you install
- A GitHub repository and GitHub Copilot with custom agents.
- **Models.** Agents name their model in `.github/agents/*.agent.md`:

  | Agents | Model | Why |
  |---|---|---|
  | `builder` | MAI Code 2 | it writes the tests and the code, one run per test task |
  | `reviewer` | Claude Sonnet 5.5 | it runs on another model family than the builder, so they do not share blind spots |
  | `spec-aligner` | Gemini 4 Neon | the plan is a third family, so a gap in the plan is not the builder's or the reviewer's blind spot |
  | the main session | the model picked in Copilot (GPT-6.2 Sol in the Codespace run, `--model gpt-6.2-sol`) | it only coordinates |
  | `slice-orchestrator` | Claude Sonnet 5.5 | it coordinates one slice in a parallel worktree |

  If your organisation's Copilot policy has not enabled a model, Copilot runs its default model and the PR says so.
  Enable the models, or change the `model:` lines in `.github/agents/` to models your policy allows. Keep the reviewer on another family than the builder.
- **GitHub Codespaces.** Your machine needs only the Copilot app: it brings gh and git, and nothing needs node or bash (the same commands on macOS and Windows). Sign gh in once with `gh auth login -s codespace` (a browser approval of the code it prints). A Copilot cloud session is not a place to relay from: it signs in the same way and can create the Codespace, but its network does not reach the Codespace (`gh codespace ssh` fails on `*.rel.tunnels.api.visualstudio.com`); the session hook tells a session there to build nothing and which gh to use. The interview and every build, test and run happen in the repository's Codespace: the session asks only which reference to use, then relays with `gh codespace` commands only, `bin/codespace.mjs` runs Copilot inside the Codespace, and the pipeline canvas follows it live. Add a Codespaces secret `COPILOT_GITHUB_TOKEN` (a token with the Copilot Requests permission) for the repository once.
  The stack pack's `.devcontainer/` gives the Codespace Docker and the toolchain. At the end of a feature, or whenever you ask, the agent runs `commands.demo` in the Codespace, and `gh codespace ports forward` brings its ports privately to your machine's `localhost`.
- Nothing else by hand. The stack pack's `toolchain.yml` becomes `.harness/toolchain.yml`: the Codespace's `.devcontainer/` installs it,
  and so does `copilot-setup-steps.yml` for the cloud agent, which builds where it runs (session-only, checksums verified, no sudo).

## Install
```
/plugin marketplace add hy2219/demo-plugin
/plugin install harness-kit@demo-plugin
```
Then ask one of, naming the skill so that no other installed skill takes the request:
- **"use skill harness-start to start a new project"** in an empty repository (`harness-start`): the session asks which reference to use and creates the Codespace; the interview, the harness and a walking skeleton built through the loop follow there, its questions relayed to you.
  Put any written domain material and any visual design (HTML pages with their styles and images, or screen images) in `.scratch/domain/` first.
  It is committed with the domain map and kept as evidence, so take out real names, customer data and secrets before you add it.
  The design becomes `docs/DESIGN.md` (tokens, components, screens), and the walking skeleton builds its tokens and the components the app shell and home page use in the UI catalog, each with its stories and tests; the rest come with the features whose screens use them.
- **"use skill harness-start to adopt the harness"** in an existing repository: it asks whether to follow the repository's own code or a reference, studies the code, then writes the rules and checks.
  Put any written domain material or visual design in `.scratch/domain/` first: it is read once, after the code, and every place where it disagrees with the code becomes a question for you.
  It stays in the repository as evidence.

`harness-start` writes into the repository everything Copilot reads only from there: `AGENTS.md`, `.github/instructions`, `.github/agents`,
`.github/hooks`, `.githooks/pre-commit`, `.harness/` (config, slice CLI, presets, toolchain), `copilot-setup-steps.yml`, the PR template and `.gitleaks.toml`.
The stack-specific part of these files comes from the reference's stack pack, and the spec-kit preset (`.harness/presets/harness-slice/`) from the reference too, copied at install and again at every update; after that the repository never reads the reference.
Review that diff like any other pull request.

## Your first request
Ask in plain words, for example "고객이 주문을 취소할 수 있게 해주세요" or "let customers cancel an order". You do not need to name a skill.
1. The agent opens a draft PR and writes a `specs/NNN-name/spec.md` for each slice and a one-page brief in the requester's language: flow, input, output, settings, slices. Each slice's plan and tasks come at its first stage.
2. You pick an option for each of the brief's choices and consent. Your words are quoted in `brief.md` (`Answer:`, `Consent:`); without them the slice CLI does not start.
3. The slices run back to back in the Codespace. Follow them on the pipeline canvas, or ask the session for their status.
4. You get a pull request with an evidence table (each acceptance criterion → its test, the check results with exit codes, screenshots) and a plain-language summary.

## Skills by moment
| Moment | Skill |
|---|---|
| New repository, existing repository, or a plugin update | `harness-start` (it reads the repository's state itself) |
| Before writing anything, and while writing the code | `reference` (rules in `.github/instructions`) |
| A request to build, change or fix | `harness-loop` → `slice-pipeline` → `verify-done` |
| Explaining a plan or a result to a non-developer | `explain-plainly` |
| Codebase and domain maps | `study` |
| Behaviour docs | `behaviour-map` (feature map) |
| Unknown code or runtime problems | `investigate` |
| Same mistake twice, weekly retro | `improve` |
| Versions | `upgrade-dependencies` |
| Changing the methodology itself | `harness-evolve` (in the plugin repository and the reference) |

Agents: `spec-aligner`, `builder`, `reviewer`, and `slice-orchestrator` for slices in parallel worktrees.

## What lives where
| In the plugin | In each repository (written by `harness-start`) | Only in the reference |
|---|---|---|
| skills, agents, stack-free rules (`references/`), templates, engines (`bin/`: slice CLI, code rules, install), sessionStart hook, the spec-kit flow (`harness-loop` §1) | AGENTS.md, `.github/instructions`, `.github/agents`, `.github/hooks`, `.harness/` (config, bin, presets, toolchain), `copilot-setup-steps.yml`, CI | running examples, `harness.manifest.yml`, the stack pack, the spec-kit preset, the checks that prove the rules |

## Updating
Every release in [CHANGELOG.md](CHANGELOG.md) has **Migration** steps. After `copilot plugin update`, ask "update the harness" (`harness-start`).
If the installed plugin is newer than `plugin:` in `.harness/config.yml`, the `sessionStart` hook tells the agent to update before other work.

## Troubleshooting
| Symptom | Cause and fix |
|---|---|
| The agent says a tool is missing | Run `bash .harness/bin/bootstrap-tools.sh` with `HARNESS_TOOLS` set to an absolute session-only path, then `source "$HARNESS_TOOLS/env.sh"` (AGENTS.md §4). A blocked download names its host: add it to the firewall allowlist. |
| A commit is refused | The commit hook runs `slice guard --staged`. Its message names the next slice step; take it. Never use `--no-verify`. |
| `slice` refuses a PASS | The refusal says which evidence is missing (a red or green run, a reviewer report). Record it with `slice run`; do not edit `.slice-state.json`. |
| The loop stopped and asks a question | It reached a human gate, a review or drift limit, or a business rule the spec does not answer. Answer it, then `slice unblock`. |
| Reviews ran on the default model | The model in `.github/agents/` is not enabled for your organisation (see "Before you install"). |
| Checks with Docker did not run | Docker is missing. The PR lists those checks as "not run". |

## Removing it
Uninstall the plugin from the same `/plugin` menu you installed it from. Then delete the files `harness-start` wrote (listed under "Install"),
and `git config --unset core.hooksPath` if `.githooks` was the only hook path.

## Companion plugins
- **pstack** (Lauren Tan, `cursor/plugins`): the origin of the behaviour-map idea (`behaviour-map`).
- **Understand Anything** (`Egonex-AI/Understand-Anything`): codebase knowledge graph and domain view (`study`, `investigate`). Installable in Copilot.
- **Modern Web Guidance** (`GoogleChrome/modern-web-guidance`): platform features first (the reference's stack pack).

## Progress canvas
In the GitHub Copilot app, the **Harness pipeline** canvas opens by itself when a session starts in a repository built with the harness (`.harness/config.yml` or `specs/`) or in an empty repository being started; elsewhere, ask the agent to open it. It shows the whole development flow (interview, study, set up, build, review, merged) with where the work is now; before the first slice it names the phase. Once slices exist, a board moves each one from the queue through the pipeline stages to done, with the current test, review rounds, recent commits and pull requests with their checks. It refreshes by itself and only reads the repository.
