import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createPhoneServer } from '../main/phone-server.mjs';
import { showPhoneView } from '../main/phone-window.mjs';

const host = '127.0.0.1';
const newToken = () => randomBytes(32).toString('base64url');

async function setup(t, handler, { advertise, computerName = 'Studio Mac' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'nod-phone-'));
  const authToken = newToken();
  const engine = createServer(handler ?? ((_, res) => res.writeHead(500).end()));
  engine.listen(0, host);
  await once(engine, 'listening');
  const engineOrigin = `http://${host}:${engine.address().port}`;
  let phone;
  let port;
  t.after(async () => {
    await phone?.close();
    engine.close();
    engine.closeAllConnections();
    await rm(directory, { recursive: true, force: true });
  });
  const onChange = t.mock.fn();
  async function restart() {
    await phone?.close();
    phone = await createPhoneServer({
      computerName,
      advertise,
      directory,
      authToken,
      engineOrigin,
      host,
      port: 0,
      onChange,
    });
    port = phone.snapshot().port;
    return phone;
  }
  function send(path, { token, body, method, headers, raw = false } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host,
          port,
          path,
          method: method ?? (body ? 'POST' : 'GET'),
          rejectUnauthorized: false,
          agent: false,
          headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...headers,
          },
        },
        (res) => {
          const leaf = res.socket.getPeerCertificate().raw;
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('error', reject);
          res.on('end', () => {
            try {
              resolve({
                status: res.statusCode,
                headers: res.headers,
                data: raw
                  ? Buffer.concat(chunks).toString()
                  : JSON.parse(Buffer.concat(chunks).toString()),
                leaf,
              });
            } catch (error) {
              reject(error);
            }
          });
        },
      );
      req.on('error', reject);
      req.end(raw ? body : JSON.stringify(body));
    });
  }
  const pair = (code, token) => send('/pair/request', { body: { code, token } });
  const status = (token) => send('/pair/status', { token });
  return { phone: await restart(), restart, send, pair, status, directory, onChange, authToken };
}

async function phoneRenderer(t, api) {
  const [html, source] = await Promise.all([
    readFile(new URL('../main/phone.html', import.meta.url), 'utf8'),
    readFile(new URL('../main/phone.js', import.meta.url), 'utf8'),
  ]);
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://pairing.invalid' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const timers = new Map();
  let sequence = 0;
  window.setTimeout = (fn) => {
    timers.set(++sequence, fn);
    return sequence;
  };
  window.clearTimeout = (id) => timers.delete(id);
  window.matchMedia = () => ({ matches: true });
  window.requestAnimationFrame = () => 0;
  window.cancelAnimationFrame = () => {};
  const context = new Proxy({}, { get: () => () => {} });
  window.HTMLCanvasElement.prototype.getContext = (type) => (type === '2d' ? context : null);
  window.nodPhone = api;
  const writeText = t.mock.fn(async () => {});
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText } });
  window.eval(source);
  await new Promise(setImmediate);
  return { window, timers, writeText, get: (id) => window.document.getElementById(id) };
}

test('opening pairing starts once, copies only the current code, and cancel clears the session', async (t) => {
  const { phone } = await setup(t);
  const snapshot = () => ({ ...phone.snapshot(), addresses: [] });
  const start = t.mock.fn(() => {
    phone.startPairing(true);
    return snapshot();
  });
  const close = t.mock.fn(() => phone.cancelPairing());
  const { get, timers, writeText } = await phoneRenderer(t, { snapshot, start, close });
  assert.equal(start.mock.callCount(), 1);
  const code = phone.snapshot().code;
  assert.ok(code);
  assert.equal(get('scan').hidden, false);
  get('copy').click();
  await new Promise(setImmediate);
  assert.equal(writeText.mock.calls[0].arguments[0], code);
  get('cancel').click();
  assert.equal(close.mock.callCount(), 1);
  assert.equal(phone.snapshot().code, null);
  assert.equal(get('digits').textContent, '');
  assert.equal(get('copy').disabled, true);
  assert.equal(timers.size, 0);
});

test('existing sessions are not replaced and expired codes cannot be copied', async (t) => {
  const { phone } = await setup(t);
  const session = phone.startPairing(true);
  const snapshot = () => ({ ...phone.snapshot(), addresses: [] });
  const start = t.mock.fn(() => phone.startPairing(true));
  const { window, get, timers, writeText } = await phoneRenderer(t, { snapshot, start });
  assert.equal(start.mock.callCount(), 0);
  assert.equal(phone.snapshot().code, session.code);
  window.Date.now = () => session.expiresAt + 1;
  get('copy').click();
  assert.equal(writeText.mock.callCount(), 0);
  [...timers.values()][0]();
  await new Promise(setImmediate);
  assert.equal(get('digits').textContent, '');
  assert.equal(get('copy').disabled, true);
  assert.equal(start.mock.callCount(), 0);
});

