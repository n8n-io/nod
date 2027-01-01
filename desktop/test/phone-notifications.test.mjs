import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, verify } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer, connect } from 'node:http2';
import { createServer as createHTTPServer } from 'node:http';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  apnsConfiguration,
  createAPNsProvider,
  createPhoneNotifications,
  directReplyPayload,
  watchPhoneReplies,
} from '../main/phone-notifications.mjs';
import { createPhoneServer } from '../main/phone-server.mjs';
import { watchAssistantMessages } from '../main/notifications.mjs';

const topic = 'test.nod.offline';
const registration = () => ({
  token: 'ab'.repeat(32),
  topic,
  environment: 'sandbox',
  scopeId: randomUUID(),
  previews: false,
});
const reply = (createdAt = new Date().toISOString()) => ({
  kind: 'direct_chat_reply',
  source: 'direct_user_reply',
  completed: true,
  role: 'assistant',
  threadId: randomUUID(),
  chatId: randomUUID(),
  messageId: randomUUID(),
  botName: 'Synthetic owl',
  text: 'Synthetic private reply',
  createdAt,
});

function fixture(providerResult = { status: 200 }) {
  let time = Date.now();
  const deviceId = randomUUID();
  const paired = new Set([deviceId]);
  const sent = [];
  let saved;
  const provider = {
    topic,
    environment: 'sandbox',
    async send(...args) {
      sent.push(args);
      return providerResult;
    },
  };
  const options = {
    persist: (value) => {
      saved = value;
    },
    isPaired: (id) => paired.has(id),
    provider,
    now: () => time,
  };
  const service = createPhoneNotifications(options);
  return {
    deviceId,
    paired,
    sent,
    service,
    options,
    tick: (ms) => {
      time += ms;
    },
    event: () => reply(new Date(time).toISOString()),
    saved: () => saved,
  };
}

test('direct completed replies only; generic payloads never include name or text; attempts survive restart', async () => {
  const f = fixture();
  const input = registration();
  assert.equal(f.service.register(f.deviceId, input).status, 200);
  f.tick(1);
  const event = f.event();
  for (const changed of [
    { completed: false },
    { source: 'scheduled_task' },
    { role: 'user' },
    { kind: 'task_update' },
    { createdAt: '2000-01-01T00:00:00Z' },
  ]) {
    assert.equal((await f.service.notifyAssistantReply({ ...event, ...changed })).accepted, 0);
  }
  assert.equal((await f.service.notifyAssistantReply(event)).accepted, 1);
  assert.equal((await f.service.notifyAssistantReply(event)).accepted, 0);
  const payload = f.sent[0][1];
  assert.equal(payload.nod.scopeId, input.scopeId);
  assert.equal(payload.aps['interruption-level'], 'active');
  assert.equal(payload.aps['mutable-content'], 1);
  assert.ok(!JSON.stringify(payload).includes(event.text));
  assert.ok(!JSON.stringify(payload).includes(event.botName));
  assert.ok(!JSON.stringify(payload).includes(input.token));
  const restored = createPhoneNotifications({ ...f.options, saved: f.saved() });
  assert.equal((await restored.notifyAssistantReply(event)).accepted, 0);
  assert.equal(f.sent.length, 1);
});

test('previews require explicit opt-in and use bounded plain-text redaction', async () => {
  const f = fixture();
  f.service.register(f.deviceId, { ...registration(), previews: true });
  f.tick(1);
  const event = {
    ...f.event(),
    text:
      '<script>private()</script>**Hi** [there](https://example.invalid/?secret=x) ' +
      '🌻'.repeat(1000),
  };
  await f.service.notifyAssistantReply(event);
  const payload = f.sent[0][1];
  assert.equal(payload.aps.alert.title, 'Nod');
  assert.equal(payload.aps.alert.body, 'You have a new reply. Open Nod to read it.');
  assert.equal(payload.nod.preview.title, event.botName);
  assert.ok(payload.nod.preview.body.startsWith('Hi there'));
  assert.ok(!payload.nod.preview.body.includes('secret'));
  assert.ok(!payload.nod.preview.body.includes('private()'));
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= 4096);
});

