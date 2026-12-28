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
  map --> verify[pnpm verify<br/>runs a flow's tests]:::go
  map --> folders[Feature folders<br/>moved one at a time]:::muted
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

Run `pnpm verify` with the flow's ID. This example verifies the usage flow.

```sh title="Terminal"
pnpm verify usage
```

```mermaid
flowchart LR
  flow([Flow ID<br/>or your diff]):::accent --> db[(Disposable<br/>PostgreSQL)]
  db --> tests[Run the flow's<br/>test files]
  tests --> clean[Remove the<br/>database]:::muted
  clean --> result[Result with the commit,<br/>counts and steps]:::go
```

The command needs Docker. It starts a PostgreSQL container on a free port, runs the files in `verify.tests` against it and removes the container, also when a test fails, the command hits an error or you stop the run. It never uses your normal local database, and it ignores a `TEST_DATABASE_URL` you set. If a run is killed before it can clean up, the next run removes the container it left.

The command takes the flows in order and runs each test file once, also when several flows share it. It prints a flow's result as soon as that flow's files end, so a long run such as `--all` shows results while it works. A test file that prints nothing for 5 minutes is stopped, and every flow that uses it is `not proven`, with that reason. A stopped file can leave the browser processes it started; close them yourself.

| Command                           | Verifies                                                         |
| --------------------------------- | ---------------------------------------------------------------- |
| `pnpm verify usage`               | One flow                                                         |
| `pnpm verify schedules approvals` | Several flows in one run                                         |
| `pnpm verify`                     | Every flow whose `code` or tests differ from `origin/main`       |
| `pnpm verify --base my-branch`    | Every flow whose `code` or tests differ from the branch you name |
| `pnpm verify --all`               | Every flow in the map, as a release exploration does             |

### Read the result

The command prints a result and saves it in your system's temporary folder, outside the repository. Paste it into your pull request.

| Line        | Meaning                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Commit      | The commit the tests ran on. It says so when the folder had uncommitted changes                                                 |
| Result      | `tests passed`, `failed` or `not proven`                                                                                        |
| Counts      | Cases run, passed, failed, cancelled and skipped, with the time the run took                                                    |
| Tests       | One line under each flow: `tests passed`, `failed` or `not proven`, with how many cases passed and what failed or is not proven |
| Not checked | What the command did not do. It does not open Nod, so the interface steps are always listed here                                |

A skipped case proves nothing. The result is `not proven` when any case was skipped or none ran, it names the skipped cases, and the command fails. It is `tests passed` only when every case ran and passed.

### Check the interface

The result ends with each flow's address, steps and expected result. `pnpm verify` doesn't perform them. For a change to the interface, open the address in a running Nod, follow the steps with made-up data and compare what you see with the expected result. Say in your pull request what you saw.

The repository includes an agent skill, `verify`, in `.claude/skills/verify`. It uses this command and says what to report.

A test file can cover more than one flow, so a run also includes cases for other flows.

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