test('help preserves pairing, returns focus, and never blocks an incoming approval', async (t) => {
  const { phone, pair } = await setup(t);
  const snapshot = () => ({ ...phone.snapshot(), addresses: [] });
  const start = t.mock.fn(() => {
    phone.startPairing(true);
    return snapshot();
  });
  const close = t.mock.fn(() => phone.cancelPairing());
  const { window, get, timers } = await phoneRenderer(t, { snapshot, start, close });
  const code = phone.snapshot().code;
  get('help-open').click();
  assert.equal(get('pairing-main').hasAttribute('inert'), true);
  assert.equal(get('pairing-help').hasAttribute('inert'), false);
  assert.equal(window.document.activeElement, get('help-title'));
  [...timers.values()].at(-1)();
  await new Promise(setImmediate);
  assert.equal(get('pairing-help').hasAttribute('inert'), false);
  assert.equal(phone.snapshot().code, code);
  assert.equal(start.mock.callCount(), 1);
  const refreshed = phone.startPairing(true).code;
  [...timers.values()].at(-1)();
  await new Promise(setImmediate);
  assert.equal(get('pairing-help').hasAttribute('inert'), false);
  assert.equal(get('digits').textContent.replaceAll(' ', ''), refreshed);
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(window.document.activeElement, get('help-open'));
  assert.equal(close.mock.callCount(), 0);
  get('help-open').click();
  get('help-back').click();
  assert.equal(window.document.activeElement, get('help-open'));
  get('help-open').click();
  await pair(refreshed, newToken());
  [...timers.values()].at(-1)();
  await new Promise(setImmediate);
  assert.equal(get('compare').hidden, false);
  assert.equal(get('matches').checked, false);
  assert.equal(get('approve').disabled, true);
  assert.equal(start.mock.callCount(), 1);
});

test('a revocation view never opens a pairing session', async (t) => {
  const start = t.mock.fn();
  const { get } = await phoneRenderer(t, {
    snapshot: () => ({ device: { id: 'fixture-device', pairedAt: new Date(0).toISOString() } }),
    start,
  });
  assert.equal(get('confirm').hidden, false);
  assert.equal(start.mock.callCount(), 0);
});

test('only the isolated phone frame can approve; closing or losing the view ends pairing', async (t) => {
  const { phone, pair, status } = await setup(t);
  const window = Object.assign(new EventEmitter(), {
    getContentSize: () => [800, 620],
    isDestroyed: () => false,
    isFocused: () => true,
    contentView: { addChildView: t.mock.fn(), removeChildView: t.mock.fn() },
    webContents: Object.assign(new EventEmitter(), {
      isCrashed: () => false,
      isDestroyed: () => false,
      focus: t.mock.fn(),
    }),
  });
  function open(revokeId) {
    const ipc = new Map();
    const sender = Object.assign(new EventEmitter(), {
      ipc: { handle: ipc.set.bind(ipc), removeHandler: ipc.delete.bind(ipc) },
      setWindowOpenHandler() {},
      focus() {},
      close: t.mock.fn(),
      isDestroyed: () => false,
      async loadURL(url) {
        this.mainFrame = { url };
      },
    });
    class WebContentsView {
      webContents = sender;
      setBackgroundColor() {}
      setBounds(bounds) {
        this.bounds = bounds;
      }
    }
    showPhoneView({ window, server: phone, revokeId, WebContentsView, onClose() {} });
    const invoke = ipc.get('nod:phone');
    const event = { sender, senderFrame: sender.mainFrame };
    return { sender, invoke, event };
  }
  const { sender, invoke, event } = open();
  const [view] = window.contentView.addChildView.mock.calls[0].arguments;
  assert.deepEqual(view.bounds, { x: 0, y: 0, width: 800, height: 620 });
  window.getContentSize = () => [960, 750];
  window.emit('resize');
  assert.deepEqual(view.bounds, { x: 0, y: 0, width: 960, height: 750 });
  const token = newToken();
  assert.equal(invoke(event, 'snapshot').code, null);
  const { code } = invoke(event, 'start');
  assert.match(code, /^[1-9][0-9]{5}$/);
  await pair(code, token);
  const { id } = phone.snapshot().pending;
  for (const other of [
    { ...event, sender: window.webContents },
    { ...event, senderFrame: { ...event.senderFrame } },
  ]) {
    assert.ok(invoke(other, 'snapshot').error);
    assert.ok(invoke(other, 'approve', id, true).error);
  }
  assert.ok(invoke(event, 'approve', id, false).error);
  assert.equal((await status(token)).status, 202);
  assert.equal(invoke(event, 'approve', id, true).paired, true);
  assert.ok(invoke(event, 'revoke', id).error);
  assert.equal((await status(token)).status, 200);
  invoke(event, 'close');
  assert.equal(sender.close.mock.callCount(), 1);
  assert.equal(window.webContents.focus.mock.callCount(), 1);
  assert.ok(invoke(event, 'start').error);
  const confirmation = open(id);
  const act = (action, ...args) => confirmation.invoke(confirmation.event, action, ...args);
  assert.deepEqual(act('snapshot'), { device: phone.snapshot().devices[0] });
  assert.ok(act('start').error);
  assert.ok(act('revoke', randomUUID()).error);
  assert.equal((await status(token)).status, 200);
  act('close');
  assert.equal((await status(token)).status, 200);
  const removal = open(id);
  assert.deepEqual(removal.invoke(removal.event, 'revoke', id), { device: null });
  assert.equal((await status(token)).status, 401);
  removal.invoke(removal.event, 'close');
  for (const reason of ['hide', 'did-start-navigation', 'render-process-gone']) {
    const next = open();
    assert.equal(phone.snapshot().code, null);
    next.invoke(next.event, 'start');
    assert.ok(phone.snapshot().code);
    if (reason === 'hide') window.emit(reason);
    else if (reason === 'did-start-navigation')
      window.webContents.emit(reason, { isMainFrame: true });
    else next.sender.emit(reason);
    assert.equal(phone.snapshot().code, null);
    assert.equal(next.sender.close.mock.callCount(), 1);
    assert.equal(window.listenerCount('resize'), 0);
  }
});

