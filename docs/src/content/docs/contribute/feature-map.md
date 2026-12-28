---
title: Feature map
description: Find a Nod feature by the name a user gives it, see where its code lives, and prove that it works.
sidebar:
  order: 11
---

This page explains the feature map. It is one file that lists Nod's features and core flows the way a user names them, where the code for each one lives, and how to prove it works.

Use it when a request names something on the screen, such as "the list in the left sidebar", and before you report a change to a flow as done.

## How it works

```mermaid
flowchart LR
  map[scripts/feature-map.json]:::accent --> lint[pnpm run lint<br/>fails when the map is wrong]
  map --> skill[verify skill<br/>runs a flow's proof]:::go
  map --> folders[Feature folders<br/>not moved yet]:::muted
```

The map is [`scripts/feature-map.json`](https://github.com/n8n-io/nod/blob/main/scripts/feature-map.json). It has three parts.

| Part       | Holds                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------- |
| `features` | Each screen or area a user can name, with the web files that belong to it                |
| `flows`    | Each core thing a user does, with every file it runs through and how to prove it works   |
| `shared`   | Page files that two or more features use, with the folder each one is planned to move to |

Names in the code and names on the screen differ. The `bots` feature is **Nods** in the interface, and `scheduled` lives in `tasks.tsx`. The map gives both.

## Features

Each feature has an ID, which is also its planned folder name.

| Field     | Meaning                                                                                            |
| --------- | -------------------------------------------------------------------------------------------------- |
| `name`    | What the user calls it                                                                             |
| `where`   | How the user reaches it, with its address                                                          |
| `current` | The files and folders that hold its web code today                                                 |
| `planned` | The folder it will move to, `src/web/features/<id>`. It doesn't exist yet, so don't import from it |

When a feature moves, list its new folder under `current`, remove the paths that moved and delete `planned`.

## Flows

A flow belongs to one feature but often crosses folders. Approvals run through the trust check on the server and a card in the chat. Vault runs through the server, the browser provider and a settings page. `code` lists all of them.

| Field           | Meaning                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| `name`          | What the user does                                                            |
| `feature`       | The feature the user is in when they do it                                    |
| `code`          | Every file and folder the flow runs through, on the server and in the web app |
| `verify.tests`  | The test files that prove the flow                                            |
| `verify.open`   | The address where the flow starts                                             |
| `verify.steps`  | What to do in the interface, one action per entry                             |
| `verify.expect` | What the user must see when the flow works                                    |

## Verify a flow

1. Find the flow. If your change touches a path under a flow's `code`, verify that flow.

2. Start a disposable database. Most of these tests skip their database cases without one, and a skipped case proves nothing. Never use your normal local database.

   ```sh title="Terminal"
   docker run -d --rm --name nod-verify-db -p 127.0.0.1:55432:5432 -e POSTGRES_USER=nod -e POSTGRES_PASSWORD=nod postgres:17-alpine
   ```

3. Run the files in `verify.tests`. This example runs the schedules flow.

   ```sh title="Terminal"
   TEST_DATABASE_URL=postgres://nod:nod@127.0.0.1:55432/nod pnpm exec tsx --import ./scripts/css-imports.mjs --test tests/schedules.test.ts tests/e2e.test.ts
   ```

4. For a change to the interface, open `verify.open`, follow `verify.steps` with made-up data and compare the result with `verify.expect`.

5. Stop the database with `docker stop nod-verify-db`.

The repository includes an agent skill, `verify`, in `.claude/skills/verify`. It follows these steps and says what to report.

The tests prove the server and the simulated interface. The steps need a running Nod, and no command runs them for you yet. A test file can cover more than one flow, so a pass also runs cases for other flows.

## Keep the map true

`pnpm run lint` runs `scripts/check-feature-map.mjs`. It fails, and names the fix, when:

- a file under `src/web/pages` belongs to no feature, or to two
- a path under `current`, `code`, `verify.tests` or `shared` doesn't exist
- a `planned` folder exists, which means the code moved and the map didn't
- a flow names a feature that isn't in `features`, or lacks its code, tests, address, steps or expected result

The check can't tell whether the steps or the expected result are right. Read them when you change a flow, and correct them in the same change.

## Add a feature or a flow

Add a page file to the `current` list of its feature. Add a feature only for a screen a user would name on its own.

Add a flow when a user can do something that no flow covers and that would be a real loss if it broke. Write the steps as the user's actions, with the labels the interface shows.

## Related resources

- [Checks and tests](/contribute/checks-and-tests/) explains the commands and the test policy.
- [Feature videos](/contribute/feature-videos/) shows a feature in the real interface with made-up data.
- [Architecture](/how-it-works/architecture/) explains the layers the flows cross.