test('revocation, expiration and rejected tokens prevent further sends', async () => {
  for (const action of ['revoked', 'unpaired', 'expired', 'rejected']) {
    const f = fixture(
      action === 'rejected' ? { status: 410, reason: 'Unregistered' } : { status: 200 },
    );
    f.service.register(f.deviceId, registration());
    f.tick(1);
    if (action === 'revoked') f.service.revoke(f.deviceId);
    if (action === 'unpaired') f.paired.delete(f.deviceId);
    if (action === 'expired') f.tick(31 * 86400_000);
    await f.service.notifyAssistantReply(f.event());
    await f.service.notifyAssistantReply(f.event());
    assert.equal(f.sent.length, action === 'rejected' ? 1 : 0, action);
  }
});

test('provider errors do not retry and impose a cooldown; registration is device-scoped', async () => {
  const f = fixture({ status: 429, reason: 'TooManyRequests' });
  assert.equal(f.service.register(randomUUID(), registration()).status, 401);
  assert.equal(
    f.service.register(f.deviceId, { ...registration(), deviceId: randomUUID() }).status,
    400,
  );
  assert.equal(
    f.service.register(f.deviceId, { ...registration(), environment: 'production' }).status,
    409,
  );
  f.service.register(f.deviceId, registration());
  f.tick(1);
  const failed = f.event();
  await f.service.notifyAssistantReply(failed);
  await f.service.notifyAssistantReply(f.event());
  assert.equal(f.sent.length, 1);
  f.tick(60_001);
  await f.service.notifyAssistantReply(failed);
  const restored = createPhoneNotifications({ ...f.options, saved: f.saved() });
  await restored.notifyAssistantReply(failed);
  assert.equal(f.sent.length, 1);
  await f.service.notifyAssistantReply(f.event());
  assert.equal(f.sent.length, 2);
});

test('HTTP/2 APNs contract uses cached ES256 signing and never retries a rejected token', async (t) => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const received = [];
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      body += chunk;
    });
    stream.on('end', () => {
      received.push({ headers, body: JSON.parse(body) });
      stream.respond({ ':status': 410 });
      stream.end(JSON.stringify({ reason: 'Unregistered' }));
    });
  });
  let keyReads = 0;
  const config = { keyId: 'ABCDEFGHIJ', teamId: 'KLMNOPQRST', topic, environment: 'sandbox' };
  const provider = createAPNsProvider(config, {
    readKey: async () => {
      keyReads++;
      return privateKey.export({ type: 'pkcs8', format: 'pem' });
    },
    transport: (origin) => {
      assert.equal(origin, 'https://api.sandbox.push.apple.com');
      return connect(`http://127.0.0.1:${server.address().port}`);
    },
  });
  const input = registration();
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await provider.send(input, { aps: { alert: 'synthetic' } }, 'a'.repeat(64)), {
      status: 410,
      reason: 'Unregistered',
    });
  assert.equal(keyReads, 1);
  const { headers } = received[0];
  assert.equal(headers[':path'], `/3/device/${input.token}`);
  assert.equal(headers['apns-expiration'], '0');
  assert.equal(headers['apns-push-type'], 'alert');
  assert.equal(headers['apns-priority'], '5');
  const [header, claims, signature] = headers.authorization.slice(7).split('.');
  assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'ES256');
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, config.teamId);
  assert.ok(
    verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  );
  assert.equal(received[1].headers.authorization, headers.authorization);
  assert.equal(apnsConfiguration({}), null);
  assert.throws(() => apnsConfiguration({ NOD_APNS_KEY_PATH: 'relative.p8' }));
});