test('discovery follows pairing and persisted access without publishing credentials', async (t) => {
  const stop = t.mock.fn();
  const advertise = t.mock.fn(() => stop);
  const { phone, restart, status, pair } = await setup(t, undefined, {
    advertise,
    computerName: '',
  });
  assert.equal(advertise.mock.callCount(), 0);
  phone.startPairing();
  phone.cancelPairing();
  assert.equal(stop.mock.callCount(), 1);
  const token = newToken();
  const { leaf } = await pair(phone.startPairing().code, token);
  const name = 'Nod-' + createHash('sha256').update(leaf).digest('hex').slice(0, 16);
  assert.deepEqual(advertise.mock.calls[1].arguments, [name, phone.snapshot().port, true]);
  const { id } = phone.snapshot().pending;
  phone.approve(id);
  assert.equal((await status(token)).data.computerName, hostname().slice(0, 100));
  phone.startPairing();
  phone.cancelPairing();
  assert.equal(advertise.mock.callCount(), 2);
  assert.equal(stop.mock.callCount(), 1);
  const reopened = await restart();
  assert.equal(stop.mock.callCount(), 2);
  assert.deepEqual(advertise.mock.calls[2].arguments, [name, reopened.snapshot().port, false]);
  reopened.revoke(id);
  assert.equal(stop.mock.callCount(), 3);
  await restart();
  assert.equal(advertise.mock.callCount(), 3);
});

test('only an approved phone with the compared token has access, until revoked across restarts', async (t) => {
  const { phone, restart, pair, status, send, directory, onChange, authToken } = await setup(t);
  const token = newToken();
  assert.equal(phone.snapshot().code, null);
  assert.equal((await pair('583142', token)).status, 401);
  assert.equal((await status(token)).status, 401);
  const { code } = phone.startPairing();
  assert.match(code, /^[1-9]\d{5}$/);
  assert.notEqual(code, '583142');
  const { leaf, status: requested, data } = await pair(code, token);
  assert.equal(requested, 202);
  assert.deepEqual(data, { pending: true });
  const cert = new X509Certificate(leaf);
  assert.equal(cert.checkHost('localhost'), 'localhost');
  assert.equal(cert.checkIP(host), host);
  assert.ok(cert.verify(cert.publicKey));
  assert.ok(cert.publicKey.asymmetricKeyDetails.modulusLength >= 2048);
  const comparison = createHash('sha256')
    .update(Buffer.concat([leaf, Buffer.from(token)]))
    .digest()
    .subarray(0, 8)
    .toString('hex')
    .toUpperCase()
    .match(/.{4}/g)
    .join(' ');
  const { pending } = phone.snapshot();
  assert.deepEqual(pending, { id: pending.id, comparison });
  assert.equal((await pair(code, newToken())).status, 401);
  phone.approve(randomUUID());
  assert.equal((await status(token)).status, 202);
  assert.equal((await status(newToken())).status, 401);
  assert.equal((await send('/api/state', { token })).status, 401);
  phone.approve(pending.id);
  const approved = await status(token);
  assert.equal(approved.status, 200);
  assert.deepEqual(approved.data, { paired: true, computerName: 'Studio Mac' });
  assert.equal(phone.snapshot().expiresAt, 0);
  assert.equal(phone.snapshot().pending, null);
  const { devices } = phone.snapshot();
  assert.deepEqual(devices, [{ id: pending.id, pairedAt: devices[0].pairedAt, workspace: true }]);
  assert.ok(onChange.mock.callCount() >= 3);
  if (process.platform !== 'win32') assert.equal((await stat(directory)).mode & 0o777, 0o700);
  for (const file of await readdir(directory)) {
    const path = join(directory, file);
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
    const stored = await readFile(path, 'utf8');
    assert.ok(!stored.includes(token) && !stored.includes(authToken));
  }
  const reopened = await restart();
  assert.deepEqual(reopened.snapshot().devices, devices);
  const next = await status(token);
  assert.equal(next.status, 200);
  assert.deepEqual(next.leaf, leaf);
  reopened.revoke(pending.id);
  assert.equal((await status(token)).status, 401);
  await restart();
  assert.equal((await status(token)).status, 401);
  assert.equal((await send('/api/state', { token })).status, 401);
});

test('a code has a bounded attempt budget and cannot outlive expiry, replacement or denial', async (t) => {
  const { phone, pair, status, send } = await setup(t);
  const token = newToken();
  const { code } = phone.startPairing();
  const browser = await send('/pair/request', {
    body: { code, token },
    headers: { Origin: 'https://example.invalid' },
  });
  assert.equal(browser.status, 403);
  assert.equal((await pair(code, token + '=')).status, 400);
  assert.equal((await pair(code, token.slice(0, 42) + 'B')).status, 400);
  for (let i = 0; i < 4; i++) assert.equal((await pair('583142', token)).status, 401);
  assert.equal((await pair('583142', token)).status, 429);
  assert.equal((await pair(code, token)).status, 429);
  assert.equal(phone.snapshot().code, null);
  const first = phone.startPairing();
  const second = phone.startPairing();
  assert.equal((await pair(first.code, token)).status, 401);
  assert.equal((await pair(second.code, token)).status, 202);
  const { pending } = phone.snapshot();
  phone.reject(pending.id);
  assert.equal((await status(token)).status, 401);
  assert.equal((await pair(second.code, token)).status, 401);
  const next = phone.startPairing();
  assert.equal((await pair(next.code, token)).status, 202);
  const id = phone.snapshot().pending.id;
  phone.approve(pending.id);
  assert.equal((await status(token)).status, 202);
  let now = phone.snapshot().expiresAt + 1;
  t.mock.method(Date, 'now', () => now);
  phone.approve(id);
  assert.equal(phone.snapshot().pending, null);
  assert.equal((await status(token)).status, 401);
  const stale = phone.startPairing();
  now += 120001;
  assert.equal((await pair(stale.code, token)).status, 401);
  assert.equal(phone.snapshot().expiresAt, 0);
});

