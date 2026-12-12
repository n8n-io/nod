---
title: Sync an upstream release
description: Set up the sync GitHub App, resolve conflicts, and review upstream Nod releases before merging them into the fork.
sidebar:
  order: 11
---

Use **Sync upstream** to review a stable Nod release in a draft pull request before you merge it into `zhgqthomas/nod`.

The workflow runs daily at 04:23 UTC. To run it yourself, select **Actions → Sync upstream → Run workflow** and choose `main`. Both triggers share one queue.

## Set up the fork

1. Enable GitHub Actions and the fork's [checks](/contribute/checks-and-tests/). Keep upstream publishing, deployment, repository management, and live evaluation workflows disabled.
2. Allow merge commits. Protect `main` with required reviews and checks. Don't require linear history or give the sync App a bypass.
3. Create a GitHub App and install it only on `zhgqthomas/nod`. Give it **Contents: Read and write** and **Pull requests: Read and write**. Leave **Workflows** and **Actions** disabled.
4. Under **Settings → Environments**, create `upstream-sync`. Restrict deployments to the `main` branch. Add `SYNC_APP_ID` as an environment variable and `SYNC_APP_PRIVATE_KEY` as an environment secret.
5. Run **Sync upstream** on `main`. On the first draft, verify that the App opened the PR and the expected checks started.

The workflow uses the read-only repository token for discovery. It builds the merge with Git objects, without checking out or running upstream code. Only branch and PR creation use the App token. That token lets GitHub trigger normal PR events without granting write access to the checks.

## Review a release

The workflow selects the highest numeric `nod-vX.Y.Z` from [upstream releases](https://github.com/n8n-io/nod/releases). It skips drafts and prereleases. It resolves the upstream tag to a commit, even if the fork has a different tag with the same name.

```mermaid
flowchart TD
  release[Stable release commit] --> included{{Already in main?}}
  included -- yes --> done[No change]:::muted
  included -- no --> pr{{Open sync PR?}}
  pr -- yes --> review[Review PR and checks]:::accent
  pr -- no --> prepare{{Safe to merge into a branch?}}
  prepare -- yes --> draft[Open draft PR]:::go
  draft --> review
  prepare -- no --> stop[Resolve manually]:::stop
```

Each target commit has one branch, `sync/upstream-<full-sha>`. Repeated runs leave your revisions intact. If the branch exists but PR creation failed, the next run can open the draft without pushing again.

1. Check the release link and commit in the PR. Review the fork's changes, including Feishu support, workflow permissions, and scripts that run with write access.
2. Check **PR title**, **CI**, and **Security analysis** on the latest revision. Also check **Docs** when the PR changes the site or its inputs.
3. After the checks pass, select **Ready for review**. Once reviewers approve, use **Create a merge commit**.

:::caution
Squashing or rebasing can drop the upstream commit from `main`'s history. The next run can then propose the same release again.
:::

## Handle a stopped run

- **Missing release or tag:** Check the upstream release and the error in the run log. Don't substitute the upstream branch tip or an older tag.
- **Permission denied:** Verify the App installation, environment restrictions, and both repository permissions. Don't switch to a personal token or grant the App workflow access.
- **Missing checks:** Keep the PR in draft. Verify the PR author, active workflows, and path filters. Once you fix the cause, reopen the PR or push a reviewed correction to trigger checks again. A successful sync run doesn't prove that PR checks ran.
- **Conflicts or workflow changes:** Use the tag, commit, and paths in the run log. Follow the manual steps below.

## Resolve a merge manually

In a clean clone of the fork, fetch the exact release. Replace `<tag>` and `<full-sha>` with the values from the failed run.

```sh title="Terminal"
tag='<tag>'
sha='<full-sha>'
git fetch origin main
git fetch --no-tags https://github.com/n8n-io/nod.git "refs/tags/$tag"
git rev-parse 'FETCH_HEAD^{commit}'
```

Stop if the result differs from the logged commit. If the sync branch already exists, inspect it and keep any revisions. Otherwise, start a new branch:

```sh title="Terminal"
git switch -c "sync/upstream-$sha" origin/main
git merge --no-ff --no-commit "$sha"
```

Resolve each conflict and stage the reviewed files. Inspect `.github/workflows/` before pushing. Keep upstream-only jobs disabled and remove any unintended deployment or permission changes. If GitHub requires workflow write access, have an authorized maintainer review and push the branch.

Commit the merge and open a draft against `main` with the release link and full commit. Use a title such as `chore(sync): merge upstream nod-v1.2.3`. Follow the same checks and review process. Never force-push the sync branch or push the merge directly to `main`.

## Related resources

- [Contribute to Nod](/contribute/)
- [Checks and tests](/contribute/checks-and-tests/)
- [Pull requests and releases](/contribute/pull-requests/)
