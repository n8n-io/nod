import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const upstream = 'n8n-io/nod';
const releaseTag = /^nod-v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

function github(route) {
  const pages = execFileSync('gh', ['api', route, '--paginate', '--slurp'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 ** 2,
  });
  return JSON.parse(pages).flat();
}

export function releaseTags(releases = github(`repos/${upstream}/releases?per_page=100`)) {
  return releases
    .filter(({ draft, prerelease }) => draft === false && prerelease === false)
    .map(({ tag_name }) => tag_name)
    .filter((tag) => typeof tag === 'string' && releaseTag.test(tag))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}

function git(cwd, args, allowed = [0]) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 ** 2 });
  if (result.error) throw result.error;
  if (!allowed.includes(result.status))
    throw new Error(`git ${args[0]} failed (${result.status}): ${result.stderr.trim()}`);
  return result;
}

export function resolveRelease(
  tag,
  { cwd = process.cwd(), remote = `https://github.com/${upstream}.git` } = {},
) {
  if (!releaseTag.test(tag)) throw new Error(`Invalid upstream release tag: ${tag}`);
  git(cwd, ['fetch', '--no-tags', '--no-recurse-submodules', remote, `refs/tags/${tag}`]);
  return git(cwd, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}']).stdout.trim();
}

function findPullRequest(branch) {
  const repo = process.env.GITHUB_REPOSITORY;
  const head = `${repo.split('/')[0]}:${branch}`;
  return github(`repos/${repo}/pulls?state=open&base=main&head=${encodeURIComponent(head)}`)[0];
}

export function prepareSync({
  cwd = process.cwd(),
  remote,
  tags = releaseTags(),
  findPull = findPullRequest,
} = {}) {
  const [tag] = tags;
  if (!tag) throw new Error(`No stable nod-vX.Y.Z release found in ${upstream}.`);
  console.log(`Resolving ${upstream} ${tag}`);
  const target = resolveRelease(tag, { cwd, remote });
  const base = git(cwd, ['rev-parse', '--verify', 'refs/remotes/origin/main']).stdout.trim();
  const includesTarget = (tip) =>
    git(cwd, ['merge-base', '--is-ancestor', target, tip], [0, 1]).status === 0;
  if (includesTarget(base)) {
    console.log(`main already includes ${tag} (${target}).`);
    return;
  }

  const branch = `sync/upstream-${target}`;
  const ref = `refs/remotes/origin/${branch}`;
  const existing = git(cwd, ['show-ref', '--verify', '--quiet', ref], [0, 1]).status === 0;
  if (existing) {
    if (!includesTarget(ref))
      throw new Error(`${branch} does not contain ${tag}. Inspect it before retrying.`);
    const pr = findPull(branch);
    if (pr) {
      console.log(`Review ${tag} and its checks on ${pr.html_url}. No changes made.`);
      return;
    }
  }

  const title = `chore(sync): merge upstream ${tag}`;
  let commit = '';
  if (!existing) {
    const merge = git(
      cwd,
      ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', base, target],
      [0, 1],
    );
    const [tree, ...paths] = merge.stdout.split('\0');
    if (merge.status === 1)
      throw new Error(
        `Resolve merge conflicts for ${tag} (${target}): ${JSON.stringify(paths.filter(Boolean))}`,
      );
    commit = git(cwd, [
      '-c',
      'user.name=Upstream sync',
      '-c',
      'user.email=upstream-sync@users.noreply.github.com',
      'commit-tree',
      tree,
      '-p',
      base,
      '-p',
      target,
      '-m',
      title,
    ]).stdout.trim();
  }
  const workflows = git(cwd, [
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    `${base}...${commit || ref}`,
    '--',
    '.github/workflows',
  ])
    .stdout.split('\0')
    .filter(Boolean);
  if (workflows.length)
    throw new Error(
      `Review workflow changes for ${tag} (${target}) manually: ${JSON.stringify(workflows)}`,
    );
  console.log(
    `Open a draft for ${tag} (${target}) from ${existing ? 'existing' : 'new'} branch ${branch}.`,
  );
  return { tag, target, branch, title, commit };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = prepareSync();
  if (plan)
    for (const [key, value] of Object.entries(plan))
      appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}