test('active dialog rotates codes, gives approval its own deadline and stops on close', async (t) => {
  const { phone, pair } = await setup(t);
  const first = phone.startPairing(true);
  let now = first.expiresAt;
  t.mock.method(Date, 'now', () => now);
  const second = phone.snapshot();
  assert.ok(second.code && second.code !== first.code);
  assert.equal((await pair(first.code, newToken())).status, 401);
  now = second.expiresAt - 1;
  assert.equal((await pair(second.code, newToken())).status, 202);
  now += 2000;
  const pending = phone.snapshot().pending;
  assert.ok(pending);
  now += 120000;
  const fresh = phone.approve(pending.id);
  assert.ok(fresh.code && !fresh.pending && !fresh.devices.length);
  phone.cancelPairing();
  now += 120000;
  assert.equal(phone.snapshot().code, null);
});

test('only phone chat routes, query keys and plain iOS messages reach the engine', async (t) => {
  const calls = [];
  const threadId = randomUUID();
  const botId = randomUUID();
  const clientMessageId = randomUUID().toUpperCase();
  const at = new Date().toISOString();
  const message = {
    id: randomUUID(),
    role: 'assistant',
    text: 'Draft',
    createdAt: at,
    approval: {
      id: randomUUID(),
      app: 'Mail',
      title: 'Send?',
      state: 'pending',
      fields: [{ label: 'To', value: 'Reader' }],
    },
    attachments: [{ id: randomUUID(), name: 'Note', size: 4 }],
  };
  const bot = {
    id: botId,
    name: 'Writer',
    job: 'Write',
    avatar: 'clay:owl:pink',
    status: 'idle',
    lastMessage: { text: 'Draft', at },
  };
  const privateData = newToken();
  const messages = [
    {
      ...message,
      turnId: privateData,
      approval: {
        ...message.approval,
        args: privateData,
        fields: [{ ...message.approval.fields[0], secret: privateData }],
      },
      attachments: [{ ...message.attachments[0], path: privateData }],
    },
  ];
  const { phone, send, pair, authToken } = await setup(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    res.setHeader('Set-Cookie', privateData);
    if (req.url.endsWith('q=redirect'))
      return res.writeHead(302, { Location: '/api/settings' }).end();
    if (req.url.endsWith('q=error'))
      return res.writeHead(409).end(JSON.stringify({ error: privateData }));
    if (req.method === 'POST')
      return res.end(JSON.stringify({ messageId: clientMessageId, turnId: privateData }));
    if (req.url === '/api/state')
      return res.end(
        JSON.stringify({
          threadId,
          bots: [
            {
              ...bot,
              instructions: privateData,
              lastMessage: { ...bot.lastMessage, from: privateData },
            },
          ],
          messages,
          hasEarlierMessages: false,
          verificationRequests: [privateData],
          configuration: privateData,
        }),
      );
    if (req.url.startsWith('/api/messages/search?')) return res.end(JSON.stringify(messages));
    res.end(JSON.stringify({ messages, hasMore: false, extra: privateData }));
  });
  const token = newToken();
  const { code } = phone.startPairing();
  assert.equal((await pair(code, token)).status, 202);
  phone.approve(phone.snapshot().pending.id);
  const body = { threadId, clientMessageId, text: 'Test', chatClearedAt: null };
  const post = (input, headers) => send('/api/messages', { token, body: input, headers });
  assert.equal((await send('/api/state')).status, 401);
  assert.equal((await send('/api/state', { token: authToken })).status, 401);
  assert.equal((await send('/api/state', { token, headers: { Origin: 'null' } })).status, 403);
  assert.equal((await post(body, { 'Content-Type': 'text/plain' })).status, 400);
  for (const patch of [
    { approvalAnswer: { approved: true } },
    { attachmentIds: [] },
    { replyToMessageId: randomUUID() },
    { verificationRequestId: randomUUID() },
    { text: '  /CLEAR\n' },
    { text: ' ' },
    { text: 'a'.repeat(100001) },
    { threadId: null },
    { botId: 'invalid' },
    { clientMessageId: undefined },
    { chatClearedAt: undefined },
  ]) {
    assert.equal((await post({ ...body, ...patch })).status, 400);
  }
  for (const path of [
    '/api/settings',
    '/api/approvals',
    '/api/state?key=other',
    '/api/messages/search?q=a&q=b',
    '/api/messages?beforeId=not-a-uuid',
    '/api/bots/other/messages',
    '/api/messages/../state',
    '//example.invalid/api/state',
  ]) {
    assert.equal((await send(path, { token })).status, 404);
  }
  assert.equal((await send('/api/messages', { token, method: 'DELETE' })).status, 404);
  assert.equal((await send('/api/thread/stop', { token, body: {} })).status, 404);
  assert.equal(calls.length, 0);
  const state = await send('/api/state', {
    token,
    headers: { Cookie: privateData, 'x-nod-desktop-token': token },
  });
  assert.deepEqual(state.data, {
    threadId,
    bots: [bot],
    messages: [message],
    hasEarlierMessages: false,
  });
  assert.equal(state.headers['set-cookie'], undefined);
  assert.equal(state.headers['access-control-allow-origin'], undefined);
  assert.equal(state.headers['cache-control'], 'no-store');
  assert.ok(calls[0].headers['x-nod-desktop-token'] === authToken);
  assert.ok(!calls[0].headers.cookie && !calls[0].headers.authorization);
  const before = new URLSearchParams({ threadId, before: at, beforeId: message.id });
  const history = `/api/messages?${before}`;
  assert.deepEqual((await send(history, { token })).data, { messages: [message], hasMore: false });
  assert.equal(calls.at(-1).path, history);
  assert.deepEqual((await send(`/api/bots/${botId}/messages`, { token })).data, {
    messages: [message],
    hasMore: false,
  });
  assert.deepEqual((await send(`/api/messages/search?q=terms&botId=${botId}`, { token })).data, [
    message,
  ]);
  assert.deepEqual((await post(body)).data, { messageId: clientMessageId });
  assert.deepEqual(JSON.parse(calls.at(-1).body), body);
  assert.equal(calls.at(-1).headers['x-nod-phone'], '1');
  assert.equal((await post({ ...body, botId, chatClearedAt: at })).status, 200);
  const failure = await send('/api/messages/search?q=error', { token });
  assert.equal(failure.status, 409);
  assert.deepEqual(failure.data, {});
  const redirect = await send('/api/messages/search?q=redirect', { token });
  assert.equal(redirect.status, 502);
  assert.equal(redirect.headers.location, undefined);
  assert.equal(calls.at(-1).path, '/api/messages/search?q=redirect');
});

