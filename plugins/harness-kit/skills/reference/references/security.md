---
applyTo: "**"
---

# Secrets and sensitive data

Never put any of the following in code, config, tests, fixtures, docs, commit messages or PR text:
passwords, API keys, client secrets, tokens, DSNs with keys, private keys, cloud account IDs, ARNs, IP allowlists,
internal hostnames, customer or company names, or real people's names and emails.

- Configuration: `${ENV_VAR}` and `.env.template` (keys only). Local defaults point at mocks and are never secrets.
- Test data: generated values, `example.test` emails.
- If you find a secret, do not copy or move it. Flag it as "secret present in <path>, needs rotation".
- The secret scan (`commands.secrets`) runs in the full gate once before the PR and in the repository's CI (the reference's workflow runs `commands.secrets`). The git commit hook runs only `slice guard`. Never bypass either.

# Authorization

- Deny by default. Name what is open (the health check, the app's public assets) and what needs a session; every other request is denied, so a new endpoint is closed until a rule opens it.
- A test proves a request outside the open rules is refused even with a session.
