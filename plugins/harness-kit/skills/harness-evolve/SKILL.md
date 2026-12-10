---
name: harness-evolve
description: "Add or change a methodology, rule, check, capability or exemplar and release it so every project's agents pick it up - code and checks in the reference, rules and procedures in the harness-kit plugin, then tag and publish both. Use in the plugin repository or a reference repository, or to prepare an upstream proposal from another repo."
---
# harness-evolve

Where things live (the plugin is the interface, a reference one implementation of it):
- **Plugin repository**: stack-free rules and procedures (skills, agents, `reference/references`, `harness-start/templates`) and the engines (`bin/`). It names no stack; `check-plugin.py` fails on one.
- **Reference repository**: practices (running examples with tests and checks, indexed in `harness.manifest.yml`); its **stack pack** (`stack`): the stack's instructions, toolchain and scripts, the config and code-rule fragment with the `language` data engines read; and the spec-kit preset (`.harness/presets/harness-slice/`) that implements harness-loop §1. harness-start copies pack and preset into a repository at install and update.
- Every `commands.*` is `just <recipe>`: a reference defines each recipe's logic in its `justfile`, the plugin only names recipes (the reference's `check-reference.py` checks every command has its recipe).
- The plugin only reads a reference. A reference takes the plugin's files through skill `harness-start` (Update), like any repository; other repositories never depend on it.

## Steps
1. **Show it in code.** Add the smallest real example in the reference, with tests. Add it to its `harness.manifest.yml` as a practice (id, `what`, `files`)
   and to the capabilities that bring it. A new capability also carries its interview `ask` and `default`, and the `skeleton` it proves: harness-start reads them, so the plugin never names a capability.
2. **Enforce it.** Add the deterministic check (skill `improve`).
3. **Teach it.**
   - Update the stack-free rules in the plugin's `skills/reference/references/`, the stack's rules in the reference's `<stack>/instructions/`, the skill whose recipe changes, and the reference's preset when a spec step changes.
   - Name the practice by id in the rules; never by a reference file or domain word, and never a stack in the plugin.
   - Language knowledge an engine needs goes into `code_rules.language` of `<stack>/pack.json`, never into the engine. New tools go in `<stack>/toolchain.yml`.
4. **Commit the reference** as `[no-story] …` on a branch: `paths.harness_source` names the harness files, so the slice guard does not ask for a slice. Reference product code still goes through a slice.
5. **Record why.** The reference's `docs/DECISIONS.md` (context, decision, alternatives, revisit trigger).
6. **Release the plugin** (when it changed).
   - Bump `version` in `plugin.json` and `.github/plugin/marketplace.json`, and `plugin:` in the template config.
   - Add a `CHANGELOG.md` entry with **Migration** steps.
   - After merge, tag the plugin repository `harness-kit-v<version>`.
7. **Release the reference** (when it changed, after the plugin tag exists).
   - When the plugin changed, run `copilot plugin update` and skill `harness-start` (Update) in the reference, as in any repository.
   - Bump `version: <x.y.z>` in `harness.manifest.yml` and `reference.ref: v<x.y.z>` in its `.harness/config.yml`, run the reference's own checks (`scripts/check-reference.py`).
   - After merge, tag the reference `v<version>`.
8. Other repositories run `copilot plugin update`, then skill `harness-start` (Update), which asks whether to move to the reference's newest release.