test('paired phones can rename and restyle agents without changing other settings', async (t) => {
  const id = randomUUID();
  const path = '/api/bots/' + id;
  const name = 'Wedding Planner';
  const avatar = 'clay:crystal:leaf';
  const received = [];
  const fixture = await setup(t, async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    received.push([req.method, req.url, JSON.parse(raw)]);
    res.end(JSON.stringify({ id, name, avatar, instructions: 'private' }));
  });
  const { cookie, origin } = await linkWeb(fixture);
  const save = (body) => fixture.send(path, { method: 'PATCH', headers: { cookie, origin }, body });
  const edits = [{ name }, { avatar }, { name, avatar }];
  for (const body of edits) {
    const result = await save(body);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { id, name, avatar });
  }
  for (const body of [
    {},
    { name: '  ' },
    { name: 'a'.repeat(25) },
    { avatar: null },
    { avatar: 'clay:fox:unknown' },
    { name, instructions: null },
    { instructions: 1 },
    { instructions: 'a'.repeat(2001) },
    { instructions: '', job: 'other' },
    { avatar, model: 'other' },
  ]) {
    assert.equal((await save(body)).status, 400);
  }
  assert.deepEqual(
    received,
    edits.map((body) => ['PATCH', path, body]),
  );
});

test('saved instructions require fresh Mac consent while existing workspace edits still work', async (t) => {
  const id = randomUUID();
  const edits = [];
  const fixture = await setup(t, async (req, res) => {
    if (req.url === '/api/state') return res.end(JSON.stringify({ messages: [] }));
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const change = JSON.parse(raw);
    edits.push(change);
    res.end(
      JSON.stringify({
        id,
        name: 'Kit',
        instructions: change.instructions?.trim(),
        model: 'private',
      }),
    );
  });
  const { issue } = await linkWeb(fixture);
  const path = join(fixture.directory, 'devices.json');
  const devices = JSON.parse(await readFile(path, 'utf8'));
  devices[0].scope = 'web-v1';
  await writeFile(path, JSON.stringify(devices));
  const phone = await fixture.restart();
  const origin = 'https://' + host + ':' + phone.snapshot().port;
  const previous = '__Host-nod-mobile=' + (await issue()).data.session;
  const { cookie } = await linkWeb({ ...fixture, phone });
  const capability = async (cookie) => {
    const state = await fixture.send('/api/state', { headers: { cookie } });
    assert.equal(state.status, 200);
    return state.headers['x-nod-agent-instructions'];
  };
  const patch = (cookie, body) =>
    fixture.send('/api/bots/' + id, { method: 'PATCH', headers: { cookie, origin }, body });
  assert.equal(await capability(cookie), 'writable');
  assert.equal(await capability(previous), undefined);
  const name = 'Kit';
  assert.equal((await patch(previous, { name })).status, 200);
  assert.equal((await patch(previous, { name, instructions: '' })).status, 403);
  const editsAllowed = [{ instructions: ' ' + 'a'.repeat(2000) }, { name, instructions: '' }];
  for (const body of editsAllowed) {
    const result = await patch(cookie, body);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { id, name, instructions: body.instructions.trim() });
  }
  assert.deepEqual(edits, [{ name }, ...editsAllowed]);
});

test('removing an agent needs fresh Mac consent and reaches only that agent', async (t) => {
  const id = randomUUID();
  const received = [];
  const fixture = await setup(t, async (req, res) => {
    received.push([req.method, req.url]);
    res.end(JSON.stringify({ ok: true }));
  });
  const { issue } = await linkWeb(fixture);
  const path = join(fixture.directory, 'devices.json');
  const devices = JSON.parse(await readFile(path, 'utf8'));
  devices[0].scope = 'web-v1';
  await writeFile(path, JSON.stringify(devices));
  const phone = await fixture.restart();
  const origin = 'https://' + host + ':' + phone.snapshot().port;
  const previous = '__Host-nod-mobile=' + (await issue()).data.session;
  const { cookie } = await linkWeb({ ...fixture, phone });
  const remove = (cookie, target = '/api/bots/' + id, headers = { origin }) =>
    fixture.send(target, { method: 'DELETE', headers: { cookie, ...headers } });
  assert.equal((await remove(previous)).status, 403);
  assert.equal((await remove(cookie, undefined, {})).status, 403);
  for (const target of ['/api/bots', '/api/bots/main', '/api/bots/' + id + '?all=1'])
    assert.equal((await remove(cookie, target)).status, 404);
  assert.deepEqual(received, []);
  assert.equal((await remove(cookie)).status, 200);
  assert.deepEqual(received, [['DELETE', '/api/bots/' + id]]);
});

