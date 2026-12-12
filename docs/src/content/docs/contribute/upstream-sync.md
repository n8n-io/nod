---
title: Sync an upstream release
description: Enable automated sync drafts, approve their checks, and review upstream Nod releases before merging them into the fork.
sidebar:
  order: 11
---

Use **Sync upstream** to review a stable Nod release in a draft pull request before you merge it into `zhgqthomas/nod`.

The workflow runs daily at 04:23 UTC. To run it yourself, select **Actions → Sync upstream → Run workflow** and choose `main`. Both triggers share one queue.

## Set up the fork

1. Enable GitHub Actions and the fork's [checks](/contribute/checks-and-tests/). Keep upstream publishing, deployment, repository management, and live evaluation workflows disabled.
2. Allow merge commits. Protect `main` with required reviews and checks. Don't require linear history.
3. Under **Settings → Actions → General → Workflow permissions**, enable **Allow GitHub Actions to create and approve pull requests** and save. Keep the default token permissions read-only.
4. Run **Sync upstream** on `main`. If there's a new release to merge, review the draft and approve its checks.

The sync job uses the built-in `GITHUB_TOKEN` with `contents: write` and `pull-requests: write`. You don't need a separate GitHub App, private key, or personal token. It prepares the merge without checking out or running upstream code. It never approves or merges the PR.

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
2. In the PR merge box, select **Approve workflows to run**. GitHub [requires approval for checks started by `GITHUB_TOKEN`](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs). Anyone with write access can start them. This doesn't approve the merge.
3. Check **PR title**, **CI**, and **Security analysis** on the latest revision. Also check **Docs** when the PR changes the site or its inputs.
4. After the checks pass, select **Ready for review**. Once reviewers approve, use **Create a merge commit**.

:::caution
Squashing or rebasing can drop the upstream commit from `main`'s history. The next run can then propose the same release again.
:::

## Handle a stopped run

- **Missing release or tag:** Check the upstream release and the error in the run log. Don't substitute the upstream branch tip or an older tag.
- **Permission denied:** Check the repository's workflow permissions and branch rules. If an organization policy prevents PR creation, ask an administrator or open the draft manually from the existing sync branch.
- **Missing checks:** Keep the PR in draft. Look for the approval banner, then verify active workflows and path filters. Once you fix the cause, reopen the PR or push a reviewed correction to trigger checks again. A successful sync run doesn't prove that PR checks ran.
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
