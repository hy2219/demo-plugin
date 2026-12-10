---
description: "Identify underspecified areas and ask targeted clarification questions."
---

## Harness rules

- Ask only about **business rules and intent**. Technical choices come from this repository's own code and `AGENTS.md`.
- For a user-visible slice, the journey is intent: ask where the person lands and what they see after success and after each failure when the spec does not say.
- Never ask one at a time and never settle a point yourself: write every point the request leaves open (a rule, a limit, what the person sees when the action fails, finds nothing, is refused or meets someone else's change) as one line of the feature brief's `## Choices`, with the options prepared and the recommended one first: `- <point>: (a) <option> (b) <option>`; `- none` when the request settles them all (`slice help`).
- The requester picks with the consent, in `language.user` (skill `harness-loop` §2); their words end the line as `Answer: "…"`. Record the answers in the spec. A point they leave open goes to `paths.open_questions` with an ID and stays out of the build.

{CORE_TEMPLATE}