test('iPhone preference writes change only formatting and reject shared suppression settings atomically', async (t) => {
  let preferences = {
    locale: 'en-US',
    hourCycle: 'h12',
    timeZone: 'UTC',
    quietHoursEnabled: true,
    quietStart: '22:00',
    quietEnd: '08:00',
  };
  const forwarded = [];
  const fixture = await setup(t, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    forwarded.push({ method: request.method, path: request.url, body });
    if (request.method === 'PATCH') preferences = { ...preferences, ...body };
    response.end(JSON.stringify({ ...preferences, secret: 'synthetic-private-value' }));
  });
  const { cookie, origin } = await linkWeb(fixture);
  const headers = { cookie, origin };
  const read = () => fixture.send('/api/preferences', { headers });
  const save = (body) => fixture.send('/api/preferences', { method: 'PATCH', headers, body });
  const initial = await read();
  assert.equal(initial.status, 200);
  assert.equal(initial.headers['x-nod-preferences'], 'format-v2');
  assert.deepEqual(initial.data, preferences);
  const result = await save({ locale: 'en-IT', hourCycle: 'h23' });
  assert.equal(result.status, 200);
  assert.equal(result.headers['x-nod-preferences'], 'format-v2');
  assert.deepEqual(result.data, { ...initial.data, locale: 'en-IT', hourCycle: 'h23' });
  assert.deepEqual(forwarded.at(-1), {
    method: 'PATCH',
    path: '/api/preferences',
    body: { locale: 'en-IT', hourCycle: 'h23' },
  });
  const unchanged = structuredClone(preferences);
  const requests = forwarded.length;
  for (const body of [
    {},
    { locale: 'bad' },
    { hourCycle: 'h24' },
    { rules: 'other' },
    { proactivePaused: false },
    { hourCycle: 'h23', localFilesEnabled: true },
    ...[
      { timeZone: 'Europe/Rome' },
      { timeZone: null },
      { quietHoursEnabled: false },
      { quietStart: '00:00' },
      { quietEnd: '23:59' },
      { notifications: false },
      { notificationSound: false },
    ].flatMap((fields) => [fields, { locale: 'en-GB', hourCycle: 'h12', ...fields }]),
  ]) {
    assert.equal((await save(body)).status, 400);
    assert.equal(forwarded.length, requests);
    assert.deepEqual(preferences, unchanged);
  }
  assert.deepEqual((await read()).data, unchanged);
  assert.deepEqual((await save({ locale: null, hourCycle: 'auto' })).data, {
    ...unchanged,
    locale: null,
    hourCycle: 'auto',
  });
});

async function linkWeb(fixture) {
  const { phone, pair, send } = fixture;
  const token = newToken();
  await pair(phone.startPairing().code, token);
  const { id } = phone.snapshot().pending;
  phone.approve(id);
  const issue = () => send('/pair/web-session', { token, method: 'POST' });
  const result = await issue();
  assert.equal(result.status, 200);
  assert.equal(result.headers['set-cookie'], undefined);
  assert.match(result.data.session, /^[\w-]{43}$/);
  assert.notEqual(result.data.session, token);
  const cookie = '__Host-nod-mobile=' + result.data.session;
  return { id, token, issue, cookie, origin: 'https://' + host + ':' + phone.snapshot().port };
}

test('old chat-only links need Mac consent; workspace sessions rotate, expire and never persist', async (t) => {
  const fixture = await setup(t, (_, res) => res.end(JSON.stringify({ messages: [] })));
  const { send, restart, directory, status } = fixture;
  const { token, cookie, issue } = await linkWeb(fixture);
  const state = (value) => send('/api/state', { headers: { cookie: value } });
  assert.equal((await state(cookie)).status, 200);
  const other = await linkWeb(fixture);
  const next = await issue();
  assert.equal((await state(cookie)).status, 401);
  const fresh = '__Host-nod-mobile=' + next.data.session;
  assert.equal((await state(fresh)).status, 200);
  assert.equal((await state(fresh + '; ' + fresh)).status, 401);
  fixture.phone.revoke(other.id);
  assert.equal((await state(other.cookie)).status, 401);
  assert.equal((await state(fresh)).status, 200);
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 8 * 60 * 60 * 1000);
  assert.equal((await state(fresh)).status, 401);
  clock.mock.restore();
  const path = join(directory, 'devices.json');
  const saved = await readFile(path, 'utf8');
  assert.ok(!saved.includes(next.data.session));
  await restart();
  assert.equal((await state(fresh)).status, 401);
  assert.equal((await issue()).status, 200);
  const devices = JSON.parse(saved);
  delete devices[0].scope;
  await writeFile(path, JSON.stringify(devices));
  const legacy = await restart();
  assert.equal(legacy.snapshot().devices[0].workspace, false);
  assert.equal((await status(token)).status, 200);
  assert.equal((await issue()).status, 403);
  assert.equal((await send('/api/bots', { token, body: { name: 'Kit' } })).status, 403);
  assert.equal((await send('/pair/unpair', { token, method: 'POST' })).status, 200);
});

