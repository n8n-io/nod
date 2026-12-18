---
name: setup-nod
description: Run Nod from source on this machine. Use when cloning n8n-io/nod, installing dependencies, starting pnpm start or pnpm run dev, fixing Docker or Vault setup, or opening the local access link.
---

# Set up Nod from source

Docs: [Install from source](https://nod.n8n.io/docs/get-started/install-from-source/). Prefer the [desktop app](https://nod.n8n.io/docs/get-started/install-desktop/) when the user only needs to run Nod. For a VPS or Mac mini reachable from other devices, use [Host your own server](https://nod.n8n.io/docs/deploy/self-host/).

## Requirements

| Need    | Detail                                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node.js | 24.21.0 or newer                                                                                                                                 |
| pnpm    | 10.34.5 via Corepack                                                                                                                             |
| Docker  | Compose v2 and Buildx, running. Docker VMs such as Colima need enough CPU and memory (two CPUs and 8 GB is a starting point).                    |
| Git     | Recent                                                                                                                                           |
| Model   | A [supported model](https://nod.n8n.io/docs/connect/models/), ChatGPT sign-in, or a [local model](https://nod.n8n.io/docs/connect/local-models/) |

## Checkout and start

```sh
git clone https://github.com/n8n-io/nod.git
cd nod
corepack enable
pnpm start
```

`pnpm start` installs when needed, builds the web app, starts PostgreSQL plus the workspace, firewall and browser containers, then serves Nod on `127.0.0.1`. Open the printed link once (`http://localhost:4310/#access=…`). The browser keeps the access cookie afterward.

For day-to-day code changes after the first start, use `pnpm run dev` (see [CONTRIBUTING](https://github.com/n8n-io/nod/blob/main/CONTRIBUTING.md)).

## Vault key

Nod encrypts saved keys, logins and cards with a Vault key. Without the key, saved credentials cannot be read.

- **macOS:** Nod creates and keeps the key in Keychain item `dev.nod.vault`.
- **Linux:** Nod creates `NOD_DATA_ROOT/vault/master-key` (default `.local/vault/master-key`). Keep it with backups. You may set `NOD_VAULT_KEY` instead.
- **Windows:** Generate a key and put `NOD_VAULT_KEY=<key>` in `.env` in the repo root:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

If encrypted data already exists, restore that install's original key. Never invent a new one.

## Day-to-day

| Goal            | Action                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------- |
| Stop            | Ctrl-C, then `docker compose stop`                                                                  |
| Update          | Stop, `git pull`, then `pnpm start`                                                                 |
| New access link | Delete `access-key` under the data folder (`.local/` by default) and restart                        |
| Data location   | `.local/` or `NOD_DATA_ROOT`, plus Docker volumes and the Vault key                                 |
| Slow Docker VM  | Stop Nod, raise CPU/memory (for example `colima start --cpu 4 --memory 8`), then `pnpm start` again |

Settings live in `.env`. Restart after changes. See [Configuration](https://nod.n8n.io/docs/deploy/configuration/).

## Docs-only work

Application Docker and a model are not required. From the repo root:

```sh
pnpm --dir docs install --frozen-lockfile
pnpm --dir docs dev
```

Preview at `http://localhost:4321/docs/`. Before a docs PR: `pnpm --dir docs build`.

## Safety while setting up

- Keep keys, credentials and private content out of Git, logs, prompts and fixtures.
- Do not reset the owner's normal local database from tests.
- Do not call a live model, connected account or real recipient from automated tests.
- Source install listens on loopback. Network access needs a self-hosted setup with a server token and HTTPS.