test('paired gateway authenticates registration and removes it on unpair', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-push-offline-'));
  const sent = [];
  const phone = await createPhoneServer({
    directory,
    engineOrigin: 'http://127.0.0.1:1',
    authToken: randomBytes(32).toString('base64url'),
    computerName: 'Synthetic test computer',
    host: '127.0.0.1',
    port: 0,
    notificationProvider: {
      topic,
      environment: 'sandbox',
      async send(...args) {
        sent.push(args);
        return { status: 200 };
      },
    },
  });
  t.after(async () => {
    await phone.close();
    await rm(directory, { recursive: true, force: true });
  });
  function send(path, { method = 'GET', token, body, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port: phone.snapshot().port,
          path,
          method,
          rejectUnauthorized: false,
          agent: false,
          headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...headers,
          },
        },
        (res) => {
          let data = '';
          res.on('data', (part) => {
            data += part;
          });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
        },
      );
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  const token = randomBytes(32).toString('base64url');
  const code = phone.startPairing().code;
  assert.equal(
    (await send('/pair/request', { method: 'POST', body: { code, token } })).status,
    202,
  );
  phone.approve(phone.snapshot().pending.id);
  const input = registration();
  assert.equal((await send('/pair/notifications', { method: 'PUT', body: input })).status, 401);
  assert.equal(
    (
      await send('/pair/notifications', {
        method: 'PUT',
        token,
        body: input,
        headers: { origin: 'https://example.invalid' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await send('/pair/notifications', {
        method: 'PUT',
        token,
        body: { ...input, deviceId: randomUUID() },
      })
    ).status,
    400,
  );
  assert.equal(
    (await send('/pair/notifications', { method: 'PUT', token, body: input })).status,
    200,
  );
  const session = await send('/pair/web-session', { method: 'POST', token });
  assert.equal(
    (
      await send('/pair/notifications', {
        method: 'PUT',
        body: input,
        headers: { cookie: `__Host-nod-mobile=${session.body.session}` },
      })
    ).status,
    403,
  );
  const mode = (await stat(join(directory, 'notifications.json'))).mode & 0o777;
  assert.equal(mode, 0o600);
  await phone.notifyAssistantReply(reply());
  assert.equal(sent.length, 1);
  assert.equal((await send('/pair/notifications', { method: 'DELETE', token })).status, 200);
  await phone.notifyAssistantReply(reply());
  assert.equal(sent.length, 1);
  await send('/pair/notifications', { method: 'PUT', token, body: input });
  await send('/pair/unpair', { method: 'POST', token });
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'notifications.json'), 'utf8')), []);
  assert.equal(
    (await send('/pair/notifications', { method: 'PUT', token, body: input })).status,
    401,
  );
});

test('concurrent replies are serialized, duplicates are suppressed, and token rotation survives an old rejection', async () => {
  const f = fixture();
  const input = registration();
  f.service.register(f.deviceId, input);
  f.tick(1);
  let finish;
  let started;
  const begun = new Promise((resolve) => {
    started = resolve;
  });
  let count = 0;
  f.options.provider.send = async (record) => {
    count++;
    if (count === 1) {
      started();
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    assert.equal(record.token, 'cd'.repeat(32));
    return { status: 200 };
  };
  const event = f.event();
  const first = f.service.notifyAssistantReply(event);
  await begun;
  f.service.register(f.deviceId, { ...input, token: 'cd'.repeat(32) });
  const duplicate = f.service.notifyAssistantReply(event);
  const second = f.service.notifyAssistantReply(f.event());
  finish({ status: 410, reason: 'Unregistered' });
  assert.equal((await first).accepted, 0);
  assert.equal((await duplicate).accepted, 0);
  assert.equal((await second).accepted, 1);
  assert.equal(count, 2);
});

test('APNs timeout and signing failure are bounded and never leak provider details', async (t) => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  server.on('stream', (stream) => stream.resume());
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const config = { keyId: 'ABCDEFGHIJ', teamId: 'KLMNOPQRST', topic, environment: 'sandbox' };
  const provider = createAPNsProvider(config, {
    readKey: async () => privateKey.export({ type: 'pkcs8', format: 'pem' }),
    transport: () => connect('http://127.0.0.1:' + server.address().port),
    timeoutMs: 30,
  });
  assert.deepEqual(
    await provider.send(registration(), { aps: { alert: 'synthetic' } }, 'a'.repeat(64)),
    { status: 0, reason: 'Timeout' },
  );
  const broken = createAPNsProvider(config, {
    readKey: async () => {
      throw new Error('synthetic-private-value');
    },
    transport: () => {
      throw new Error('must not connect');
    },
  });
  assert.deepEqual(await broken.send(registration(), {}, 'a'.repeat(64)), {
    status: 0,
    reason: 'SigningKeyUnavailable',
  });
});

