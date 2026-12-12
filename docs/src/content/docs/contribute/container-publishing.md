---
title: Publish server images
description: Publish a verified set of Linux images for the fork, check anonymous pulls, and recover an interrupted release.
sidebar:
  order: 12
---

Use **Publish containers** to publish matching server, browser, and workspace images from `zhgqthomas/nod` to GitHub Container Registry (GHCR).

Each image supports `linux/amd64` and `linux/arm64`. Publishing doesn't change any running server.

## Set up publishing

1. Protect `main` against force pushes. Require reviews and the [fork checks](/contribute/checks-and-tests/). Review workflow changes before merging them.
2. Create a tag ruleset for `v*`. Restrict creation to release maintainers and block updates and deletion. The workflow rejects unprotected release tags.
3. Allow the repository's Actions token to write packages. Give this repository write access to any existing packages under **Package settings → Manage Actions access**. Keep other tag writers disabled.
4. Enable [Publish containers](https://github.com/zhgqthomas/nod/blob/main/.github/workflows/docker-publish.yml) in **Actions**. Check that both Ubuntu runner architectures have enough disk space and time for the first uncached build.

Only the publisher gets `packages: write`. The separate release notes job gets `contents: write` only for a stable release. The build jobs need neither permission.

## Choose the release

```mermaid
flowchart TD
  push[Push to main] --> checks[Check the exact main commit]
  checks --> test[Build and test both platforms]:::go
  test --> fixed[Save three sha-commit indexes]
  fixed --> edge[Advance edge]:::go
  tag[Protected vX.Y.Z tag] --> reuse[Recheck main and reuse the indexes]
  fixed --> reuse
  reuse --> stable[Publish X.Y.Z and update latest if highest]:::go
```

Both paths require successful `ci.yml` and `security.yml` push runs on `main` for the same full commit. The workflow waits up to an hour. A pull request, schedule, or manual check doesn't count.

On `main`, each native runner builds three images. The build context excludes deployment configuration, backups, and local credentials. Each runner loads the images for `deployment/self-host/check.mjs` and exports the same build by digest. Both checks must pass before the publisher can move any tag.

The publisher writes `sha-<full-fork-commit>` first. It advances `edge` only if that won't undo a newer publication. It never moves a fixed tag to different content.

To release a stable version, wait for the public commit images. Create a protected Git tag such as `v1.0.0` on that exact commit. Use three decimal numbers without leading zeros, prerelease suffixes, or build metadata.

The publisher rechecks all six images without rebuilding them. It writes `1.0.0` and advances `latest` only for the highest complete version. For example, `1.10.0` ranks above `1.9.0`. A stable release doesn't move `edge`.

Choose the fork's version independently. The workflow records the highest stable upstream `nod-vX.Y.Z` whose commit is in the fork commit's history. Neither upstream tags nor desktop release files select a fork release.

The [release notes](https://github.com/zhgqthomas/nod/releases) list the fork tag and commit, the upstream tag and commit, and all three index digests. Each image carries `org.opencontainers.image.revision`, `org.opencontainers.image.source`, `io.github.zhgqthomas.nod.upstream.version`, and `io.github.zhgqthomas.nod.upstream.revision`.

## Check the first public release

:::caution
A public repository can create private packages. Don't announce a release until anonymous pulls work for all three packages on both platforms.
:::

1. Open each package under **Packages**: `nod-server`, `nod-browser`, and `nod-workspace`. Under **Package settings**, check the linked repository and change the visibility to **Public**.
2. If the first run stopped at the anonymous check, select **Re-run failed jobs**. The workflow reads the indexes and platform metadata without signing in.
3. On a clean Docker host, pull all six images with an empty client configuration. Use `edge` for the first run or replace it with a fixed version.

   ```sh title="Terminal"
   (
     set -eu
     config=$(mktemp -d)
     trap 'rm -rf "$config"' EXIT
     tag=edge
     for arch in amd64 arm64; do
       for name in nod-server nod-browser nod-workspace; do
         ref="ghcr.io/zhgqthomas/$name:$tag"
         docker --config "$config" pull --platform "linux/$arch" "$ref"
         docker --config "$config" image inspect --format \
           '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref"
       done
     done
   )
   ```

4. Check the platform on each pull. Compare the six revisions and the three index digests with the run's `publication` artifact.

## Recover a partial update

:::caution
GHCR can't update three packages in one transaction. Don't deploy mixed tags, even if one of the packages already shows the new version.
:::

1. Pause new releases. To stop new runs, select **Actions → Publish containers → Disable workflow**. Check for running or queued jobs before changing anything.
2. Download the original `publication` artifact. Its `plan.json` records the previous digest (`before`) and intended digest (`target`) for each tag. `null` means the tag didn't exist. Check the run summary for written and pending references.
3. Read every affected tag again. For example, run `regctl manifest head ghcr.io/zhgqthomas/nod-server:edge`. Stop if any digest matches neither recorded value. Investigate the other writer before continuing.
4. Re-enable the workflow and select **Re-run failed jobs** on the original run. It skips matching tags and finishes the same plan. If GitHub replaced a pending job, rerun that job after the queue clears.
5. Check the final digests and repeat the anonymous pulls. If only the notes failed, rerun that job. It won't replace different release notes.

To restore a previous rolling tag during an incident, pause all writers and get approval first. Confirm the three `before` digests form a complete known-good set. Copy each saved index back to its original rolling tag with `regctl image copy <package>@<before-digest> <package>:<rolling-tag>`. Read back all three digests. Never overwrite a fixed tag or guess a missing digest.

If the plan expired or a fixed tag conflicts, stop and compare the original run logs and release notes. Keep deployments on the last verified fixed version. Restoring a tag doesn't restore a database.

## Related resources

- [Contribute to Nod](/contribute/)
- [Checks and tests](/contribute/checks-and-tests/)
- [Host your own server](/deploy/self-host/)
- [Back up and update a server](/deploy/server-operations/)
