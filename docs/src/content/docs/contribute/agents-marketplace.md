---
title: Agents marketplace
description: Install Nod's agent skills marketplace for local setup, trust, sandboxed browsing and custom app connectors.
sidebar:
  order: 3
---

This repository ships an agent-agnostic skills marketplace for Nod. Use it when an agent needs guides for running Nod from source, applying trust and approvals, planning sandboxed browser work, or writing custom app connectors.

The primary catalog is [`.agents/plugins/marketplace.json`](https://github.com/n8n-io/nod/blob/main/.agents/plugins/marketplace.json). It lists the `nod` plugin under [`plugins/nod`](https://github.com/n8n-io/nod/tree/main/plugins/nod). Claude Code and Codex manifests live with that plugin so those agents can install the same skills; they are not the primary install path.

## Install

Add `n8n-io/nod` as a marketplace, then install `nod@nod`:

```sh title="Terminal"
# Codex
codex plugin marketplace add n8n-io/nod
codex plugin add nod@nod

# Claude Code
claude plugin marketplace add n8n-io/nod
claude plugin install nod@nod
```

Any client that reads [`.agents/plugins/marketplace.json`](https://github.com/n8n-io/nod/blob/main/.agents/plugins/marketplace.json) can use the same catalog.

## Manual install

Copy the folders under [`plugins/nod/skills`](https://github.com/n8n-io/nod/tree/main/plugins/nod/skills) into your agent's skills directory.

## Related resources

- [Contribute to Nod](/contribute/)
- [Build an app with AI](/contribute/apps/build-with-ai/)
- [Creating your own connectors](/contribute/apps/)