test('native workspace links create agents with a name and optional clay avatar and receive only an ID', async (t) => {
  const id = randomUUID();
  const calls = [];
  const fixture = await setup(t, async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    calls.push({ url: req.url, headers: req.headers, body });
    if (body.name === 'Taken') return res.writeHead(409).end('{"error":"secret"}');
    res.end(JSON.stringify({ id, model: 'secret', instructions: 'private' }));
  });
  const { token, cookie, origin } = await linkWeb(fixture);
  const { send } = fixture;
  const path = '/api/bots';
  const body = { name: '  Kit   Fox  ' };
  assert.equal((await send(path, { body })).status, 401);
  assert.equal((await send(path, { headers: { cookie, origin }, body })).status, 404);
  assert.equal((await send(path, { token, headers: { origin }, body })).status, 403);
  assert.equal((await send(path + '?admin=true', { token, body })).status, 404);
  for (const invalid of [
    {},
    { name: '  ' },
    { name: 42 },
    { name: 'x'.repeat(25) },
    { ...body, model: {} },
    { ...body, instructions: 'hello' },
    { ...body, avatar: '/api/artifacts/private' },
    { ...body, avatar: null },
    { ...body, avatar: ['clay:owl:mint'] },
    { ...body, avatar: 'clay:nod:pink' },
    { ...body, avatar: 'clay:cat:red' },
    { ...body, avatar: 'clay:owl:mint:extra' },
    { ...body, avatar: 'clay:owl:mint', model: {} },
    { ...body, permissions: ['web'] },
  ]) {
    assert.equal((await send(path, { token, body: invalid })).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual((await send(path, { token, body })).data, { id });
  assert.equal(calls[0].url, path);
  assert.deepEqual(calls[0].body, { name: 'Kit Fox' });
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(calls[0].headers['x-nod-desktop-token'], fixture.authToken);
  const avatar = 'clay:owl:mint';
  assert.deepEqual((await send(path, { token, body: { ...body, avatar } })).data, { id });
  assert.deepEqual(calls[1].body, { name: 'Kit Fox', avatar });
  const conflict = await send(path, { token, body: { name: 'Taken' } });
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.data, {});
});

test('unpair revokes only the bearer and its web session, even across restart', async (t) => {
  const fixture = await setup(t, (_, res) => res.end(JSON.stringify({ messages: [] })));
  const { send, status, restart } = fixture;
  const { token, cookie, origin } = await linkWeb(fixture);
  const other = await linkWeb(fixture);
  const path = '/pair/unpair';
  const method = 'POST';
  assert.equal((await send(path, { method })).status, 401);
  assert.equal((await send(path, { method, headers: { cookie, origin } })).status, 404);
  assert.equal((await send(path, { token, body: { id: other.id } })).status, 400);
  assert.equal((await send(path + '?id=' + other.id, { token, method })).status, 404);
  assert.equal((await send(path, { token, method })).status, 200);
  assert.equal((await status(token)).status, 401);
  assert.equal((await send('/api/state', { headers: { cookie } })).status, 401);
  assert.equal((await send('/api/state', { headers: { cookie: other.cookie } })).status, 200);
  await restart();
  assert.equal((await status(token)).status, 401);
  assert.equal((await status(other.token)).status, 200);
});

test('paired SPA boots with scoped JSON, rejects foreign writes, and never relays credentials', async (t) => {
  const calls = [];
  const owner = randomUUID();
  const { send, authToken, ...rest } = await setup(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    res.setHeader('set-cookie', 'owner=' + authToken);
    res.setHeader('access-control-allow-origin', '*');
    if (req.url === '/')
      return res.writeHead(200, { 'content-type': 'text/html' }).end('<main>Nod</main>');
    if (req.url.startsWith('/assets/'))
      return res.writeHead(200, { 'content-type': 'text/javascript' }).end('export {}');
    if (req.url === '/api/session')
      return res.end(
        JSON.stringify({
          user: { id: owner, name: 'Tester', email: null, avatarUrl: null, token: authToken },
          settings: { theme: 'system', onboardingCompleted: true, traces: false, usageData: false },
          analytics: { key: authToken },
        }),
      );
    if (req.url === '/api/state')
      return res.end(
        JSON.stringify({
          messages: [
            { text: authToken, secret: 'private', attachments: [{ id: owner, path: 'private' }] },
          ],
          verificationRequests: [{ id: 'private' }],
        }),
      );
    if (req.url === '/api/messages')
      return res.end(JSON.stringify({ messageId: owner, turnId: owner, token: authToken }));
    if (req.url === '/api/uploads')
      return res.end(JSON.stringify({ id: owner, name: 'sample', path: 'private' }));
    if (req.url.startsWith('/api/artifacts/'))
      return res.writeHead(200, { 'content-type': 'application/javascript' }).end('alert(1)');
    res.writeHead(302, { location: '/api/vault' }).end();
  });
  const { cookie, origin } = await linkWeb({ send, ...rest });
  const headers = { cookie, origin };
  for (const path of [
    '/',
    '/bot/' + owner,
    '/tasks',
    '/settings',
    '/apps',
    '/channels',
    '/artifacts',
    '/assets/main.js',
  ]) {
    const page = await send(path, { headers, raw: true });
    assert.equal(page.status, 200);
    assert.equal(page.headers['set-cookie'], undefined);
    assert.equal(calls.at(-1).headers['x-nod-desktop-token'], undefined);
  }
  const session = await send('/api/session', { headers });
  assert.equal(session.data.user.id, owner);
  assert.equal(session.data.capabilities.developer, false);
  assert.ok(!JSON.stringify(session.data).includes(authToken));
  const state = await send('/api/state', { headers });
  assert.equal(state.headers['access-control-allow-origin'], undefined);
  assert.equal(state.headers['set-cookie'], undefined);
  assert.ok(!JSON.stringify(state.data).includes(authToken));
  assert.ok(!JSON.stringify(state.data).includes('private'));
  const body = {
    text: 'Choice',
    threadId: owner,
    clientMessageId: randomUUID(),
    attachmentIds: [owner],
    replyToMessageId: owner,
    questionAnswer: { choiceIds: [owner] },
  };
  const before = calls.length;
  for (const path of [
    '/api/vault',
    '/api/browser',
    '/api/trust',
    '/api/messages?token=bad',
    '/api/apps/../vault',
    '/assets/%2e%2e/api/state.js',
    '//api/state',
    '/api/tasks/not-an-id',
  ])
    assert.equal((await send(path, { headers })).status, 404);
  for (const invalid of [
    { cookie },
    { cookie, origin: 'null' },
    { cookie, origin: 'https://example.invalid' },
    { ...headers, 'sec-fetch-site': 'same-site' },
  ])
    assert.equal((await send('/api/messages', { headers: invalid, body })).status, 403);
  for (const patch of [
    { approvalAnswer: { approved: true } },
    { verificationRequestId: owner },
    { text: '/clear' },
    { skipConfirmation: true },
  ])
    assert.equal(
      (await send('/api/messages', { headers, body: { ...body, ...patch } })).status,
      400,
    );
  assert.equal(
    (await send('/api/account', { method: 'PATCH', headers, body: { traces: true } })).status,
    400,
  );
  assert.equal(calls.length, before);
  const sent = await send('/api/messages', { headers, body });
  assert.deepEqual(sent.data, { messageId: owner, turnId: owner });
  assert.deepEqual(JSON.parse(calls.at(-1).body), body);
  assert.equal(calls.at(-1).headers['x-nod-phone'], '1');
  assert.equal(calls.at(-1).headers['x-nod-desktop-token'], authToken);
  const upload = await send('/api/uploads', {
    headers: { ...headers, 'content-type': 'multipart/form-data; boundary=sample' },
    raw: true,
    body: '--sample\r\nContent-Disposition: form-data; name="file"; filename="sample"\r\n\r\nhello\r\n--sample--\r\n',
  });
  assert.equal(upload.status, 200);
  assert.ok(calls.at(-1).body.includes('hello'));
  const file = await send('/api/artifacts/' + owner, { headers, raw: true });
  assert.equal(file.headers['content-type'], 'application/octet-stream');
  assert.match(file.headers['content-security-policy'], /sandbox/);
  assert.equal((await send('/api/tasks', { headers })).status, 502);
  assert.ok(calls.every(({ headers }) => !headers.cookie && !headers.authorization));
});

