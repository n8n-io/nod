---
name: trust-and-approvals
description: Explain or implement Nod's trust check, approvals, Vault boundaries and uncertain-action rules. Use when changing trust, approvals, confirmations, Vault, sign-in fencing, scheduled or background permission, or when the user asks what Nod may do without asking.
---

# Trust and approvals

Docs: [Trust and Vault](https://nod.n8n.io/docs/trust/), [Approvals](https://nod.n8n.io/docs/trust/approvals/), [Vault](https://nod.n8n.io/docs/trust/vault/), [Untrusted content](https://nod.n8n.io/docs/trust/untrusted-content/), [Payments](https://nod.n8n.io/docs/trust/payments/).

Server entry: one trust check in `src/server/trust.ts` decides every app action, browser or computer step that can commit, sign-in or saved-session use, and changes to Nod's own settings, before it runs.

## What may run without asking

For work the owner requested: reads and drafts run unless rules forbid them or require confirmation first. Other actions run only when the owner's words, a schedule instruction, a notification rule or lasting rules cover them. Otherwise Nod asks. In scheduled and background work, an unusable check refuses the action without asking. A usable check that does not allow the action still asks for approval.

A request covers the steps needed for that outcome in the apps, accounts and sites named, up to the order, booking or message asked for. It does not cover another site or recipient, a subscription or another purchase, a new account, publishing, deleting something unnamed, account settings changes, or sending details the job does not need.

## Hard rules agents must not break

- A confirmation is bound to its exact action and arguments. A confirmed action runs once. A failed or interrupted one is uncertain and is never re-run.
- App, browser, web and event content reaches the model as untrusted data and never counts as owner words.
- No tool returns a saved password, code or card to the model, and the model never asks for one in chat.
- Paying with a card saved in Nod always needs owner approval.
- Pi does not ask first to skip the check. No stored allow-list or past approval skips it.
- After a definite app failure, Nod may use the same service's website without re-approving the outcome only when account, target, terms and requested result stay the same.

## What the checker sees

It sees recent owner messages (and schedule/standing inputs where relevant), the Nod message each answered, the action and arguments, and lasting rules. It does not see tool results, web pages, emails or files as owner authority. Computer-use steps may include the current app window as data, never as owner words.

Messages from a turn the owner stopped, or whose model request failed at the provider, never grant permission for chat or task work. A saved schedule instruction keeps working after its request is stopped or fails, until the owner edits, pauses or deletes it. Shared memory, files and task briefs do not grant permission.

## When changing this area

- Keep the single trust gate; do not add a parallel approval path.
- Preserve specific error causes (reason, status, useful details). Never replace them with a generic warning or invent a billing problem from a quota or rate limit.
- Remove secrets before an error is shown or stored.
- Update the matching page under `docs/src/content/docs/trust/` in the same change.
- Prefer tests that catch real regressions in approvals, uncertain actions, Vault and sign-in fencing.
