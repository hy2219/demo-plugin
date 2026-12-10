---
name: upgrade-dependencies
description: "Pick or upgrade frameworks and libraries to current stable versions safely - query registries, read migration notes, upgrade in small steps, record gotchas in docs/VERSIONS.md. Use when adding the first dependencies (the walking skeleton), for version bumps, new majors, or when asked to \"use the latest\"."
---
# upgrade-dependencies

Few-shot: `docs/VERSIONS.md` in the reference (`.harness/reference/docs/VERSIONS.md`). Its baseline table and "Gotchas" section are the model.

1. Get the truth from the package registry of each ecosystem the repository uses, not memory: its version query or metadata URL,
   and GitHub releases (`curl -s https://api.github.com/repos/<owner>/<repo>/releases/latest`).
2. Read the migration notes for every major jump. Search the installed package's type definitions or API docs for renamed options.
3. Upgrade one ecosystem per commit. Run `commands.check` and `commands.test` after each.
4. Write the chosen versions in the dependency manifests, as one set that works together; never fall back to the reference's versions, and never bridge a version clash with a private or internal flag. Commit the lockfile.
5. Record in `docs/VERSIONS.md`: the new baseline and each gotcha with its fix. If a version is deliberately held back, add an entry to `docs/DECISIONS.md`.
   Tools a session needs are versioned in `.harness/toolchain.yml`, which comes from the reference's stack pack: change it in the stack pack (skill `harness-evolve`), and here only through harness-start (Update).
