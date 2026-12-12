import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { releaseTags } from './upstream-sync.mjs';

export const repository = 'zhgqthomas/nod';
export const upstream = 'n8n-io/nod';
export const images = ['nod-server', 'nod-browser', 'nod-workspace'];
export const platforms = ['amd64', 'arm64'];
export const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const commit = /^[a-f0-9]{40}$/;
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 << 20 }).trim();

export function compare(a, b) {
  const left = a.split('.').map(BigInt);
  const right = b.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export function event(env = process.env) {
  assert.equal(env.GITHUB_EVENT_NAME, 'push');
  assert.equal(env.GITHUB_REPOSITORY, repository);
  const { GITHUB_REF: ref, GITHUB_SHA: sha } = env;
  assert.match(sha, commit);
  if (ref === 'refs/heads/main') return { sha, version: '' };
  const version = ref.replace(/^refs\/tags\/v/, '');
  assert.ok(
    ref === `refs/tags/v${version}` && semver.test(version) && version.length <= 128,
    'Invalid release tag',
  );
  assert.equal(env.GITHUB_REF_PROTECTED, 'true', 'Protect v* tags before publishing');
  return { sha, version };
}

export async function api(path, options = {}) {
  const response = await fetch(`https://api.github.com/repos/${path}`, {
    method: options.body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(options.body),
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  });
  if (response.status === 404 && options.optional) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(`${path}: GitHub ${response.status} ${result.message}`);
  return result;
}

export async function checkTag({ version, sha }) {
  const tag = await api(`${repository}/commits/tags/v${version}`);
  assert.equal(tag.sha, sha, `v${version} moved`);
}

export async function checks({ sha, version }, wait = 0) {
  assert.equal(git('rev-parse', 'HEAD'), sha);
  const deadline = Date.now() + wait;
  for (;;) {
    const pending = [];
    for (const file of ['ci.yml', 'security.yml']) {
      const { workflow_runs: runs } = await api(
        `${repository}/actions/workflows/${file}/runs?branch=main&event=push&head_sha=${sha}&per_page=100`,
      );
      const run = runs
        .filter(
          (r) =>
            r.path === `.github/workflows/${file}` &&
            r.repository.full_name === repository &&
            r.head_repository?.full_name === repository &&
            r.event === 'push' &&
            r.head_branch === 'main' &&
            r.head_sha === sha,
        )
        .sort((a, b) => b.id - a.id)[0];
      if (run?.status !== 'completed') pending.push(file);
      else if (run.conclusion !== 'success')
        throw new Error(`${file} run ${run.id}: ${run.conclusion}`);
    }
    if (!pending.length) break;
    if (Date.now() >= deadline)
      throw new Error(`No successful main push for ${sha}: ${pending.join(', ')}`);
    await delay(Math.min(30_000, deadline - Date.now()));
  }
  const { status } = await api(`${repository}/compare/${sha}...main?per_page=1`);
  assert.ok(['ahead', 'identical'].includes(status), `${sha} is not on main`);
  if (version) await checkTag({ version, sha });
}

export async function baseline() {
  const releases = [];
  for (let page = 1; ; page++) {
    const batch = await api(`${upstream}/releases?per_page=100&page=${page}`);
    releases.push(...batch);
    if (batch.length < 100) break;
  }
  const tags = new Map(
    git('ls-remote', '--tags', `https://github.com/${upstream}.git`, 'refs/tags/nod-v*')
      .split('\n')
      .map((line) => line.split('\t').reverse()),
  );
  const history = new Set(git('rev-list', 'HEAD').split('\n'));
  for (const tag of releaseTags(releases)) {
    const ref = `refs/tags/${tag}`;
    const sha = tags.get(`${ref}^{}`) ?? tags.get(ref);
    assert.match(sha, commit, `Cannot resolve ${ref}`);
    if (history.has(sha)) return { version: tag.slice(5), sha };
  }
  throw new Error('No upstream stable Nod release in this commit’s history');
}

if (import.meta.main) {
  const source = event();
  await checks(source, 60 * 60_000);
  const base = await baseline();
  const artifacts =
    Number(process.env.GITHUB_RUN_ATTEMPT) > 1
      ? (await api(`${repository}/actions/runs/${process.env.GITHUB_RUN_ID}/artifacts`)).artifacts
          .filter((a) => !a.expired)
          .map((a) => a.name)
      : [];
  const build =
    !source.version &&
    !artifacts.includes('publication') &&
    !platforms.every((arch) => artifacts.includes(arch));
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `build=${build}\nversion=${source.version}\nupstream=${base.version}\nrevision=${base.sha}\n`,
  );
}
