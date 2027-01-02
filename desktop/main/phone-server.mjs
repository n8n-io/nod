import { execFile } from 'node:child_process';
import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
  X509Certificate,
} from 'node:crypto';
import { once } from 'node:events';
import { constants, renameSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, lstat, mkdir, open } from 'node:fs/promises';
import { createServer } from 'node:https';
import { BlockList, isIPv6 } from 'node:net';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { clayAvatar, servePhoneWeb } from './phone-web.mjs';
import {
  apnsConfiguration,
  createAPNsProvider,
  createPhoneNotifications,
} from './phone-notifications.mjs';

const workspaceAccess = (scope) => scope === 'web-v1' || scope === 'web-v2';

const privateNetworks = new BlockList();
privateNetworks.addSubnet('127.0.0.0', 8);
privateNetworks.addSubnet('10.0.0.0', 8);
privateNetworks.addSubnet('172.16.0.0', 12);
privateNetworks.addSubnet('192.168.0.0', 16);
privateNetworks.addSubnet('100.64.0.0', 10);
privateNetworks.addAddress('::1', 'ipv6');
privateNetworks.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');

async function privateFile(path) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!file) return;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1) throw new Error('Invalid phone pairing file.');
    if (info.mode & 0o077) await file.chmod(0o600);
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}

function save(path, value) {
  const draft = `${path}.${randomUUID()}`;
  try {
    writeFileSync(draft, value, { mode: 0o600, flag: 'wx', flush: true });
    renameSync(draft, path);
  } catch (error) {
    rmSync(draft, { force: true });
    throw error;
  }
}

async function serverIdentity(directory) {
  const path = join(directory, 'identity.pem');
  const saved = await privateFile(path);
  if (saved !== undefined) return saved;
  const { generate } = await import('selfsigned');
  const keys = await generate([{ name: 'commonName', value: 'Nod' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate: new Date(Date.now() + 3650 * 86400000),
    extensions: [
      { name: 'basicConstraints', critical: true, cA: false },
      { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 7, ip: '127.0.0.1' },
          { type: 7, ip: '::1' },
        ],
      },
    ],
  });
  const identity = keys.cert + '\n' + keys.private;
  save(path, identity);
  return identity;
}

const uuid = (value) =>
  typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const timestamp = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));
const tokenHash = (value) =>
  typeof value === 'string' &&
  /^[\w-]{43}$/.test(value) &&
  Buffer.from(value, 'base64url').toString('base64url') === value
    ? createHash('sha256').update(value).digest('hex')
    : null;

function validMessage(body) {
  return (
    Object.keys(body).every((key) =>
      ['text', 'threadId', 'clientMessageId', 'botId', 'chatClearedAt'].includes(key),
    ) &&
    typeof body.text === 'string' &&
    body.text.length <= 100_000 &&
    body.text.trim() &&
    !body.text.trimStart().startsWith('/') &&
    uuid(body.threadId) &&
    uuid(body.clientMessageId) &&
    (body.botId === undefined || uuid(body.botId)) &&
    (body.chatClearedAt === null || timestamp(body.chatClearedAt))
  );
}

function route(method, url) {
  if (method === 'POST') return url === '/api/messages' || url === '/api/bots' ? url : null;
  if (method !== 'GET') return null;
  const [path, query] = url.split(/\?(.*)/s);
  const bot = /^\/api\/bots\/([^/]+)\/messages$/.exec(path);
  const params = new URLSearchParams(query);
  let allowed;
  if (path === '/api/state') allowed = [];
  else if (path === '/api/messages') allowed = ['threadId', 'before', 'beforeId'];
  else if (bot && uuid(bot[1])) allowed = ['before', 'beforeId'];
  else if (path === '/api/messages/search' && params.get('q')?.trim()) allowed = ['q', 'botId'];
  else return null;
  for (const [name, value] of params) {
    if (!allowed.includes(name) || params.getAll(name).length !== 1) return null;
    if (name === 'q' ? value.length > 200 : name === 'before' ? !timestamp(value) : !uuid(value))
      return null;
  }
  return params.size ? `${path}?${params}` : path;
}

function fields(value, names) {
  const result = {};
  for (const name of names) {
    const item = value[name];
    if (item === null || ['string', 'boolean', 'number'].includes(typeof item)) result[name] = item;
  }
  return result;
}

