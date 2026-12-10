---
applyTo: "**"
---

# Code rules (every stack)

Checked by `.harness/bin/code-rules.mjs` (in `commands.check` and `commands.fast_check`) with the settings and per-language data in `.harness/code-rules.json`.

## No comments in implementation code
- No comments of any kind, not even "why" notes: they go stale as the code changes and mislead later work. A name says what: extract or rename until it does. A reason becomes a test whose name states it.
- Tests explain through names, Given / When / Then blocks and fixtures; a comment there is a last resort of one short line.
- Allowed: a shebang, `# shellcheck disable=SCxxxx # <reason>`, and the markers in `no_comments.allow`. Configuration files and `justfile` recipe descriptions are documentation.
- A file type with no comment syntax in `language` fails the check instead of going unchecked.

## Tests follow the reference
- Test what the reference tests, where and how it does: which kinds of file get a unit test, which are proved through a larger test (a screen with its requests answered by the mock server, an integration test, an e2e journey), and which get none (data or types without behaviour, wiring). Never add a test only so that a file has one.
- Wiring that decides, builds or transforms anything is not wiring: move that logic into a named unit with a test (mutation runs unit tests only).
- Test support (fixtures, fakes, mock servers) is listed once in `test_support`: no test of its own, never mutated, never imported by production code. A module only tests depend on fails until it is listed.

## Mutation testing
- Once a slice, at stage 8 after its tidy, run `commands.mutation`: each package with changed code reaches `mutation.threshold` on the mutants in its changed files (minus `test_support`).
- A survivor means a missing assertion: add it. Never exclude a mutant, lower a threshold or floor, or widen the tool's exclusions. The only accepted survivor is one no test can detect, named in the review with the reason.
- A nightly full run checks every package against its floor; raise a floor when a score rises, never lower one.
- One switch: `mutation.mode` (`off | changed | full`) or `HARNESS_MUTATION=off` for one run. Changing the mode is a human gate; `off` goes into the evidence with its reason.

## No branches in table tests
- A table test asserts every row the same way: each row carries its input and expected value, and the body never picks either with `if`, a ternary, `switch` or a pattern match.
- Rows that need another assertion are another behaviour with its own test. `code-rules.mjs` fails on a branch in a table test (`language.table_tests`).

## Test pyramid
- By count, **unit ≥ integration ≥ e2e**; `code-rules.mjs` only advises when a level has more tests than the one below. Logic is unit-tested, integration tests prove wiring, e2e covers one journey per feature-map row.
- A test is integration when its path matches `pyramid.integration` or it holds a marker from `pyramid.integration_markers`.
