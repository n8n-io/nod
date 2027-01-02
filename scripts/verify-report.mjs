import { readFile } from 'node:fs/promises';

const escape = (value) =>
  String(value).replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
const embed = async (type, file) =>
  `data:${type};base64,${(await readFile(file)).toString('base64')}`;
const clock = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const badge = (status) => `<b class="${status.replace(' ', '-')}">${status}</b>`;

async function stepRow({ name, status, error, at, screenshot }, video) {
  const time = video && status !== 'not run' ? `<button data-at="${at}">${clock(at)}</button>` : '';
  const image = screenshot
    ? `<img alt="${escape(name)}" src="${await embed('image/png', screenshot)}">`
    : '';
  return `<li><p>${badge(status)} ${escape(name)} ${time}</p>${error ? `<pre>${escape(error)}</pre>` : ''}${image}</li>`;
}

async function flowSection({ id, title, expected, steps, problems, video, passed }) {
  const rows = await Promise.all(steps.map((step) => stepRow(step, video)));
  const film = video
    ? `<video controls muted src="${await embed('video/webm', video)}"></video>`
    : '<p>No video.</p>';
  return `<section>
<h2>${badge(passed ? 'passed' : 'failed')} ${escape(title)} <small>${escape(id)}</small></h2>
<p>Expected: ${escape(expected)}</p>
${problems.map((problem) => `<pre>${escape(problem)}</pre>`).join('\n')}
${film}
<ol>${rows.join('\n')}</ol>
</section>`;
}

export async function reportPage(flows, { commit, changed, branch, at }) {
  const failed = flows.filter(({ passed }) => !passed).length;
  const sections = await Promise.all(flows.map(flowSection));
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Nod flows at ${escape(commit)}</title>
<style>
:root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif }
body { max-width: 1100px; margin: 0 auto; padding: 32px 24px }
h1, h2 { line-height: 1.25 }
section { margin-top: 32px; border-top: 1px solid #8885; padding-top: 8px }
small { color: GrayText; font-weight: 400 }
video { width: 100%; border: 1px solid #8885; border-radius: 8px }
ol { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 24px; padding: 0; list-style: none }
li { min-width: 0 }
img { width: 100%; border: 1px solid #8885; border-radius: 8px; cursor: zoom-in }
img.large { position: fixed; inset: 0; width: 100%; height: 100%; object-fit: contain; background: Canvas; cursor: zoom-out }
pre { white-space: pre-wrap; overflow-wrap: anywhere; padding: 12px; border-radius: 8px; background: #d3222218 }
b { padding: 2px 8px; border-radius: 99px; font-size: 12px; color: #fff; background: #666 }
b.passed { background: #1a7f37 }
b.failed { background: #c62828 }
</style>
<h1>${failed ? `${failed} of ${flows.length} flows failed` : `${flows.length === 1 ? 'The flow' : `All ${flows.length} flows`} passed`}</h1>
<p>Commit <code>${escape(commit)}</code>${changed ? ' with uncommitted changes' : ''} on <code>${escape(branch)}</code>, ${escape(at.toISOString())}, ${escape(process.platform)}. Scripted model and synthetic data.</p>
${sections.join('\n')}
<script>
addEventListener('click', ({ target }) => {
  if (target.matches('img')) target.classList.toggle('large');
  if (!target.dataset.at) return;
  const video = target.closest('section').querySelector('video');
  video.currentTime = Number(target.dataset.at);
  video.scrollIntoView({ block: 'nearest' });
  void video.play();
});
</script>
</html>
`;
}
