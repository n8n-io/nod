import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  compare,
  measure,
  parseRenames,
  reviewRules,
  rules,
} from '../../scripts/check-guardrails.mjs';

export const guarded = [
  'scripts/check-guardrails.mjs',
  '.github/scripts/guardrail-gate.mjs',
  '.github/workflows/guardrails.yml',
];

export const fingerprint = (entries) =>
  createHash('sha256')
    .update(
      entries
        .map((entry) => `${entry.key}=${entry.now}`)
        .sort()
        .join('\n'),
    )
    .digest('hex')
    .slice(0, 8);

export function readBypasses(comments, canWrite) {
  const found = [];
  for (const comment of comments) {
    if (comment.user?.type !== 'User' || !canWrite(comment.user.login)) continue;
    for (const line of String(comment.body ?? '').split(/\r?\n/)) {
      const match = /^\/bypass\s+([a-z][a-z0-9-]*)\s+([0-9a-f]{8})\s*:\s*(\S.*)$/.exec(line.trim());
      if (match)
        found.push({ rule: match[1], print: match[2], reason: match[3], by: comment.user.login });
    }
  }
  return found;
}

export function decide(rises, checkerChanges, bypasses) {
  const groups = new Map();
  for (const rise of rises) groups.set(rise.rule, [...(groups.get(rise.rule) ?? []), rise]);
  if (checkerChanges.length)
    groups.set(
      'checker',
      checkerChanges.map((change) => ({ rule: 'checker', key: change.path, now: change.blob })),
    );
  return [...groups].map(([rule, entries]) => {
    const print = fingerprint(entries);
    return {
      rule,
      print,
      entries,
      bypass: bypasses.find((bypass) => bypass.rule === rule && bypass.print === print) ?? null,
    };
  });
}

export const countRises = (base, head, baseline, renames, changed) =>
  compare(
    { ...baseline, ...measure(base, reviewRules) },
    measure(head, [...rules, ...reviewRules]),
    renames,
    changed,
  ).rises;

export function report(groups, ruleList = [...rules, ...reviewRules]) {
  const lines = [];
  for (const group of groups) {
    lines.push(
      group.bypass
        ? `${group.rule}: accepted by ${group.bypass.by} (${group.bypass.reason})`
        : `${group.rule}: ${group.entries.length} to fix or accept`,
    );
    for (const entry of group.entries)
      lines.push(
        group.rule === 'checker'
          ? `  ${entry.key} changed`
          : `  ${entry.key}: ${entry.now}, the base branch allows ${entry.was}`,
      );
    if (group.bypass) continue;
    const fix =
      group.rule === 'checker'
        ? 'Leave the checker as it is, or have a person with write access accept the change.'
        : ruleList.find((rule) => rule.id === group.rule)?.fix;
    if (fix) lines.push(`  Fix: ${fix}`);
    lines.push(
      `  To accept: a person with write access comments "/bypass ${group.rule} ${group.print}: <reason>".`,
    );
  }
  return lines;
}

async function github(path, init) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error(`GitHub ${init?.method ?? 'GET'} ${path} failed with HTTP ${response.status}.`);
  return response.json();
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY;
  const number = Number(process.env.PR_NUMBER);
  if (!repository || !Number.isSafeInteger(number) || number < 1)
    throw new Error('A repository and a pull request number are required.');
  const head = resolve(process.env.GUARDRAILS_HEAD ?? 'pr');
  const git = (...args) => execFileSync('git', ['-C', head, ...args], { encoding: 'utf8' });
  const pull = await github(`/repos/${repository}/pulls/${number}`);
  if (!pull) throw new Error(`Pull request ${number} was not found.`);
  if (git('rev-parse', 'HEAD^2').trim() !== pull.head.sha)
    throw new Error('The merge commit is older than the pull request head. Run this check again.');
  const { renames, changed } = parseRenames(
    git('diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', 'HEAD^1', 'HEAD'),
  );
  const baseline = JSON.parse(readFileSync('scripts/guardrails-baseline.json', 'utf8'));
  const rises = countRises(resolve('.'), head, baseline, renames, changed);
  const checkerChanges = guarded
    .filter((path) => changed.includes(path))
    .map((path) => {
      let blob = 'deleted';
      try {
        blob = git('rev-parse', `HEAD:${path}`).trim();
      } catch {
        blob = 'deleted';
      }
      return { path, blob };
    });
  const comments = [];
  for (let page = 1; ; page += 1) {
    const batch = await github(
      `/repos/${repository}/issues/${number}/comments?per_page=100&page=${page}`,
    );
    comments.push(...(batch ?? []));
    if (!batch || batch.length < 100) break;
  }
  const writers = new Map();
  for (const login of new Set(comments.map((comment) => comment.user?.login).filter(Boolean))) {
    const access = await github(
      `/repos/${repository}/collaborators/${encodeURIComponent(login)}/permission`,
    );
    writers.set(login, ['admin', 'maintain', 'write'].includes(access?.permission));
  }
  const groups = decide(
    rises,
    checkerChanges,
    readBypasses(comments, (login) => writers.get(login) === true),
  );
  const open = groups.filter((group) => !group.bypass);
  const lines = groups.length ? report(groups) : ['No count is above the base branch.'];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
  const description = open.length
    ? open.map((group) => `${group.rule} ${group.print}`).join(', ')
    : groups.length
      ? 'Every rise was accepted with a reason.'
      : 'No count is above the base branch.';
  await github(`/repos/${repository}/statuses/${pull.head.sha}`, {
    method: 'POST',
    body: JSON.stringify({
      state: open.length ? 'failure' : 'success',
      context: 'Guardrail baseline',
      description: description.slice(0, 140),
      target_url: `${process.env.GITHUB_SERVER_URL}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    }),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
