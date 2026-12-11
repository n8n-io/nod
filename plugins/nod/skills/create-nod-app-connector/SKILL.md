---
name: create-nod-app-connector
description: Create or update a Nod custom app connector (MCP, HTTP API, or CLI) with its synthetic contract fixture and docs listing. Use for community or partner app folders under src/apps, pnpm create:app, or connector format and test questions.
---

# Write a custom app connector

Docs: [Build an app for Nod](https://nod.n8n.io/docs/contribute/apps/), [Build](https://nod.n8n.io/docs/contribute/apps/build/), [API and CLI](https://nod.n8n.io/docs/contribute/apps/api-and-cli/), [Format](https://nod.n8n.io/docs/contribute/apps/format/), [Test](https://nod.n8n.io/docs/contribute/apps/test/), [MCP, APIs and CLIs](https://nod.n8n.io/docs/connect/mcp-api-cli/).

In this repository, also follow `.agents/skills/create-nod-app/SKILL.md` and `AGENTS.md`.

## Before scaffolding

1. Use a [source install](https://nod.n8n.io/docs/get-started/install-from-source/).
2. Choose the provider's MCP server, HTTP API or non-interactive CLI. Check auth, permissions, plans and a documented read operation.
3. Check the [community apps catalog](https://nod.n8n.io/docs/connect/community-apps/) so you do not duplicate an existing entry.

## Scaffold

From the repository root:

```sh
pnpm create:app <app-id> --type <mcp|http|cli> --auth <method>
```

- MCP/HTTP: supply `--url`; choose `oauth2`, `bearer` or `x-api-key`.
- CLI: `--auth env`, set `--command`, repeat `--env` for credential fields, and pin exactly one of `--npm`, `--pypi` or `--download` (downloads need `--sha256`).

Layout (only fixed MCP apps include `mcp.json`):

```text
src/apps/<app-id>/
  plugin.json
  mcp.json
  io.n8n.nod/
    app.json
    contract.json
```

## Complete the files

- Maintainer details in `plugin.json`; Nod settings in `io.n8n.nod/app.json`; synthetic read fixture in `io.n8n.nod/contract.json`.
- Keep generated `$schema` URLs and the Nod manifest reference.
- Add concrete prompts, requirements and limitations (one to eight unsupported or restricted behaviours).
- Match the fixture to the connection. The same read verifies account access during private setup.
- Keep credentials and private content out of files and prompts.
- APIs and CLIs omit `mcp.json`. MCP apps use Streamable HTTP only (no stdio or legacy-SSE-only packaging in the app format).

## Limits of the format

- One service and one connection method per app folder.
- Fixed MCP/HTTP/CLI download addresses must use public HTTPS on port 80 or 443; OAuth endpoints use port 443. Only n8n's folder allows owner-supplied local or private instance addresses.
- CLI apps must run without interaction in Nod's Linux workspace.
- App folders cannot add install scripts or hooks. Bundled skill Markdown is guidance only; Nod does not execute skill scripts.

## Check

```sh
pnpm check:apps <app-id>
```

Use synthetic data and disposable database schemas. Never call a live model, saved account or real recipient from automated tests. Provider acceptance (sign-in, read, reconnect, disconnect) is a separate maintainer step.

## Scope of changes

Keep work in the app folder unless the shared runtime needs a new supported behaviour. Do not weaken URL checks, Trust, credential removal or account ownership checks to make an invalid app pass.
