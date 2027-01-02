import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

function silence() {
  const samples = Buffer.alloc(16_000, 128);
  const header = Buffer.from(
    'RIFF____WAVEfmt \x10\0\0\0\x01\0\x01\0________\x01\0\x08\0data____',
    'latin1',
  );
  header.writeUInt32LE(36 + samples.length, 4);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

const node = (name, x) => ({
  id: name,
  name,
  type: 'n8n-nodes-base.noOp',
  typeVersion: 1,
  position: [x, 0],
  parameters: {},
});
const files = {
  'voice.wav': silence(),
  'wave.tgs': gzipSync(
    JSON.stringify({ v: '5.5.7', fr: 30, ip: 0, op: 30, w: 100, h: 100, assets: [], layers: [] }),
  ),
  'flow.n8n.json': JSON.stringify({
    name: 'Water',
    nodes: [node('Start', 0), node('Water', 240)],
    connections: { Start: { main: [[{ node: 'Water', type: 'main', index: 0 }]] } },
  }),
};
const picture = resolve(import.meta.dirname, '../../public/favicon.png');
const notice = '.file-action-notice';
const settled =
  "document.querySelector('.artifact-drawer')?.getAnimations({ subtree: true }).every(({ playState }) => playState === 'finished')";
const startNode =
  "document.querySelector('.artifact-drawer [data-node]').getBoundingClientRect().left";

let folder;

export default {
  title: 'Preview, save and copy attached files',
  expected: 'Each file opens beside the chat, and a message says what happened to it.',
  steps: {
    'Attach files': async ({ nod, see }) => {
      folder = await mkdtemp(join(tmpdir(), 'nod-flow-files-'));
      const paths = Object.keys(files).map((name) => join(folder, name));
      await Promise.all(paths.map((path, index) => writeFile(path, Object.values(files)[index])));
      await nod('upload', 'input[type=file]', picture, ...paths);
      await see('flow.n8n.json');
    },
    'Copy the picture': async ({ nod, click, see }) => {
      await nod('eval', 'navigator.clipboard.write = async () => {}');
      await nod('click', '[aria-label="Open favicon.png"]');
      await nod('wait', '--fn', settled);
      await click('Copy image favicon.png');
      await see('Image copied');
      await nod('wait', notice, '--state', 'hidden');
    },
    'Keep a failed copy on screen': async ({ nod, click, see }) => {
      const blocked = 'The clipboard is blocked.';
      await nod(
        'eval',
        `navigator.clipboard.write = () => Promise.reject(new Error('${blocked}'))`,
      );
      await click('Copy image favicon.png');
      await see(blocked);
      await nod('wait', '6000');
      await nod('wait', '--text', blocked, '--timeout', '1000');
      await nod('press', 'Escape');
      await nod('wait', notice, '--state', 'hidden');
    },
    'Load the sound and save it': async ({ nod, click, see }) => {
      await click('Copy image favicon.png');
      await see('The clipboard is blocked.');
      await nod('press', 'ArrowRight');
      await nod('wait', notice, '--state', 'hidden');
      await nod('wait', '--fn', "!!document.querySelector('.artifact-drawer audio[src]')");
      await click('Save voice.wav');
      await see('Saved to Downloads');
      await nod('press', 'Escape');
      await nod('wait', notice, '--state', 'hidden');
      await nod('wait', '.artifact-drawer');
    },
    'Load the sticker': async ({ nod, click }) => {
      await click('Next file');
      await nod('wait', '--fn', "!!document.querySelector('.artifact-drawer iframe')");
    },
    'Give the workflow more room': async ({ nod, click }) => {
      await click('Next file');
      await nod('wait', '.artifact-drawer [data-node]');
      await nod('wait', '500');
      const beside = Number(await nod('eval', startNode));
      await click('Full width');
      await nod('wait', '--fn', `Math.abs(${startNode} - ${beside}) > 50`);
      await rm(folder, { recursive: true });
    },
  },
};
