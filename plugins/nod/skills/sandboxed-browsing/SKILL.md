---
name: sandboxed-browsing
description: Plan or implement work that uses Nod's sandboxed workspace and browser. Use for browser tasks, agent-browser flows, handoffs, downloads, workspace commands, firewall limits, or when explaining what the sandbox and browser can reach.
---

# Sandboxed browsing tasks

Docs: [Sandbox and browser](https://nod.n8n.io/docs/how-it-works/sandbox-and-browser/), [Nod's browser](https://nod.n8n.io/docs/use/browser/), [Workspace](https://nod.n8n.io/docs/use/workspace/), [Browser steps in Approvals](https://nod.n8n.io/docs/trust/approvals/).

## Boundaries

- Commands run as an unprivileged user in the workspace container. The browser runs in a separate container.
- Provider keys and the owner access key stay in the server process. They never enter the sandbox or the browser.
- The browser and web tools reach only public addresses. Workspace network access goes through the firewall (private and reserved addresses blocked on source/self-hosted installs).
- Leave the page to Pi and agent-browser. Do not add page-parsing scripts, snapshot regexes or field checks around the browser beyond the two server reads documented for trust and confirmations.

## Browser behaviour for task design

- Nod has one Chromium profile that keeps cookies and carts; each chat, task, schedule/background run and subagent gets its own tab.
- Steps toward the asked outcome (cookie banner, add to basket, delivery choice) can run without confirmation unless rules say otherwise. Steps that could send, submit, pay or change something outside the request wait for the owner.
- Sign-in can use Vault logins without showing the password to the model. Passkeys are unavailable in Nod's browser; use another sign-in method.
- When Nod needs the owner on the page, it hands over the live browser. Returning control continues the task; it does not post a message. Saving a typed login to Vault is an explicit owner action.

## Uncertain and interrupted actions

A cancelled, timed-out or interrupted browser or workspace action may have already happened. Do not retry it. Check the result first, either by asking the owner to inspect the site or by inspecting it when the owner asks. A new attempt needs an explicit owner request. Never automatically retry an action after any side effect, approval or reply has started.

## Workspace commands

Every model-issued Bash command passes the same trust checker as app and browser actions. Failed checks are refused; no pending shell approval is saved. Command output is redacted of known secrets before it is recorded for Usage.

## Implementation notes

- Browser driver code lives under `src/providers/agent-browser/`.
- Workspace command supervision is in `src/providers/docker/command.ts`.
- Do not mount the data root into a container or pass the owner key into a container or prompt.
- Artifact HTML renders only as `srcdoc` in a sandboxed iframe without same-origin, behind a no-network CSP.
