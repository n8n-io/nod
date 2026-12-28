import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repository = resolve(import.meta.dirname, '..');
const days = 7;
const week = days * 24 * 60 * 60;
const sample = 10;
const factor = 1.5;

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function readHistory(root) {
  return git(root, [
    'log',
    '--first-parent',
    '--diff-merges=first-parent',
    '--reverse',
    '--name-only',
    '-z',
    '--format=%x01%H%x00%ct%x00%s%x00%b%x00',
  ])
    .split('\u0001')
    .slice(1)
    .map((entry) => {
      const [hash, time, title, body, ...files] = entry.split('\0');
      const pull = /\(#(\d+)\)\s*$/.exec(title) ?? /^Merge pull request #(\d+)/.exec(title);
      return {
        hash,
        time: Number(time),
        title,
        pull: pull ? Number(pull[1]) : null,
        kind: /^fix\b/i.test(title) ? 'fix' : /^revert\b/i.test(title) ? 'revert' : null,
        names: [...`${title}\n${body}`.matchAll(/#(\d+)\b/g)].map((match) => Number(match[1])),
        files: files.map((file) => file.replace(/^\n/, '')).filter(Boolean),
      };
    });
}

function readReleases(root, history) {
  const position = new Map(history.map((commit, index) => [commit.hash, index]));
  return git(root, [
    'for-each-ref',
    '--merged',
    'HEAD',
    '--format=%(refname:short) %(objectname) %(*objectname)',
    'refs/tags/nod-v*',
  ])
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([tag]) => /^nod-v\d+\.\d+\.\d+$/.test(tag))
    .map(([tag, object, commit]) => ({ tag, index: position.get(commit || object) }))
    .filter((release) => release.index !== undefined)
    .sort((left, right) => left.index - right.index)
    .map(({ tag, index }) => ({
      version: tag.slice(5),
      time: history[index].time,
      index,
      changes: 0,
      followUps: [],
    }));
}

function median(values) {
  const sorted = values.toSorted((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const label = (change) => (change.pull ? `#${change.pull}` : change.hash.slice(0, 8));
const date = (time) => new Date(time * 1000).toISOString();

export function releaseFixes(root = repository) {
  const history = readHistory(root);
  const releases = readReleases(root, history);
  const until = history.at(-1).time;
  const shipped = new Map();
  const pulls = new Map();
  let pending = [];
  let next = 0;
  history.forEach((commit, index) => {
    if (commit.kind) {
      const found = new Map();
      const link = (change, how) => {
        if (!change || commit.time > change.release.time + week) return;
        const entry = found.get(change.release) ?? { names: new Set(), sameFiles: new Set() };
        entry[how].add(label(change));
        found.set(change.release, entry);
      };
      for (const number of commit.names)
        if (number !== commit.pull) link(pulls.get(number), 'names');
      for (const file of commit.files) link(shipped.get(file), 'sameFiles');
      for (const [release, entry] of found)
        release.followUps.push({
          commit: commit.hash,
          title: commit.title,
          kind: commit.kind,
          date: date(commit.time),
          names: [...entry.names],
          sameFiles: [...entry.sameFiles],
        });
    }
    if (!/^chore\(release\)/.test(commit.title)) pending.push(commit);
    while (releases[next]?.index === index) {
      const release = releases[next++];
      release.changes = pending.length;
      for (const change of pending) {
        change.release = release;
        if (change.pull) pulls.set(change.pull, change);
        for (const file of change.files) shipped.set(file, change);
      }
      pending = [];
    }
  });
  const closed = [];
  return {
    days,
    until: date(until),
    releases: releases.map(({ version, time, changes, followUps }) => {
      const reverts = followUps.filter((entry) => entry.kind === 'revert').length;
      const fixes = followUps.length - reverts;
      const open = time + week > until;
      const usual = closed.length >= sample ? median(closed.slice(-sample)) : null;
      if (!open) closed.push(followUps.length);
      return {
        version,
        date: date(time),
        changes,
        fixes,
        reverts,
        usual,
        open,
        flagged: usual !== null && followUps.length > factor * usual,
        followUps,
      };
    }),
  };
}

const note = (release) =>
  [release.flagged ? 'more than usual' : '', release.open ? 'week not over' : '']
    .filter(Boolean)
    .join(', ');

function table(releases) {
  const rows = [
    ['Release', 'Date', 'Changes', 'Fixes', 'Reverts', 'Usual', ''],
    ...releases.map((release) => [
      release.version,
      release.date.slice(0, 10),
      release.changes,
      release.fixes,
      release.reverts,
      release.usual ?? '-',
      note(release),
    ]),
  ].map((row) => row.map(String));
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows
    .map((row) =>
      row
        .map((cell, column) =>
          column > 1 && column < 6 ? cell.padStart(widths[column]) : cell.padEnd(widths[column]),
        )
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

function detail(release) {
  const state = note(release);
  return [
    `${release.version}, ${release.date.slice(0, 10)}: ${release.changes} changes, then ${release.fixes} fixes and ${release.reverts} reverts${state ? ` (${state})` : ''}`,
    ...release.followUps.map(
      (entry) =>
        `  ${entry.title} <- ${[
          entry.names.length ? `names ${entry.names.join(', ')}` : '',
          entry.sameFiles.length ? `same files as ${entry.sameFiles.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ')}`,
    ),
  ].join('\n');
}

function run(args) {
  const option = (name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  const unknown = args.find((arg) => !/^--(json|last=\d+|release=\d+\.\d+\.\d+)$/.test(arg));
  if (unknown) {
    console.error(
      `Unknown option ${unknown}. Use --json, --last=<count> or --release=<version>, such as --release=0.11.4.`,
    );
    return 1;
  }
  const report = releaseFixes();
  const version = option('--release');
  const last = option('--last');
  if (version) report.releases = report.releases.filter((release) => release.version === version);
  else if (last) report.releases = report.releases.slice(-Number(last));
  if (version && !report.releases.length) {
    console.error(`No nod-v${version} tag is on the first-parent history of this checkout.`);
    return 1;
  }
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else if (version) console.log(detail(report.releases[0]));
  else {
    console.log(
      `Fixes and reverts merged within ${report.days} days after each desktop release that change a file it shipped or name one of its pull requests.\n`,
    );
    console.log(table(report.releases));
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = run(process.argv.slice(2));
