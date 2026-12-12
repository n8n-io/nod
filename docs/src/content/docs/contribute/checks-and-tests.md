---
title: Checks and tests
description: Choose checks for your change, use the Git hooks, and understand which tests and CI checks apply.
sidebar:
  order: 2
---

Choose checks that match the files and behavior you change. This page explains the available commands, Git hooks, test policy, and CI checks.

## Choose the checks

Start with focused checks. Run broader checks only when the change affects shared behavior or the focused checks cannot verify it.

| If you change                              | Check                                                                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| README, contributor instructions, or media | Format the changed text files, check links, and review the rendered text and media. Application lint, tests, and builds are not needed. |
| Docs site pages, configuration, or code    | Run `pnpm --dir docs build` and review the affected pages.                                                                              |
| Application code                           | Run focused tests and the type, import, formatting, or build checks needed for the affected behavior.                                   |

For example, check README formatting with:

```sh title="Terminal"
pnpm exec prettier --check README.md
```

To run one test file while you work:

```sh title="Terminal"
pnpm exec tsx --test tests/approvals.test.ts
```

## Available application checks

App connector changes must pass `pnpm check:apps`. The required CI workflow always runs this command. See [Test the app](/contribute/apps/test/) for fixtures and separate provider acceptance.

Use these commands when needed to verify an application change. They are not a condition for opening every pull request.

```sh title="Terminal"
pnpm run check
pnpm test
pnpm run test:integration
pnpm run build
```

`pnpm run check` checks types, lint rules, import boundaries, and formatting. `pnpm run typecheck` uses the pinned Bun type checker. `pnpm run lint` runs Oxlint and the import checks. `pnpm install` installs both tools. The application and its tests still run on Node.js. `pnpm test` runs deterministic tests and skips database cases without `TEST_DATABASE_URL`. The integration command runs every test in Linux with disposable PostgreSQL and Chromium fixtures. The build command checks types and builds the app.

## Git hooks

