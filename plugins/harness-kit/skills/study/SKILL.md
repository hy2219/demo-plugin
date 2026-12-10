---
name: study
description: "Write and keep apart two maps - the practice map (how to build) from the reference codebase and the domain map (what to build) from this repository and the requester, each claim with its evidence. Use when starting or adopting the harness, before a slice plan, and when asked where a pattern or rule came from."
---
# study

Two questions, two sources. Never answer one from the other.

| Map | Question | Source | Written to |
|---|---|---|---|
| Practice map | **How** do we build it here? | the reference codebase at `reference.ref` (`.harness/reference/`), mapped onto this repository's stack | `docs/ARCHITECTURE.md` → Exemplars, Do not copy, "Practices from the reference" |
| Domain map | **What** are we building, in whose words? | this repository: code, schema, tests, git history, specs, `docs/*.md`, the requester | `docs/DOMAIN.md`, `docs/GLOSSARY.md`, `docs/OPEN_QUESTIONS.md` |

New repository: §0, then §2. Adopted repository: §1, §1a, then §2. Before a slice plan: refresh both maps for what the slice touches only; a slice that changes the domain puts `docs/DOMAIN.md` and `docs/GLOSSARY.md` on its `Touches:`.

## Rules
- Every statement in a map cites its evidence: `path:line`, a test name, a migration, a commit, or the requester's words.
  The requester's words are quoted literally with the date and where they were said (`specs/NNN-name/spec.md` → Clarifications, a brief, a PR comment).
  Once code enforces the rule, add its `path:line` next to the quote. Without evidence it goes to `docs/OPEN_QUESTIONS.md`.
- The practice map never points at a "Do not copy" file, and it never brings a business rule from the reference.
- A knowledge graph is a map, not the territory. Confirm each claim in code or tests before writing it down.
- After the first domain map (§0 for a new repository, §1 and §1a when the harness is adopted), domain input comes only from what the requester gives in a request: its text, or a file they name in it.
  Never scan `.scratch/domain/` or another folder for it, and tell the requester so once the first map is done: a later domain change is a feature request that carries its material itself. `.scratch/domain/` stays in git as evidence and is never deleted; the slice CLI removes only its own `.scratch/<slice>/` folders.
- A visual design goes to `docs/DESIGN.md` (harness-start §3b and Existing code); only the words on its screens come to the domain map.
- Code names stand in backticks (`` `WorkItem` ``); a term whose code name is still open has none. `code-rules` reads them to keep the `domain_free` paths (the design system) free of domain words.
- Business rules are discovered, not decided. A rule the code implies but nobody confirmed is written as "observed in code, confirm with requester".

## Tools
Use a knowledge-graph tool such as Understand Anything when it is installed (`/understand`, `/understand-domain`, `/understand-diff`); the outputs are the same files.
With plain tools: modules, build files, entities, tables and migrations, controllers, state enums and test names for **how**; `git log -S <name>`, `git blame` and PR descriptions for **why**. Label inferences as inferences.

## 0. First domain map (new repository, once, from skill `harness-start`)
1. The material is committed as evidence, so ask the requester to remove real names, customer data and secrets from it first; the secret scan reads it.
2. Read the interview answers and every domain file in `.scratch/domain/`.
3. Write `docs/GLOSSARY.md` (term, meaning, proposed code names in backticks), `docs/DOMAIN.md` (contexts and rules, each quoted with its source and date; no `path:line` yet)
   and `docs/OPEN_QUESTIONS.md` (gaps, and places where the material contradicts itself).
4. Ask about missing core terms and contradictions together as harness-loop §5, recommendation first. Never invent a rule.
5. When the material describes several features, list them for the requester. Each one is built later as its own request (skill `harness-loop`).

## 1. Domain map (this repository)
1. Map modules, entities, tables, endpoints and state enums (§Tools).
2. For each business area, fill `docs/DOMAIN.md` in the shape of the reference's `docs/DOMAIN.md`: bounded context and its module; aggregates, their roots and the invariants their methods enforce (with `path:line`); value objects; domain events and flows (trigger → steps → outcome); external systems and the data exchanged. Add each term to `docs/GLOSSARY.md` with its code names in backticks.
3. Mark what the code does not settle: conflicting rules, dead paths, magic numbers. Ask the history first (§Tools, **why**). Whatever stays unclear goes to `docs/OPEN_QUESTIONS.md`.

## 1a. Requester material (adopted repository, once, from skill `harness-start`)
Run after §1, so the code speaks first. Commit the material with the domain map.
1. Read every domain file in `.scratch/domain/`.
2. Compare each rule, term and flow in the material with the domain map from the code:
   - **both agree**: add the material as a second source next to the `path:line`, quoted with its file and date;
   - **they disagree** (a different limit, an extra state, another name for the same thing): write both sides with their sources to `docs/OPEN_QUESTIONS.md`. Never decide which one is right;
   - **only the material has it**: a candidate feature, listed for the requester; never a rule of the domain map until code enforces it;
   - **only the code has it**: keep "observed in code, confirm with requester".
3. Add the material's terms to `docs/GLOSSARY.md`; a term the code names differently gets both names.
4. Ask about the disagreements together as harness-loop §5, recommendation first, starting with the ones the next request will touch.

## 2. Practice map (the reference)
With `reference.repo: self` skip step 1 and name only this repository's files as Exemplars; a concern it lacks is listed for the requester, never filled from memory.
1. Run `bash .harness/bin/fetch-reference.sh` (skill `reference`). Read its `docs/ARCHITECTURE.md` and `harness.manifest.yml`.
2. For each concern this repository has (or the slice needs), pick one row:
   - **this repository already does it well**: name its file as the Exemplar
   - **this repository does it, but against the rules**: list the file under Do not copy, with the rule it breaks and the reference file that shows the fix
   - **this repository does not have it yet**: name the reference file, and say how it maps onto this stack and these names
3. Write the result to `docs/ARCHITECTURE.md`. With existing code, a human approves the Exemplars and Do not copy lists (harness-start, Existing code).
