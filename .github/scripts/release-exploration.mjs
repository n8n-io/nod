import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const context = 'Release exploration';
const manifest = 'desktop/release.json';
const skill = '.claude/skills/explore-release/SKILL.md';
const docs = 'https://nod.n8n.io/docs/contribute/desktop-releases/#explore-the-release';

export const template = [
  '## Exploration',
  '',
  `<!-- Fill this in with ${skill}. The Release exploration check reads this section and skips comments like this one. After "Findings:" write "No bugs found", or leave it empty and add one line per finding: "Finding: <Linear issue id or URL> <flow>: <what you saw>", with its steps and screenshot under it. -->`,
  '',
  '- Explored commit:',
  '- Version:',
  '- Flows walked:',
  '- Flows not walked, and why:',
  '- Findings:',
  '',
].join('\n');

const heading = /^ {0,3}(#{1,6})[ \t]+exploration[ \t#]*$/i;
const finding =
  /^[ \t>*_#-]*(?:\d+[.)][ \t]+)?[*_]*finding(?:[ \t]+\d+)?[*_]*[ \t]*:[ \t*_]*(.*)$/gim;
const filed = /^[[(<`*_]*(?:https:\/\/linear\.app\/[\w-]+\/issue\/)?[A-Z][A-Z0-9]{1,9}-\d+\b/;
const noBugs = /^[ \t>*_-]*(?:findings[*_]*[ \t]*:[ \t*_]*)?no bugs found[ \t.*_]*$/im;

function section(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return null;
  const next = new RegExp(`^ {0,3}#{1,${heading.exec(lines[start])[1].length}}[ \\t]`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => next.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

const field = (text, label) =>
  new RegExp(`^[ \\t>*_-]*${label}[*_]*[ \\t]*:[ \\t*_\`]*(\\S.*)$`, 'im').exec(text)?.[1] ?? '';

export function decide({ paths, body, version }) {
  if (!paths.includes(manifest))
    return { state: 'success', description: `${manifest} did not change.`, add: [] };
  const record = section(String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, ''));
  const text = record ?? '';
  const lacks = [];
  const add = record === null ? ['## Exploration'] : [];
  const commit = /^[0-9a-f]{40}\b/i.exec(field(text, 'explored commit'))?.[0];
  if (!commit) {
    lacks.push('the explored commit');
    add.push('- Explored commit: <the full 40-character commit you explored>');
  }
  const wanted = typeof version === 'string' ? version : '';
  if (
    !wanted ||
    /^v?(\d+\.\d+\.\d+(?:[-+][\w-]+(?:\.[\w-]+)*)?)/i.exec(field(text, 'version'))?.[1] !== wanted
  ) {
    lacks.push(wanted ? `version ${wanted}` : `the version in ${manifest}`);
    add.push(`- Version: ${wanted || `<"version" in ${manifest} on this pull request>`}`);
  }
  const findings = [...text.matchAll(finding)].map((match) => match[1]);
  const unfiled = findings.filter((line) => !filed.test(line)).length;
  if (unfiled) {
    lacks.push(`a Linear issue for ${unfiled} of ${findings.length} findings`);
    add.push(
      'At the start of every finding, its issue in Nod Intake: "Finding: <Linear issue id or URL> <flow>: <what you saw>"',
    );
  } else if (!findings.length && !noBugs.test(text)) {
    lacks.push('"No bugs found" or the findings');
    add.push(
      '- Findings: No bugs found',
      '  or one line per finding: "Finding: <Linear issue id or URL> <flow>: <what you saw>"',
    );
  }
  if (!lacks.length)
    return {
      state: 'success',
      description: `Explored ${wanted} at ${commit.slice(0, 12)}: ${findings.length ? `${findings.length} filed` : 'no bugs found'}.`,
      add,
    };
  return {
    state: 'failure',
    description: (record === null
      ? 'Add an "Exploration" section to the description with the explore-release skill.'
      : `The Exploration section lacks ${lacks.join(', ')}. See the explore-release skill.`
    ).slice(0, 140),
    add,
  };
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
  if (process.argv[2] === '--template') {
    process.stdout.write(template);
    return;
  }
  const repository = process.env.GITHUB_REPOSITORY;
  const number = Number(process.env.PR_NUMBER);
  if (!repository || !Number.isSafeInteger(number) || number < 1)
    throw new Error('A repository and a pull request number are required.');
  const pull = await github(`/repos/${repository}/pulls/${number}`);
  if (!pull) throw new Error(`Pull request ${number} was not found.`);
  const paths = [];
  for (let page = 1; ; page += 1) {
    const batch = await github(
      `/repos/${repository}/pulls/${number}/files?per_page=100&page=${page}`,
    );
    for (const file of batch ?? []) {
      paths.push(file.filename);
      if (file.previous_filename) paths.push(file.previous_filename);
    }
    if (!batch || batch.length < 100) break;
  }
  let version;
  if (paths.includes(manifest)) {
    const file = await github(`/repos/${repository}/contents/${manifest}?ref=${pull.head.sha}`);
    try {
      if (file) version = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')).version;
    } catch (error) {
      throw new Error(`${manifest} at ${pull.head.sha} could not be read: ${error.message}`, {
        cause: error,
      });
    }
  }
  const result = decide({ paths, body: pull.body, version });
  const lines = [result.description];
  if (result.state === 'failure')
    lines.push(
      `This pull request changes ${manifest}, so merging it publishes a release as the latest.`,
      'Fix: add these lines to the pull request description:',
      ...result.add.map((line) => `  ${line}`),
      `The explore-release skill explores the version and writes the section: ${skill}`,
      'Text inside an HTML comment is not read. Editing the description runs this check again.',
      docs,
    );
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
  await github(`/repos/${repository}/statuses/${pull.head.sha}`, {
    method: 'POST',
    body: JSON.stringify({
      state: result.state,
      context,
      description: result.description,
      target_url:
        result.state === 'failure'
          ? `${process.env.GITHUB_SERVER_URL}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`
          : docs,
    }),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
