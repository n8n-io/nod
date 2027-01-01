import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { ArtifactWorkspace } from '../src/web/components/artifact-workspace.tsx';
import { FileActions } from '../src/web/components/file-actions.tsx';
import { appendItems, historyUrl, libraryPage } from '../src/web/pages/library-items.ts';
import { iosNavigation, iosRequest, iosRequestRoute } from '../src/web/lib/ios.ts';
import type { Message, Artifact } from '../src/shared/contracts';

const origin = 'https://nod.example';
const botId = '11111111-1111-4111-8111-111111111111';
const first: Message = {
  id: 'a',
  role: 'user',
  turnId: null,
  createdAt: '2026-01-01T00:00:00Z',
  text: 'https://example.org/one',
  attachments: [],
};
const noReference = async () => {
  assert.fail('Unexpected artifact metadata request');
};
function file(number: number, name: string, mimeType = 'application/octet-stream'): Artifact {
  const id = `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
  return { id, name, mimeType, size: 50, url: `/api/artifacts/${id}` };
}

function show(section: string, selected: string | null, scope?: string) {
  const request = iosRequest({ action: 'show', section, botId: selected, scope });
  assert.ok(request?.action === 'show');
  return request;
}

test('artifact bridge separates all artifacts from main chat without changing the selected Nod', () => {
  const chat = { section: 'chat' as const, botId };
  const all = iosRequestRoute(show('artifacts', null, 'all'), chat);
  assert.equal(all.botId, botId);
  assert.equal(all.scope, 'all');
  assert.equal(iosNavigation(all, '/artifacts'), all);
  const main = iosRequestRoute(show('artifacts', null), all);
  assert.equal(main.botId, null);
  assert.equal(main.scope, 'chat');
  assert.equal(iosNavigation(main, '/artifacts'), main);
  const scoped = iosRequestRoute(show('artifacts', botId, 'chat'), main);
  assert.equal(scoped.botId, botId);
  assert.equal(scoped.scope, 'chat');
  assert.equal(iosRequestRoute(show('library', botId), all).scope, 'chat');
  assert.equal(iosRequestRoute(show('artifacts', botId, 'all'), main).botId, null);
  const settings = iosNavigation(all, '/settings');
  const restored = iosNavigation(settings, '/artifacts');
  assert.deepEqual(restored, { section: 'artifacts', botId, scope: 'all' });
  assert.deepEqual(iosNavigation(restored, '/'), { section: 'chat', botId: null, scope: 'chat' });
  assert.deepEqual(iosNavigation(main, `/bot/${botId}`), { section: 'chat', botId, scope: 'chat' });
});

test('iOS bridge rejects malformed actions, scopes and chat identifiers', () => {
  for (const request of [
    null,
    'artifacts',
    [],
    { action: 'show', section: 'artifacts' },
    { action: 'show', section: 'artifacts', botId: 'all' },
    { action: 'show', section: 'artifacts', botId: '../artifacts' },
    { action: 'show', section: 'artifacts', botId: null, scope: 'everything' },
    { action: 'show', section: 'constructor', botId: null },
    { action: 'show', section: {}, botId: null },
    { action: 'delete', botId: null },
    { action: 'send', botId: null, id: 'message', text: {} },
    { action: 'send', botId: null, id: '', text: 'Hello' },
  ])
    assert.equal(iosRequest(request), null);
  const compose = iosRequest({ action: 'compose', botId });
  assert.ok(compose?.action === 'compose');
  assert.deepEqual(iosRequestRoute(compose, { section: 'artifacts', botId: null, scope: 'all' }), {
    section: 'chat',
    botId,
    scope: 'chat',
    compose: true,
  });
});

test('scoped history keeps timestamp ties, pagination and newest metadata across pages', async () => {
  const document = file(1, 'notes.md', 'text/markdown');
  const newest = { ...document, name: 'latest.md' };
  const page = await libraryPage(
    {
      messages: [
        { ...first, attachments: [newest] },
        { ...first, id: 'b' },
      ],
      hasMore: true,
    },
    origin,
    noReference,
  );
  assert.equal(historyUrl(null), '/api/messages');
  assert.equal(
    historyUrl(botId, page.next),
    `/api/bots/${botId}/messages?before=2026-01-01T00%3A00%3A00Z&beforeId=a`,
  );
  assert.equal(
    historyUrl(null, page.next),
    '/api/messages?before=2026-01-01T00%3A00%3A00Z&beforeId=a',
  );
  const older = await libraryPage(
    {
      messages: [{ ...first, attachments: [document, file(2, 'other.pdf', 'application/pdf')] }],
      hasMore: false,
    },
    origin,
    noReference,
  );
  assert.equal(older.next, undefined);
  assert.deepEqual(
    appendItems(page.items, older.items).map((item) => item.title),
    ['latest.md', 'other.pdf'],
  );
  assert.equal(
    (await libraryPage({ messages: [], hasMore: true }, origin, noReference)).next,
    undefined,
  );
});

test('scoped artifacts use desktop classification and exclude non-artifact attachments', async () => {
  const slides = {
    ...file(2, 'deck.html', 'text/html'),
    version: { id: botId, title: 'Deck', version: 2, type: 'slides' as const },
  };
  const { items } = await libraryPage(
    {
      messages: [
        {
          ...first,
          attachments: [
            file(1, 'notes.md', 'text/markdown'),
            slides,
            file(3, 'table.csv', 'text/csv'),
            file(4, 'photo.png', 'image/png'),
            file(5, 'bundle.zip', 'application/zip'),
            file(6, 'contact.vcf', 'text/vcard'),
            file(7, 'location.json', 'application/json'),
            { ...file(8, 'sticker.webp', 'image/webp'), source: 'sticker-preview' },
            {
              ...file(9, 'foreign.pdf', 'application/pdf'),
              url: 'https://example.org/foreign.pdf',
            },
          ],
        },
      ],
      hasMore: false,
    },
    origin,
    noReference,
  );
  assert.deepEqual(
    items.map((item) => item.type),
    ['docs', 'slides', 'data', 'images', 'files'],
  );
  assert.equal(items[1].title, 'Deck');
});

test('only owned artifact references hydrate, deduplicate and retain metadata rather than chat text', async () => {
  const document = file(1, 'notes.md', 'text/markdown');
  const image = file(2, 'photo.png', 'image/png');
  const attachment = file(3, 'table.csv', 'text/csv');
  const hidden = file(4, 'hidden.pdf', 'application/pdf');
  const removed = file(5, 'removed.pdf', 'application/pdf');
  const requests: string[] = [];
  const { items } = await libraryPage(
    {
      messages: [
        {
          ...first,
          text: [
            'Private conversation text',
            `[notes](${document.url}) and ${document.url}`,
            `![photo](${origin}${image.url}?private=secret)`,
            `[table](${attachment.url}) [removed](${removed.url})`,
            `https://example.org${hidden.url} https://user:pass@nod.example${hidden.url}`,
            `[website](https://example.org/one) [bad](/api/artifacts/not-a-uuid)`,
            `[lookalike](${origin}.example.org${hidden.url})`,
            `\`${hidden.url}\``,
          ].join('\n\n'),
          attachments: [attachment],
        },
      ],
      hasMore: false,
    },
    origin,
    async (id) => {
      requests.push(id);
      return [document, image].find((item) => item.id === id) ?? null;
    },
  );
  assert.deepEqual(requests, [document.id, image.id, removed.id]);
  assert.deepEqual(
    items.map((item) => item.id),
    [attachment.id, document.id, image.id],
  );
  assert.doesNotMatch(JSON.stringify(items), /Private conversation|private=secret|example\.org/);
  await assert.rejects(
    libraryPage(
      { messages: [{ ...first, text: `[notes](${document.url})` }], hasMore: false },
      origin,
      async () => {
        throw new Error('Metadata request failed: 503');
      },
    ),
    /Metadata request failed: 503/,
  );
});

test('read-only workspaces omit reuse controls while ordinary historical previews remain reusable', (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const artifact = file(1, 'example.bin');
  for (const historical of [false, true]) {
    const item = { ...artifact, readOnly: historical };
    for (const readOnly of [undefined, false, true]) {
      const html = renderToStaticMarkup(
        createElement(ArtifactWorkspace, {
          files: [item],
          className: 'artifacts-workspace',
          readOnly,
          children: createElement(FileActions, { item, location: 'drawer' }),
        }),
      );
      const controls: DefaultTreeAdapterMap['element'][] = [];
      function collect(node: DefaultTreeAdapterMap['node']) {
        if ('tagName' in node && ['button', 'a'].includes(node.tagName)) controls.push(node);
        if ('childNodes' in node) node.childNodes.forEach(collect);
      }
      collect(parseFragment(html));
      assert.equal(controls.filter((node) => node.tagName === 'button').length, readOnly ? 0 : 1);
      const downloads = controls.filter((node) =>
        node.attrs.some((attribute) => attribute.name === 'download'),
      );
      assert.equal(downloads.length, 1);
      assert.equal(
        downloads[0].attrs.find((attribute) => attribute.name === 'href')?.value,
        artifact.url,
      );
    }
  }
});