function message(value) {
  const item = fields(value, [
    'id',
    'role',
    'text',
    'createdAt',
    'displayText',
    'speakerName',
    'snippet',
  ]);
  if (value.attachments)
    item.attachments = value.attachments.map((file) => fields(file, ['id', 'name', 'size']));
  if (value.approval) {
    item.approval = fields(value.approval, ['id', 'state', 'title', 'app', 'body', 'bodyCut']);
    if (value.approval.fields)
      item.approval.fields = value.approval.fields.map((field) =>
        fields(field, ['label', 'value']),
      );
  }
  return item;
}

function project(method, path, data) {
  if (path === '/api/bots') return { id: data.id };
  if (method === 'POST') return fields(data, ['messageId']);
  if (path.startsWith('/api/messages/search?')) return data.map(message);
  const messages = data.messages.map(message);
  if (path !== '/api/state') return { messages, ...fields(data, ['hasMore']) };
  const bots = data.bots.map((bot) => {
    const item = fields(bot, ['id', 'name', 'job', 'avatar', 'status', 'question']);
    if (bot.lastMessage) item.lastMessage = fields(bot.lastMessage, ['text', 'at']);
    return item;
  });
  return { ...fields(data, ['threadId', 'chatClearedAt', 'hasEarlierMessages']), bots, messages };
}

async function readBody(request, limit) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  return null;
}

