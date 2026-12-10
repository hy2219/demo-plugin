# Copilot instructions

The short version of `AGENTS.md`, which every Copilot surface loads. Commands and paths are in `.harness/config.yml`.

- **Skills.** New project, existing repository or plugin update: `harness-start`. Any feature or bug request: `harness-loop` (spec → brief and consent → `slice-pipeline` → `verify-done` → one PR per feature).
- **Examples first.** Mirror the closest example from code, never memory: this repository's Exemplars (`docs/ARCHITECTURE.md`), then the reference (skill `reference`). File, directory and test structure, stubbing and where unit, integration and e2e tests live follow the reference. Never mirror "Do not copy" files.
- **By the book** (AGENTS.md §1): DDD, TDD (Red → Green → Refactor), INVEST slices. Each AC is Given / When / Then and its test has the same three blocks, separated by blank lines, never by comments.
- **No comments in implementation code**; tests where and how the reference has them; unit ≥ integration ≥ e2e (`.github/instructions/code-rules.instructions.md`).
- **Tools first.** Before the first check of a session, run the bootstrap (AGENTS.md §4).
- **Checks win.** A failing `commands.check` or `commands.test` means fixing the code, never loosening a rule.
- **Mocks.** Local and test runs mock every external system; production swaps them by environment variables only.
- **UI from the catalog** (`paths.ui_catalog`); a missing component gets its story and test first.
- **No secrets, no real data** (`${ENV_VAR}`, fake test data).
- **Explain plainly** with skill `explain-plainly` ("한눈에 보기") at the plan, the result, a setting change, or when asked.
- **Evidence, not claims.** Command, exit code and key output for every check you say passed; otherwise "not run".
