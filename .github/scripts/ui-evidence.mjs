import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const context = 'UI evidence';
const docs = 'https://nod.n8n.io/docs/contribute/pull-requests/#show-ui-changes';

export const isUiPath = (path) => /^(src\/web|desktop\/ui)\//.test(path);

const media =
  /https:\/\/(?:github\.com\/user-attachments\/assets\/[\w-]+|github\.com\/[\w.-]+\/[\w.-]+\/assets\/\d+\/[\w-]+|user-images\.githubusercontent\.com\/[^\s"'<>()]+|[^\s"'<>()]+\.(?:png|jpe?g|gif|webp|mp4|mov|webm)(?![\w.-]))/i;
const noVisualChange = /^[\s>*_-]*no visual change[*_]*\s*:[*_\s]*(\S.*)$/im;

export function decide(paths, body) {
  const ui = paths.filter(isUiPath);
  if (!ui.length) return { state: 'success', description: 'No UI files changed.', ui };
  const text = String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  if (media.test(text))
    return { state: 'success', description: 'The description has a screenshot or video.', ui };
  const reason = noVisualChange.exec(text)?.[1].trim();
  if (reason)
    return { state: 'success', description: `No visual change: ${reason}`.slice(0, 140), ui };
  return {
    state: 'failure',
    description:
      'Add a screenshot or video to the description, or a line "No visual change: <reason>".',
    ui,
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
  const result = decide(paths, pull.body);
  const lines = [result.description];
  if (result.state === 'failure')
    lines.push(
      `${result.ui.length} UI ${result.ui.length === 1 ? 'file' : 'files'} changed:`,
      ...result.ui.slice(0, 20).map((path) => `  ${path}`),
      'Fix: drag a PNG, JPEG, GIF, WebP, MP4, MOV or WebM file into the description, or add a line',
      '  No visual change: <why there is nothing to show>',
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