export async function createPhoneServer({
  directory,
  engineOrigin,
  authToken,
  onChange: notify = () => {},
  advertise,
  computerName,
  notificationProvider,
  port = 47391,
  host = '0.0.0.0',
}) {
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(engineOrigin) || !authToken)
    throw new Error('A local Nod engine and desktop token are required.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid phone pairing directory.');
  await chmod(directory, 0o700);
  const identity = await serverIdentity(directory);
  if (computerName === undefined && process.platform === 'darwin') {
    computerName = await promisify(execFile)('/usr/sbin/scutil', ['--get', 'ComputerName'], {
      timeout: 1500,
    })
      .then(({ stdout }) => stdout.trim().slice(0, 100))
      .catch(() => undefined);
  }
  computerName ||= hostname().slice(0, 100);
  const leaf = new X509Certificate(identity).raw;
  const deviceFile = join(directory, 'devices.json');
  const saved = await privateFile(deviceFile);
  let devices;
  try {
    devices = JSON.parse(saved ?? '[]');
  } catch {
    throw new Error('Paired phone records are not valid JSON.');
  }
  if (
    !Array.isArray(devices) ||
    !devices.every(
      (device) =>
        uuid(device?.id) &&
        Number.isSafeInteger(device.pairedAt) &&
        typeof device.hash === 'string' &&
        /^[a-f0-9]{64}$/.test(device.hash),
    )
  )
    throw new Error('Invalid paired phone records.');
  if (notificationProvider === undefined) {
    try {
      notificationProvider = createAPNsProvider(apnsConfiguration());
    } catch {
      notificationProvider = null;
    }
  }
  const notificationFile = join(directory, 'notifications.json');
  const notifications = createPhoneNotifications({
    saved: await privateFile(notificationFile),
    persist: (value) => save(notificationFile, value),
    isPaired: (id) => devices.some((device) => device.id === id),
    provider: notificationProvider,
    secrets: [authToken],
  });
  let code = null;
  let pending = null;
  let expiresAt = 0;
  let attempts = 0;
  let timer;

  const name = 'Nod-' + createHash('sha256').update(leaf).digest('hex').slice(0, 16);
  let stopAdvertising;
  let stopped = Promise.resolve();

  function updateDiscovery() {
    if (!advertise) return;
    if (server.listening && (code || pending || devices.length)) {
      stopAdvertising ??= advertise(name, port, Boolean(code));
      stopAdvertising.setPairing?.(Boolean(code));
    } else if (stopAdvertising) {
      stopped = stopAdvertising();
      stopAdvertising = undefined;
    }
  }

  function onChange() {
    updateDiscovery();
    notify();
  }

  function reset() {
    clearTimeout(timer);
    code = null;
    pending = null;
    expiresAt = 0;
    onChange();
  }

  let autoRefresh = false;
  function armDeadline() {
    clearTimeout(timer);
    expiresAt = Date.now() + 120000;
    timer = setTimeout(expire, 120000).unref();
  }

  function issueCode() {
    const previous = code;
    do code = String(randomInt(100000, 1000000));
    while (code === previous || code === '583142');
    attempts = 0;
    pending = null;
    armDeadline();
    onChange();
  }

  function expire() {
    if (!expiresAt || Date.now() < expiresAt) return;
    if (autoRefresh) issueCode();
    else reset();
  }

  function snapshot() {
    expire();
    return {
      port,
      label: name.slice(-4).toUpperCase(),
      code,
      expiresAt,
      pending: pending && { id: pending.id, comparison: pending.comparison },
      devices: devices.map(({ id, pairedAt, scope }) => ({
        id,
        pairedAt,
        workspace: workspaceAccess(scope),
      })),
    };
  }

  function replaceDevices(next) {
    save(deviceFile, JSON.stringify(next));
    devices = next;
  }

  const paired = (hash) =>
    hash && devices.some((device) => timingSafeEqual(Buffer.from(device.hash), Buffer.from(hash)));

  const sessions = new Map();
  function revokeWeb(id) {
    const entry = sessions.get(id);
    if (!entry) return;
    sessions.delete(id);
    clearTimeout(entry.timer);
    entry.controller.abort();
  }

  function revoke(id) {
    if (devices.some((device) => device.id === id)) {
      replaceDevices(devices.filter((device) => device.id !== id));
      revokeWeb(id);
      notifications.revoke(id);
      onChange();
    }
    return snapshot();
  }

  function issueSession({ id, scope }, host) {
    revokeWeb(id);
    const session = randomBytes(32).toString('base64url');
    const lifetime = 8 * 60 * 60 * 1000;
    sessions.set(id, {
      hash: tokenHash(session),
      writableInstructions: scope === 'web-v2',
      host,
      expires: Date.now() + lifetime,
      timer: setTimeout(() => revokeWeb(id), lifetime).unref(),
      controller: new AbortController(),
    });
    return { session };
  }

  async function handle(request, response) {
    const { method, url, headers } = request;
    function send(status, value = {}) {
      request.resume();
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(JSON.stringify(value));
    }
    if (!headers.authorization && headers.cookie) {
      const cookies = headers.cookie
        .split(/;\s*/)
        .filter((part) => part.startsWith('__Host-nod-mobile='));
      const hash = cookies.length === 1 && tokenHash(cookies[0].slice('__Host-nod-mobile='.length));
      const session = hash && [...sessions.values()].find((entry) => entry.hash === hash);
      if (!session || session.host !== headers.host || Date.now() >= session.expires)
        return send(401);
      return servePhoneWeb({
        request,
        response,
        send,
        engineOrigin,
        authToken,
        readBody,
        uuid,
        session,
      });
    }
    if (headers.origin !== undefined) return send(403);
    if (method === 'POST' && url === '/pair/request') {
      const body = await readBody(request, 1024);
      expire();
      if (!code) return send(attempts >= 5 ? 429 : 401);
      const hash = tokenHash(body?.token);
      if (
        !hash ||
        Object.keys(body).length !== 2 ||
        typeof body.code !== 'string' ||
        !/^\d{6}$/.test(body.code)
      )
        return send(400);
      if (!timingSafeEqual(Buffer.from(code), Buffer.from(body.code))) {
        if (++attempts >= 5) reset();
        return send(attempts >= 5 ? 429 : 401);
      }
      if (paired(hash)) return send(409);
      const digest = createHash('sha256').update(leaf).update(body.token).digest('hex');
      pending = {
        id: randomUUID(),
        hash,
        comparison: digest.slice(0, 16).toUpperCase().match(/.{4}/g).join(' '),
      };
      code = null;
      armDeadline();
      onChange();
      return send(202, { pending: true });
    }
    const hash = tokenHash(/^Bearer ([\w-]{43})$/i.exec(headers.authorization)?.[1]);
    if (method === 'GET' && url === '/pair/status') {
      expire();
      if (pending && pending.hash === hash) return send(202, { pending: true });
      return paired(hash) ? send(200, { paired: true, computerName }) : send(401);
    }
    if (!paired(hash)) return send(401);
    if (url === '/pair/notifications') {
      if (headers.origin || headers['sec-fetch-site']) return send(403);
      const device = devices.find((item) => item.hash === hash);
      if (method === 'DELETE') {
        if (headers['transfer-encoding'] || Number(headers['content-length'] ?? 0) !== 0)
          return send(400);
        notifications.revoke(device.id);
        return send(200);
      }
      if (method !== 'PUT') return send(405);
      const input = await readBody(request, 2048);
      if (!paired(hash)) return send(401);
      const { status, ...result } = notifications.register(device.id, input);
      return send(status, result);
    }
    if (method === 'POST' && url === '/pair/unpair') {
      if (headers['transfer-encoding'] || Number(headers['content-length'] ?? 0) !== 0)
        return send(400);
      revoke(devices.find((item) => item.hash === hash).id);
      return send(200);
    }
    if (method === 'POST' && (url === '/pair/web-session' || url === '/api/bots')) {
      const device = devices.find((item) => item.hash === hash);
      if (!workspaceAccess(device.scope))
        return send(403, { error: 'Pair again on the Mac to grant workspace access.' });
      if (!headers.host || headers['sec-fetch-site']) return send(403);
      if (url === '/pair/web-session') return send(200, issueSession(device, headers.host));
    }
    const path = route(method, url);
    if (!path) return send(404);
    const upstream = { 'x-nod-desktop-token': authToken };
    let body;
    if (method === 'POST') {
      if (path === '/api/bots') {
        const input = await readBody(request, 1024);
        if (typeof input?.name !== 'string') return send(400);
        const { avatar } = input;
        if (Object.keys(input).some((key) => key !== 'name' && key !== 'avatar')) return send(400);
        if (avatar !== undefined && (typeof avatar !== 'string' || !clayAvatar.test(avatar)))
          return send(400);
        const name = input.name.replace(/\s+/gu, ' ').trim();
        if (name.length > 24 || !/[\p{L}\p{N}\p{P}\p{S}]/u.test(name) || /\p{Cc}/u.test(name))
          return send(400);
        body = JSON.stringify({ name, avatar });
      } else {
        const input = await readBody(request, 640 * 1024);
        if (!input || !validMessage(input)) return send(400);
        body = JSON.stringify(input);
      }
      if (!paired(hash)) return send(401);
      upstream['Content-Type'] = 'application/json';
      upstream['x-nod-phone'] = '1';
    }
    const result = await fetch(engineOrigin + path, {
      method,
      headers: upstream,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(18000),
    });
    if (!result.ok) {
      await result.body?.cancel();
      return send(result.status >= 400 ? result.status : 502);
    }
    const data = await result.json();
    if (path === '/api/bots' && !uuid(data?.id)) return send(502);
    return paired(hash) ? send(result.status, project(method, path, data)) : send(401);
  }

  const server = createServer(
    {
      cert: identity,
      key: identity,
      minVersion: 'TLSv1.2',
      handshakeTimeout: 10000,
      requestTimeout: 15000,
      headersTimeout: 10000,
    },
    (request, response) => {
      handle(request, response).catch(() => {
        if (response.headersSent) return response.destroy();
        response.writeHead(502, { 'Cache-Control': 'no-store' });
        response.end('{}');
      });
    },
  );
  const connections = new Set();
  server.maxConnections = 32;
  server.on('connection', (socket) => {
    const address = socket.remoteAddress;
    if (!address || !privateNetworks.check(address, isIPv6(address) ? 'ipv6' : 'ipv4'))
      return socket.destroy();
    connections.add(socket);
    socket.once('close', () => connections.delete(socket));
  });
  server.listen(port, host);
  await once(server, 'listening');
  port = server.address().port;
  updateDiscovery();

  return {
    snapshot,
    notifyAssistantReply: notifications.notifyAssistantReply,
    cancelPairing: reset,
    startPairing(refresh = false) {
      autoRefresh = refresh;
      issueCode();
      return snapshot();
    },
    approve(id) {
      expire();
      if (pending && pending.id === id) {
        replaceDevices([
          ...devices,
          { id, pairedAt: Date.now(), hash: pending.hash, scope: 'web-v2' },
        ]);
        reset();
      }
      return snapshot();
    },
    reject(id) {
      if (pending && pending.id === id) reset();
      return snapshot();
    },
    revoke,
    async close() {
      if (!server.listening) return;
      const closed = once(server, 'close');
      server.close();
      notifications.close();
      for (const id of sessions.keys()) revokeWeb(id);
      for (const socket of connections) socket.destroy();
      if (expiresAt) reset();
      updateDiscovery();
      await Promise.all([closed, stopped]);
    },
  };
}