test('live post-commit events reach the provider once across reconnect; refresh, history and deltas never do', async (t) => {
  const { events, queueCompletedDirectChatReply, directChatReplyForOwner } =
    await import('../../src/server/events.ts');
  const f = fixture();
  const input = registration();
  f.service.register(f.deviceId, input);
  const threadId = randomUUID();
  const botId = randomUUID();
  const streamId = randomUUID();
  const context = {
    ownerId: 'synthetic-owner',
    threadId,
    botId,
    sessionId: botId,
    source: 'user',
    sourceId: null,
    sourceMessageId: randomUUID(),
    channel: 'web',
    background: false,
    status: 'succeeded',
    task: false,
    scheduled: false,
    proactive: false,
    completedReplyStreamId: streamId,
  };
  const message = {
    id: randomUUID(),
    streamId,
    text: 'Synthetic final direct answer.',
    botName: 'Synthetic Owl',
  };
  let projected;
  const capture = (event) => {
    projected = directChatReplyForOwner(event, context.ownerId);
  };
  events.on('event', capture);
  t.after(() => events.off('event', capture));
  const paths = [];
  let connections = 0;
  const server = createHTTPServer((req, res) => {
    paths.push(req.url);
    if (req.headers['x-nod-desktop-token'] !== 'synthetic-test-auth')
      return res.writeHead(401).end();
    connections++;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (value) => res.write('data: ' + JSON.stringify(value) + '\n\n');
    if (connections === 1) {
      queueCompletedDirectChatReply({}, context, message);
      send({
        type: 'refresh',
        messages: [{ role: 'assistant', text: 'History must not notify.' }],
      });
      send({ type: 'delta', text: 'Streaming must not notify.', done: true });
      send({ ...projected, source: 'scheduled_task', messageId: randomUUID() });
      send({ ...projected, createdAt: '2000-01-01T00:00:00Z', messageId: randomUUID() });
      send(projected);
      res.end();
    } else {
      send(projected);
      queueCompletedDirectChatReply({}, context, { ...message, id: randomUUID() });
      send(projected);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let finish;
  const complete = new Promise((resolve) => {
    finish = resolve;
  });
  const observer = watchPhoneReplies({
    request: (path, options) =>
      fetch('http://127.0.0.1:' + server.address().port + path, {
        ...options,
        headers: { 'x-nod-desktop-token': 'synthetic-test-auth' },
      }),
    onReply: async (event) => {
      await f.service.notifyAssistantReply(event);
      if (f.sent.length === 2) finish();
    },
    retryMs: 5,
    maxRetryMs: 20,
  });
  t.after(async () => {
    observer.close();
    await observer.done;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  await Promise.race([
    complete,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('Synthetic event delivery timed out')), 3000);
      timer.unref();
    }),
  ]);
  observer.close();
  await observer.done;
  assert.deepEqual(paths, ['/api/events', '/api/events']);
  assert.equal(f.sent.length, 2);
  assert.equal(f.sent[0][1].nod.messageId, message.id);
  assert.equal(f.sent[0][1].nod.chatId, botId);
  assert.ok(!JSON.stringify(f.sent).includes(message.text));
});

test('mobile delivery failures and shutdown do not interrupt desktop notifications or replay failed pushes', async (t) => {
  const f = fixture();
  f.service.register(f.deviceId, registration());
  f.options.provider.send = async (...args) => {
    f.sent.push(args);
    throw new Error('Synthetic APNs transport failure');
  };
  const threadId = randomUUID();
  const messages = [];
  const desktopMessages = [];
  const streams = new Map();
  let phoneConnections = 0;
  let desktopReady = false;
  let mobile;
  let stopDesktop;
  const server = createHTTPServer((request, response) => {
    if (request.url === '/api/state') {
      response.writeHead(200, { 'content-type': 'application/json' });
      return response.end(JSON.stringify({ threadId, messages }));
    }
    if (request.url !== '/api/events') return response.writeHead(404).end();
    const client = request.headers['x-test-client'];
    if (client === 'phone') phoneConnections++;
    streams.set(client, response);
    response.on('close', () => {
      if (streams.get(client) === response) streams.delete(client);
    });
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.flushHeaders();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    stopDesktop?.();
    mobile?.close();
    await mobile?.done;
    f.service.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const request = (client) => (path, options) =>
    fetch('http://127.0.0.1:' + server.address().port + path, {
      ...options,
      headers: { 'x-test-client': client },
    });
  const waitFor = async (predicate) => {
    const deadline = Date.now() + 2000;
    while (!predicate() && Date.now() < deadline) await new Promise(setImmediate);
    assert.ok(predicate());
  };
  const send = (event) => {
    for (const stream of streams.values()) stream.write('data: ' + JSON.stringify(event) + '\n\n');
  };
  const completeReply = () => {
    const event = {
      ...f.event(),
      type: 'direct_chat_reply',
      threadId,
      botId: null,
      chatId: 'main',
    };
    messages.push({ id: event.messageId, role: 'assistant', text: event.text });
    send(event);
    send({ type: 'refresh' });
    return event;
  };
  stopDesktop = watchAssistantMessages({
    request: request('desktop'),
    onState: () => {
      desktopReady = true;
    },
    onMessage: (message) => desktopMessages.push(message),
    retryMs: 1,
  });
  mobile = watchPhoneReplies({
    request: request('phone'),
    onReply: (event) => f.service.notifyAssistantReply(event),
    now: f.options.now,
    retryMs: 1,
    maxRetryMs: 5,
  });
  await waitFor(() => desktopReady && streams.size === 2);
  f.tick(1);
  const first = completeReply();
  await waitFor(() => desktopMessages.length === 1 && f.sent.length === 1);
  const desktopStream = streams.get('desktop');
  streams.get('phone').end();
  await waitFor(() => phoneConnections === 2);
  f.tick(60_001);
  send(first);
  const second = completeReply();
  await waitFor(() => desktopMessages.length === 2 && f.sent.length >= 2);
  assert.equal(streams.get('desktop'), desktopStream);
  assert.deepEqual(
    f.sent.map(([, payload]) => payload.nod.messageId),
    [first.messageId, second.messageId],
  );
  mobile.close();
  await mobile.done;
  const third = completeReply();
  await waitFor(() => desktopMessages.length === 3);
  assert.deepEqual(
    desktopMessages.map(({ id }) => id),
    [first.messageId, second.messageId, third.messageId],
  );
  assert.equal(f.sent.length, 2);
});

test('live reply observer stops on authorization failure without retrying or fetching history', async () => {
  let requests = 0;
  const observer = watchPhoneReplies({
    request: async (path) => {
      requests++;
      assert.equal(path, '/api/events');
      return new Response('', { status: 401 });
    },
    onReply: () => assert.fail('Unauthorized events must not be delivered'),
    retryMs: 1,
  });
  await observer.done;
  assert.equal(requests, 1);
});

test('raw APNs alerts stay generic even with stale server consent or no service extension', () => {
  const event = { ...reply(), botName: '🌻'.repeat(250), text: '🌼'.repeat(25_000) };
  const input = { ...registration(), scopeId: 's'.repeat(160) };
  const generic = { title: 'Nod', body: 'You have a new reply. Open Nod to read it.' };
  for (const previews of [false, true]) {
    const payload = directReplyPayload(event, { ...input, previews });
    assert.deepEqual(payload.aps.alert, generic);
    assert.ok(!JSON.stringify(payload.aps).includes('🌻'));
    assert.ok(!JSON.stringify(payload.aps).includes('🌼'));
    assert.equal(Boolean(payload.nod.preview), previews);
    if (previews) {
      assert.ok(Buffer.byteLength(payload.nod.preview.title) <= 400);
      assert.ok(Buffer.byteLength(payload.nod.preview.body) <= 960);
    }
    assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= 4096);
  }
});

test('a pending device refresh resolves the current registration after an earlier send', async () => {
  for (const change of ['identical', 'rotated', 'previews-off', 'revoked', 'unpaired']) {
    const f = fixture();
    const secondDevice = randomUUID();
    f.paired.add(secondDevice);
    const first = registration();
    const second = { ...registration(), token: 'cd'.repeat(32), previews: true };
    f.service.register(f.deviceId, first);
    f.service.register(secondDevice, second);
    f.tick(1);
    let begin;
    let finish;
    const started = new Promise((resolve) => {
      begin = resolve;
    });
    f.options.provider.send = async (...args) => {
      f.sent.push(args);
      if (args[0].deviceId === f.deviceId) {
        begin();
        return new Promise((resolve) => {
          finish = resolve;
        });
      }
      return { status: 200 };
    };
    const event = f.event();
    const delivery = f.service.notifyAssistantReply(event);
    await started;
    if (change === 'revoked') f.service.revoke(secondDevice);
    else if (change === 'unpaired') f.paired.delete(secondDevice);
    else
      f.service.register(secondDevice, {
        ...second,
        ...(change === 'rotated' ? { token: 'ef'.repeat(32) } : {}),
        ...(change === 'previews-off' ? { previews: false } : {}),
      });
    finish({ status: 200 });
    const expected = ['revoked', 'unpaired'].includes(change) ? 1 : 2;
    assert.equal((await delivery).accepted, expected, change);
    assert.equal(f.sent.length, expected, change);
    if (expected === 2) {
      assert.equal(f.sent[1][0].deviceId, secondDevice);
      assert.equal(f.sent[1][0].token, change === 'rotated' ? 'ef'.repeat(32) : second.token);
      assert.equal(f.sent[1][1].nod.previews, change !== 'previews-off');
      assert.equal(Boolean(f.sent[1][1].nod.preview), change !== 'previews-off');
    }
    assert.equal((await f.service.notifyAssistantReply(event)).accepted, 0);
    assert.equal(f.sent.length, expected);
  }
});