test(
  'live deltas are filtered and revocation closes both sides of an active stream',
  { timeout: 5000 },
  async (t) => {
    let upstream;
    const fixture = await setup(t, (_, res) => {
      upstream = once(res, 'close');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"type":"trace","text":"private"}\n\ndata: {"type":"delta","text":"hel');
      res.write('lo","token":"private"}\n\n');
    });
    const { cookie, id } = await linkWeb(fixture);
    const req = request({
      host,
      port: fixture.phone.snapshot().port,
      path: '/api/events?account=' + randomUUID(),
      headers: { cookie },
      rejectUnauthorized: false,
      agent: false,
    });
    req.end();
    const [res] = await once(req, 'response');
    const [chunk] = await once(res, 'data');
    assert.deepEqual(JSON.parse(chunk.toString().slice(5)), { type: 'delta', text: 'hello' });
    const closed = new Promise((resolve) => res.once('close', resolve));
    fixture.phone.revoke(id);
    await Promise.all([closed, upstream]);
  },
);

test('workspace views omit sensitive integration details and allow only narrow owner updates', async (t) => {
  const id = randomUUID();
  const hidden = newToken();
  const records = new Map([
    [
      'GET /api/apps',
      [
        {
          slug: 'calendar',
          accountName: 'Work',
          accessPaths: [{ endpoint: hidden }],
          apiKey: hidden,
        },
      ],
    ],
    [
      'GET /api/channel-settings',
      {
        ready: true,
        channels: [{ provider: 'telegram', enabled: true, webhookUrl: hidden, token: hidden }],
      },
    ],
    [
      'GET /api/channels',
      { channels: [{ provider: 'telegram', status: 'configured', error: hidden }], error: hidden },
    ],
    [
      'GET /api/models',
      { connections: [{ id, label: 'Model', keyEnding: hidden, endpoint: hidden }] },
    ],
    [
      'GET /api/artifacts',
      {
        artifacts: [
          { id, title: 'Notes', artifact: { id, name: 'Notes.txt', url: hidden, path: hidden } },
        ],
      },
    ],
    ['GET /api/tasks/' + id, { task: { id, title: 'Plan', command: hidden }, events: [] }],
    ['PATCH /api/tasks/' + id, { ok: true }],
    ['POST /api/tasks/' + id + '/stop', { ok: true }],
    [
      'POST /api/interactions/' + id + '/select',
      { status: 'selected', submitted: { token: hidden } },
    ],
  ]);
  const fixture = await setup(t, (req, res) => {
    const result = records.get(req.method + ' ' + req.url);
    res.end(JSON.stringify(result ?? { error: hidden }));
  });
  const { cookie, origin } = await linkWeb(fixture);
  const headers = { cookie, origin };
  for (const [key] of records) {
    const [method, path] = key.split(' ');
    const body =
      method === 'GET'
        ? undefined
        : method === 'PATCH'
          ? { title: 'Later' }
          : path.endsWith('select')
            ? { optionIds: [id] }
            : {};
    const { data, status } = await fixture.send(path, { method, headers, body });
    assert.equal(status, 200);
    assert.ok(!JSON.stringify(data).includes(hidden));
    assert.ok(Object.keys(data).length);
  }
  for (const path of [
    '/api/channels',
    '/api/apps',
    '/api/models/keys',
    '/api/trust',
    '/api/tasks/' + id + '/model',
    '/api/preferences',
    '/api/approvals/' + id,
  ]) {
    assert.equal((await fixture.send(path, { headers, body: {} })).status, 404);
  }
});
