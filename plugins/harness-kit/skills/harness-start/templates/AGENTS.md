# AGENTS.md

This repository is built with the **harness**: the `harness-kit` Copilot plugin, a reference codebase (`reference.repo`) and the settings in `.harness/config.yml`.
Read this file, then `.harness/config.yml`, then the docs it points to.

## 1. The codebase is the specification

- **Few-shot examples come only from code, never from memory.** Before writing a file, mirror the closest example's layout, names, tests and error handling:
  first this repository's Exemplars (`docs/ARCHITECTURE.md`, approved by a human), then the reference (skill `reference`) for what this repository does not have yet, in this repository's names and style. Never mirror a "Do not copy" file. The rules apply whatever an example does.
- **How comes from the reference; what comes from this repository.**

  | From the reference | From this repository |
  |---|---|
  | module structure, layers | the domain: glossary words, business rules, data, states |
  | error handling, security, contracts, mocks, config style | existing models, APIs, tables and integrations |
  | test layout, fixtures, doubles, naming; checks and the loop | specs, open-question answers, the requester's words |

  Never copy the reference's domain. A business rule neither the spec nor this repository answers is a question for the requester.
- **Structure comes from the reference as it is**: everything in the left column, plus file and directory layout and where unit, integration and e2e tests live, follows the practice's files; only names, domain and dependency versions are this repository's (current stable ones, skill `upgrade-dependencies`, with their config written for them). An adopted repository keeps its approved Exemplars' layout until a refactor slice moves it.
- **Inside that structure, the practice's implementation is the best practice**: write the same idioms (framework use included) in this repository's names; when the implementation differs, say why in the PR under "Decisions the agent made".
  An area no practice covers (a message queue, file upload, …) stops for a human; a new practice starts in the reference, with tests.
- **The methods, by the book:**
  - **DDD:** one ubiquitous language (`paths.glossary`) in specs, code and tests; a bounded context is a module; an aggregate root guards its invariants, refers to other aggregates by id, and one transaction changes one aggregate (across aggregates: domain events); value objects are immutable; what the domain may depend on is in the stack instructions and their architecture test.
  - **TDD:** Red → Green → Refactor. No production code without a test that fails for the missing behaviour; the smallest change that turns it green; refactor only on green, never changing behaviour.
  - **BDD:** every acceptance criterion is Given / When / Then, and its test has the same three blocks, separated by blank lines, never by comments.
  - **INVEST:** every slice is Independent, Negotiable, Valuable, Estimable, Small and Testable: one vertical slice a person can use through every layer it needs.
  - **Test pyramid:** unit tests most, integration fewer, e2e fewest. Unit tests give collaborators stubs; the doubles each level uses follow the reference. Each external dependency is chosen by the run environment's configuration, so no layer changes code to swap it.

## 2. Trust pyramid (most trusted first)

1. **Deterministic checks** (compiler, types, formatters, architecture tests, tests, secret scan). A failing check means fixing the code, never weakening, skipping or deleting the check.
2. **Runtime evidence**: run the stack (`commands.up` + app), follow `docs/FEATURE_MAP.md`, attach screenshots or traces.
3. **Prose**: this file and `.github/instructions`, only for what tools cannot check. A reviewer correcting the same mistake twice makes it a check (skill `improve`), not a sentence here.

## 3. How work flows

Every request goes through skill **`harness-loop`** (spec-kit spec → brief and one consent → `slice-pipeline` per slice → `verify-done` → one PR per feature, merged by a human).
- Unclear or conflicting guidance: decide by precedence (checks > this file > `.github/instructions` > skills > agent files), note it in the PR, continue.
- Loop state (`specs/NNN-*/.slice-state.json`) changes only through `node .harness/bin/slice.mjs`; its `help` lists stages and refusals.

## 4. Commands and tools

Commands are `commands.*` in `.harness/config.yml`, run in the repository's Codespace (`.devcontainer/`, owned by this repository: a slice that adds a service, port or tool updates it, as `slice plan` names; outside a Codespace, harness-loop §0). The full gate (skill `verify-done`) runs once per slice and before the PR leaves draft, never per commit.
Never assume `copilot-setup-steps.yml` ran. Before the first check of a session, and whenever a tool is missing (a missing tool is not a question for the user):
`export HARNESS_TOOLS="${XDG_CACHE_HOME:-$HOME/.cache}/harness-tools"; bash .harness/bin/bootstrap-tools.sh; source "$HARNESS_TOOLS/env.sh"` (versions from `.harness/toolchain.yml`, spec-kit included; `source` again in every new shell).
- Never use sudo, change shared system or home settings, or change dependencies or lockfiles to get a tool.
- A blocked download goes in the PR with its host name. Docker comes with the Codespace: without it, a check that needs it is "not run" in the PR, and a slice stage that needs it stops (harness-loop §5).

## 5. Never

- Commit with `--no-verify` or change `core.hooksPath`. A refused commit names the next slice step; take it.
- Write secrets, tokens, passwords, account IDs, internal hostnames or real people's data, even as local defaults: use `${ENV_VAR}` and `.env.template` (keys only). Local stand-ins need none: local defaults point at stand-in services that run without a password.
- Build UI from raw controls or ad-hoc styles: use the catalog (`paths.ui_catalog`); a missing component gets its story first.
- Call a real external system from local runs or tests: add a mock (the reference's stand-in or mock practice) first.
- Edit the files `roles.nobody` names: they come from the plugin and the reference (skill `harness-start`).
- Mix a refactor with a behaviour change in one commit.
- Keep a test or code nothing uses: a switched-off test, a helper no file names, a name kept behind an "unused" suppression, the leftovers of a changed approach. Delete it in the change that orphans it (`code-rules.mjs` refuses what it can see; the reviewer blocks the rest).
- Comment code. A name says what and a test name says why; comments go stale as the code changes and mislead later work (`code-rules.mjs` refuses them; instruction `code-rules`).
