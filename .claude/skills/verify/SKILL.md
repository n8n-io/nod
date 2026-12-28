---
name: verify
description: Prove that a Nod feature works after a change, using the feature map. Use before you report a change to chat, approvals, schedules, Vault, onboarding, apps, channels, nods, memory, artifacts or usage as done, or when asked where a feature's code lives.
---

`scripts/feature-map.json` lists Nod's features and core flows the way a user names them. Read it first. `docs/src/content/docs/contribute/feature-map.md` explains every field.

## 1. Find the flow

Match the request or your diff to a flow. `name` is what the user does. The feature's `name` and `where` say what the user calls the screen and how they reach it. `code` lists every file and folder the flow runs through. If your diff touches a path under a flow's `code`, verify that flow. Verify every flow the diff touches.

A feature's `current` paths are where its web code is today. `planned` is where it will move. Don't create or import from a `planned` folder.

## 2. Run the flow's tests

Most of these tests skip their database cases without `TEST_DATABASE_URL`, and a skipped case proves nothing. Start a disposable database, never the normal local one:

```sh
docker run -d --rm --name nod-verify-db -p 127.0.0.1:55432:5432 -e POSTGRES_USER=nod -e POSTGRES_PASSWORD=nod postgres:17-alpine
```

Run every file in the flow's `verify.tests`:

```sh
TEST_DATABASE_URL=postgres://nod:nod@127.0.0.1:55432/nod pnpm exec tsx --import ./scripts/css-imports.mjs --test <verify.tests>
```

Read the summary. The flow is proven only when it shows no failed and no skipped test. Stop the database with `docker stop nod-verify-db`.

If the change fixes a bug, first look for an existing case in the flow's test files that covers the broken behaviour, and tighten that case until it fails without the fix. Add a case only when no existing one can be tightened and the bug is in an area the test policy in `AGENTS.md` keeps tests for: the core harness, sandbox isolation, safety, owner isolation or a real integration contract. For any other bug, such as wording, layout or styling, add no test and prove the fix with the steps below.

## 3. Check the interface

For a change under `src/web`, follow `verify.steps` from the address in `verify.open` and compare what you see with `verify.expect`. Use made-up data only. Never use a live model, a connected account or a real recipient.

To see a screen without a server, run the capture script from the `feature-video` skill with a fixtures file and a plan that opens `verify.open` and performs the steps. Read every screenshot it saves.

## 4. Report

Name the flow, the commit, the test files with their pass, fail and skip counts, the steps you performed and what you saw against `verify.expect`. Say which part you could not check and why. Don't report a flow as verified from the tests alone when the change is in the interface.

## Keep the map true

`pnpm run lint` fails when a page file belongs to no feature or a listed path is gone. Update the map in the same change that moves, adds or removes a file. When no flow covers what you changed, add one with its code, tests, steps and expected result.