`pnpm install` sets up Git hooks with [Lefthook](https://github.com/evilmartians/lefthook).

| Hook       | What runs                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Pre-commit | Prettier formats your staged files. If [Gitleaks](https://github.com/gitleaks/gitleaks) is installed, it scans them for secrets. |
| Pre-push   | `pnpm run typecheck` and `pnpm run lint` run in parallel.                                                                        |

Secret scanning skips its generic keyword check in tests and fixtures. Known key formats fail everywhere, so keep test values synthetic.

## Checks for affected areas

| If you change                           | Also run                                                                                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `desktop/`                              | `pnpm run desktop:test`                                                                                                            |
| `deployment/self-host/`                 | `node deployment/self-host/check.mjs` with the three local images. See [Publish server images](/contribute/container-publishing/). |
| `evals/`                                | `pnpm --dir evals run check` and `pnpm --dir evals test`                                                                           |
| Docs site pages, configuration, or code | `pnpm --dir docs build`                                                                                                            |

The fork doesn't run native desktop releases or [live capability evals](/contribute/evals/). Run desktop checks locally if you change desktop code.

When the evaluation harness changes, CI starts PostgreSQL for its database checks. These checks use synthetic data and disposable schemas.

## Security checks

The **Security analysis** workflow runs on pull requests, on `main`, and each week. Semgrep runs its `p/ci` rules on the repository. Error-level findings fail the job. Metrics and version checks are off. Review parser warnings because a partial parse can leave code unchecked. Run the same check locally:

```sh
semgrep scan --config p/ci --severity ERROR --metrics off --disable-version-check --error .
```

CodeQL checks JavaScript, TypeScript, and Python when the repository is public. To use it while the repository is private, enable GitHub Code Security and set `NOD_PRIVATE_CODEQL` to `true`. The workflow does not change repository access or branch protection.

CI also runs Gitleaks on all fetched Git refs and the checkout. It downloads the pinned scanner through the authenticated GitHub API and checks its SHA-256 before extraction. The exceptions in `.gitleaks.toml` name exact public values, source hashes, or synthetic fixtures. Do not add an exception for a live credential.

Upstream Windows CI downloads Electron through the authenticated GitHub API. The download, cached archives, native fixtures and release build use the checksums shipped with the pinned Electron package. The download token is scoped to its preparation step and is not passed to the test apps.

Windows CI and release builds download NSIS 3.13 from its publisher and check the pinned SHA-256 before installation. Every Windows job uses this compiler, so none of them needs the Chocolatey package feed.

Native Mac update fixtures also use the checksums shipped with the pinned Electron package. They verify the archive without a separate checksum download.

Check dependency advisories in each package:

```sh
pnpm audit
pnpm --dir desktop audit
pnpm --dir docs audit
```

The workspace image installs Python packages from `src/providers/docker/workspace-artifacts.txt` and `workspace-video.txt` with `--require-hashes`. Their `.in` files hold the direct requirements. To update a file, change its `.in` file and compile it with `uv`:

```sh
uv pip compile src/providers/docker/workspace-artifacts.in --python-version 3.11 --python-platform x86_64-manylinux_2_28 --generate-hashes --no-header --no-annotate --output-file src/providers/docker/workspace-artifacts.txt
```

Use the same command for `workspace-video.in`. Check both Linux AMD64 and ARM64 installs. The desktop runtime fingerprint includes both lockfiles, so a change requires a new runtime pack.

Before changing repository visibility, scan all branches and tags. Review existing releases, Actions logs, and downloadable artifacts for private content. GitHub makes the existing Actions history and logs public with the repository. Rotate any exposed credential before publication; deleting its current file does not remove Git history.

## Integration tests

`pnpm run test:integration` runs every test file in Linux, with Chromium and a throwaway PostgreSQL database. It never uses your local database or credentials.

```mermaid
flowchart LR
  build[Build the web bundle<br/>and browser image] --> net[Create an internal<br/>Docker network]:::muted
  net --> db[(Throwaway<br/>PostgreSQL)]
  net --> run[Run every test<br/>with Chromium]:::accent
  run --> clean[Remove containers<br/>and network]
```

The network has no internet access, and your source folders are mounted read-only. The run fails if any test is skipped.

Keep independent browser cases in the matching test files so they can run in separate processes. Use short retry intervals in fixtures that check retry results, not the delay. Keep the same request count and failure checks.

Don't let a test sleep through a real-time window, such as a timeout, a backoff, a rate limit or a refresh interval. Pass a short value through an option, move the stored deadline, or use the test runner's mock timers. A test that only waits makes every run slower for everyone.

The approval application cases share one app and run in order, so they can't run in parallel inside one process. [`tests/approvals-application-cases.ts`](https://github.com/n8n-io/nod/blob/main/tests/approvals-application-cases.ts) holds the cases in three sections, and three small test files each run one section in their own process. Add a case to the section it belongs with. To run them all:

```sh title="Terminal"
pnpm exec tsx --test tests/approvals-application-*.test.ts
```

Wait for a controlled frame to finish loading before checking an old control binding. A reload can still show the previous document while navigation is pending.

## End-to-end tests

[`tests/e2e.test.ts`](https://github.com/n8n-io/nod/blob/main/tests/e2e.test.ts) checks what a user feels when they send several messages, steer and stop work, or Nod restarts. It starts the real Nod in a child process: the server, the thread worker, the Pi runtime, task sessions, schedules and the trust check, on a disposable schema in the PostgreSQL database at `TEST_DATABASE_URL`. Only the model is scripted. There is no memory or trust model, so an outside action asks, except in the approval scenarios: they add a scripted checker that allows a schedule pause only when an earlier owner message asks to pause the synthetic schedules, to check that the request still reaches the trust check in a task started from a short reply, and that a step nobody asked for still waits for the approval card. The run needs no key and gives the same result every time. The test talks to Nod over its HTTP API, like the web app, and restarts it after a real `SIGKILL`.

```mermaid
flowchart LR
  test([Scenario]):::accent -- messages, replies, Stop --> nod[Real Nod<br/>in a child process]
  nod --> pi[Pi runtime]
  pi -- each request --> model[Scripted model]:::muted
  nod --> db[(Disposable<br/>schema)]
  test -- invariants --> db
```

The scripted model behaves like a real one in the ways that matter for the harness. It reads each owner message from the request data and acknowledges every new message with a reaction before it starts work, so steered messages pile up the way they do with a live model. Its tools go through `codemode`.

| Message starts with | What the scripted model does                                                            |
| ------------------- | --------------------------------------------------------------------------------------- |
| `task:`             | Starts a task for that message. The task finishes with `Done:` and its instruction      |
| `hold:`             | Waits until the scenario calls `release` with the same text, or the turn stops          |
| Anything else       | Answers `Answer:` and the message. A scheduled run sends the answer with `send_message` |

A `task:` message that also contains `linger:` keeps the chat turn working after it starts the task, until the scenario calls `release` with the same text. Add `hold:` to keep the task working too, as in `task: linger: hold: book the venue`. Use both to interrupt Nod while the chat and its new task run.

After each scenario, `nod.violations()` checks the invariants a user relies on:

- No turn stays queued or running, and no task stays open.
- No turn failed, apart from the ones the scenario expects.
- Each task's first turn starts from the owner message it serves, and its title matches that message.
- Every owner message gets a reply, a reaction or a task.
- No owner message runs more than once.

To add a scenario, add a subtest to `tests/e2e.test.ts`. Drive Nod with `send`, `release`, `stopTask`, `stopAll`, `crash` and `restart`, check the user-visible result, then assert that `nod.violations()` is empty. A scenario must fail on the code without the fix it protects: run it against `main` once before you rely on it. Set `NOD_E2E_KEEP=1` to keep the data folder with the saved Pi sessions after a run.

Point `TEST_DATABASE_URL` at a disposable PostgreSQL, never your normal local database:

```sh title="Terminal"
docker run -d --rm --name nod-e2e-db -p 127.0.0.1:55432:5432 -e POSTGRES_USER=nod -e POSTGRES_PASSWORD=nod postgres:17-alpine
TEST_DATABASE_URL=postgres://nod:nod@127.0.0.1:55432/nod pnpm exec tsx --test tests/e2e.test.ts
```

CI runs it with the other tests whenever a change reaches the code it imports. Upstream capability evals grade related outcomes with a real model every night, such as `two-requests-flight-then-tickets` for two requests in a row and `send-it-after-a-draft` for a send that needs no second question. See [evals](/contribute/evals/).

## Manual acceptance harness

[`scripts/e2e-nod.ts`](https://github.com/n8n-io/nod/blob/main/scripts/e2e-nod.ts) runs manual scenarios with a configured model key, disposable local database schema, and isolated browser and workspace containers. The harness supplies memory and classification curators. Its onboarding and trust reviews use the selected model at `medium`, as production does, or the model's first advertised level if it doesn't support `medium`. You can check typed approval, decline, and expiry through the configured application path. Without a `nod-workspace` container, set `NOD_E2E_NETWORK` to a Docker network you created for the harness and `NOD_E2E_WORKSPACE_IMAGE` to a workspace image, such as `nod-eval-workspace:latest`. Automated tests use synthetic curators and actions. They never call a live model or connected account.

## Mac guest protection

Run this check on a Mac with Docker running. It creates a disposable Lima VM from a prepared runtime pack. It tests normal startup, stacked AppArmor signals, mount restrictions, and PostgreSQL data after a restart with the old profile restored. It does not use your Nod profile or connected accounts. The check needs 3 GiB of VM memory. It stops the VM before deleting its files. If the VM cannot stop, the check keeps its control files for recovery.

```sh title="Terminal"
pnpm run desktop:prepare
NOD_TEST_GUEST_ASSETS="$PWD/.local/desktop-runtime-assets" node --test --test-name-pattern='guest repair' desktop/test/runtime-assets.test.mjs
```

The normal desktop tests skip this check when `NOD_TEST_GUEST_ASSETS` is absent or the host is not macOS.

## Write tests that catch real regressions

Add a test only when it would catch a real regression in one of these areas. Extend the existing file for that area instead of adding a new one.

| Area                  | For example                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Core harness          | One thread per owner, saved chat and task sessions, one turn per session at a time, stop, interruption, reset and session rebase |
| Sandbox isolation     | Nothing on the host, no keys in the sandbox, contained paths                                                                     |
| Safety                | Approvals, uncertain actions, Vault and sign-in fencing, onboarding task cards                                                   |
| Owner isolation       | Owner scoping, local access, URL guards, redaction                                                                               |
| Integration contracts | Channel delivery, schedule firing, downloads, OAuth completion                                                                   |

Leave out tautological tests, mocks that return what they were told, and tests of UI copy, wording, CSS, constants or configuration. For a change in `src/web`, check it in the running app instead.

## Keep test data synthetic

- Use made-up names, addresses such as `example.com` and fake keys.
- Use disposable database schemas. Never reset or write to your normal local database.
- Never call a live model, a connected account or a real recipient from a test.
- Keep keys, real accounts and private content out of fixtures, logs and screenshots.

## RTK workspace check

The workspace image includes [RTK](https://github.com/rtk-ai/rtk), which shortens command output for the model. This check measures its savings and confirms that exports and file searches stay unfiltered. It runs 15 synthetic cases in disposable containers with networking off. It doesn't call a model or a connected account.

```sh title="Terminal"
docker build -f Dockerfile.workspace -t nod-eval-workspace:latest .
pnpm exec tsx scripts/eval-rtk.ts --smoke
```

`--smoke` runs each case once. Leave it out for three repetitions. Results go to `.local/rtk-eval/candidate`.

To compare with an image built without RTK, run `--phase baseline --baseline <commit> --image <baseline-image>` with the same case version and repetition count. Then run `node scripts/eval-rtk-report.mjs` for the chart and summary.

## What CI checks

CI reads the changed files on pull requests, merge queue checks and pushes to `main`. Formatting, CI selection tests and secret scanning always run. Formatting checks changed files. A change to formatter settings or root dependencies checks all files. The run summary lists the selected checks and the number of integration test files.

**Checks, tests and build** runs on a standard GitHub Ubuntu runner. It installs dependencies once and starts independent checks in parallel. Invalid check selection or a failed command fails the job.

The runner builds the clients before the Linux integration tests. Tests use Chrome or Chromium and a disposable PostgreSQL service. Half the available processors determine test file concurrency. CI caches file timings, not results or private content.

Run CI by hand for the full Linux checks. A newer PR commit cancels the previous PR run. Main checks stay separate for each commit. Only successful CI and Security analysis push runs for that revision count for [image publishing](/contribute/container-publishing/).

On a pull request, Vitest lists files with `--changed` against the merge base. It follows imports and does not execute the tests. The existing Node.js runner executes the selected files with PostgreSQL and Chromium. A failed selection runs all files. Merge queue checks and pushes to `main` always run the full Linux suite.

Inputs outside the import graph force a full test run. These include lockfiles, type and test configuration, client build settings, shared test fixtures, runtime skills and JSON data. Dynamically started provider worker entry points, mounted desktop code and self-host files also use full runs. Desktop runtime changes select desktop and network checks. Web source, public HTML and desktop UI code also use a full run because tests read the generated clients. Oxlint enables each stable rule that the current code can pass. Its configuration lists the rules disabled for existing findings.

```mermaid
flowchart TD
  files[Changed files] --> main{{Main or merge queue?}}
  main -- yes --> full[Full Linux suite]:::go
  main -- no --> scope{{Known impact?}}:::accent
  scope -- no --> full
  scope -- yes --> selected[Checks for affected areas]:::go
```

CI tests the [selection rules](https://github.com/zhgqthomas/nod/blob/main/.github/scripts/ci-scope.mjs) with disposable Git histories for removed tests and renames. Workflow changes run actionlint. CI scans Git history without deleting Git notes.

## Enable the fork workflows

Keep default workflow permissions read-only. In **Actions**, check each workflow individually. Forks can start with scheduled workflows disabled.

1. Disable **Build desktop release**, **Release desktop**, **Recover desktop release**, **Build Linux desktop**, **Self-host bundle**, **Evals**, **PR author label**, and **Dependabot auto-merge**. Do this before merging upstream metadata. Review new workflows on every sync.
2. Enable **CI**, **Security analysis**, **PR title**, and **Docs**. Only CodeQL needs permission to upload security events. Docs checks links and attaches the site without deploying it.
3. On a test PR, check the job names before requiring **Checks, tests and build**, **Secret scanning**, **Conventional PR title**, **Semgrep**, **CodeQL (javascript-typescript)**, and **CodeQL (python)** on `main`. Don't require path-filtered Docs on every PR. Keep merge commits available for syncs.
4. Configure [Sync upstream](/contribute/upstream-sync/) and [Publish containers](/contribute/container-publishing/) before enabling them. Allow Actions to create pull requests, protect release tags, and review package access. Enabling these workflows allows future runs to create draft PRs and publish images.

## Verify the rollout

Locally, run `node --test .github/scripts/ci-scope.test.mjs`, check the six workflows with actionlint, and run `pnpm --dir docs build`. These checks don't grant permissions, publish images, or update a server.

Review the first sync draft, select **Approve workflows to run**, and verify the required checks start. Check disk use and elapsed time on both native runners. Verify anonymous pulls of all three images on both platforms before using a release. To pause, disable **Publish containers** and **Sync upstream**, then inspect running jobs and [recover partial updates](/contribute/container-publishing/#recover-a-partial-update) before resuming.

## Related resources

- [Contribute to Nod](/contribute/)
- [Capability evals](/contribute/evals/)
- [Pull requests](/contribute/pull-requests/)
- [Desktop releases](/contribute/desktop-releases/)
