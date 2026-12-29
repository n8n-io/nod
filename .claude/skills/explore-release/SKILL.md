---
name: explore-release
description: Explore a Nod desktop release version for bugs before its pull request is merged, by running every flow's tests and then using the app the way an owner would. Use when asked to explore, try out or bug-hunt a release version or the `release/desktop` pull request.
---

Merging the release pull request publishes the version as the latest, and installed apps can't go back a version. This skill looks for bugs before that merge. It never merges, approves or publishes. A person stays on the merge and decides what the findings mean for it.

`docs/src/content/docs/contribute/desktop-releases.mdx` says where this step sits in a release. `scripts/feature-map.json` lists the flows.

## What it covers today

The app needs a model to get past "Connect an AI provider". `--scripted-model` starts a local stand-in on 127.0.0.1 that answers with fixed text and makes one tool call: a message with the word "remind" creates a schedule named "Scripted reminder" for every weekday at 09:00. With it you cover:

- seven flows through the interface: `onboarding`, `chat-reply`, `chat-stop`, `usage`, `memory`, `bots` and `schedules`;
- `apps` and `channels` up to the step that needs a real account or a second device. Stop there and close the dialog;
- `artifacts`, `vault` and `approvals` through `pnpm verify --all` only.

The last three can't be walked for two reasons. The scripted model makes only that one tool call: each tool call needs four scripted answers (the tool search, the call, the trust check and the final text). And the unpackaged app has no Runtime pack, so Nod has no workspace or browser.

Say this in every result. Don't extend the scripted model during a release. Never connect a live model, your own key, a connected account or a real recipient.

## 1. Check out the version

Read `version` in `desktop/release.json` on the draft `release/desktop` branch. Check out that branch's head commit in a separate detached worktree. Install the root and `desktop` dependencies from their lockfiles. Write down the version and the full commit.

To explore a commit that is not a release, check out that commit the same way. Write down `git rev-parse HEAD` and the `version` in its `desktop/release.json`, and say in the result that it was not the release branch.

## 2. Run every flow's tests

Run `pnpm verify --all`. It needs Docker and uses a disposable database. Under each flow, the `Tests` line says `tests passed`, `failed` or `not proven`, with the cases behind it. A skipped case proves nothing. Keep the whole result. It takes about five minutes on a computer that stays awake.

You can run it in a second terminal while you do steps 3 and 4. Don't run builds or other tests beside it, because a slow computer makes timing cases fail. If a case fails while the app was open, run its flow again by itself with `pnpm verify <flow>` and keep both results.

## 3. Start the same version unpackaged

Packaged builds block remote debugging, so you test the same commit unpackaged. Run `pnpm run desktop:dev --agent --scripted-model`. It prints a debugging port, a throwaway profile and the scripted model's address. Connect with `pnpm exec agent-browser connect <port>`. Use `snapshot` to read a screen and `screenshot <file>` to save it. Never point the app at a normal Nod profile.

Go through onboarding. On the first step, press "Not now" on the "Private computer" panel if it covers the buttons. In "About you", press each choice by its name: an answered question gets an "Edit answer" button that comes before the next choices, and some questions need "Continue" after a choice. In "Connect an AI provider" select "More providers", then "Your own server", enter the printed address and select "Connect". A message with the word "slowly" gets a reply that takes about 20 seconds, which leaves time to press "Stop all work". A message with the word "remind" creates the schedule. The reply has a "See schedule" button. The schedule is also in the nod panel: press the button with the nod's name at the top of the chat, open the "Tasks" tab and look under "Scheduled".

Onboarding turns on the macOS login item for the unpackaged app. Step 5 turns it off.

## 4. Walk each flow

For every flow you can reach, open `verify.open`, perform `verify.steps` and compare what you see with `verify.expect`. Take a screenshot after each step. Use made-up data only. Save screenshots outside the repository.

Settings is one dialog over the chat. `/usage` and `/settings/memory` open it with the chat still behind it in `main`, so read the dialog (`[role=dialog]`), not `main`. Three names differ from what a flow's steps may say:

- `usage`: the requests are behind "Spending history" on the "Usage" page. There is no "Activity".
- `memory`: the notes are behind "Open" on the "Memory" page. A reload goes back to that page, so press "Open" again.
- `schedules`: "Scheduled" is not in the sidebar. It is in the nod panel under the "Tasks" tab (step 3). "See schedule" is a button, not a link.

Also try what the steps don't say: go back, reload, resize the window, leave a field empty, repeat an action. Read the app's log and the page console for errors.

## 5. Stop what you started

Run `pnpm exec agent-browser close --all`. Stop `desktop:dev` with Ctrl+C or a `TERM` signal, never `KILL`: it then quits the app and deletes the throwaway profile. Check `docker ps` for a `nod-verify` container.

Check that nothing still runs from the profile with `ps -axo pid,command | grep nod-agent-`. If the profile's Postgres is still there, stop that process with `kill -INT <pid>`, then delete the profile folder. Never stop a Postgres whose data folder is outside the throwaway profile: a normal Nod on the same computer runs its own. Leave apps and containers you did not start alone.

On a Mac, turn the login item off after the app has stopped. It belongs to the Electron binary, so use the same one. Save this as `login-item-off.js` outside the repository:

```js
const { app } = require('electron');
app.setPath('userData', process.env.NOD_LOGIN_ITEM_DATA);
app.whenReady().then(() => {
  app.setLoginItemSettings({ openAtLogin: false });
  console.log(app.getLoginItemSettings().status);
  app.exit(0);
});
```

Electron writes to its data folder until it exits, so make the folder before the script and delete it afterwards:

```sh
data=$(mktemp -d /tmp/nod-login-item-XXXXXX)
NOD_LOGIN_ITEM_DATA=$data pnpm --dir desktop exec electron <path>/login-item-off.js --use-mock-keychain
rm -rf "$data"
```

It must print `not-registered`, and `ls -d /tmp/nod-login-item-*` must find nothing afterwards.

## 6. Write the Exploration section

The release pull request's description ends with an empty "Exploration" section. The "Release exploration" check on that pull request fails until the section names the explored commit, the version, and either "No bugs found" or a Linear issue for each finding. Your result is that section. Write it in this shape, with the commit and version from step 1:

```markdown
## Exploration

- Explored commit: <the full 40-character commit>
- Version: <the version>
- Flows walked: <each flow you explored in the app>
- Flows not walked, and why: <each other flow: "tests only" with the reason you could not reach it, or "not covered" when its tests failed or were not proven>
- Findings: No bugs found

`pnpm verify --all`: <the result, flow by flow>
```

The check reads the heading and the commit as written. Keep the heading exactly `## Exploration` and give the full 40-character commit, not a short one. If you did not walk every flow you can reach, write `PARTIAL` as a line of its own under the heading and name the missing flows in "Flows not walked, and why". Don't add it to the heading.

Write "No bugs found" only when you found nothing. Otherwise leave "Findings:" empty and add one finding per problem under the list:

```markdown
### Finding 1: <Linear issue> <flow>: <what you saw>

1. <numbered steps to reproduce from a fresh profile>

Expected: <what `verify.expect` says>
Screenshot: <path of the screenshot>
```

Keep `<Linear issue>` as it is. Findings belong in "Nod Intake" in Linear, and a person files them until the team lets an agent do it. That person attaches the screenshot, then replaces `<Linear issue>` with the issue's id or URL. The check fails while a finding has none, so a finding can't be dropped without a trace. Don't file findings yourself, and don't open fixes on the release branch.

Give the section to the person preparing the release, who replaces the empty one in the pull request description with it. Edit the description yourself only when that person asks you to.
