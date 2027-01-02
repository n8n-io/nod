import { pipeline } from 'node:stream/promises';
import { eventStream, projectWeb } from './phone-web-data.mjs';

const reads = new Map([
  ...[
    'session',
    'state',
    'configuration',
    'tasks',
    'tasks/:id',
    'schedules',
    'preferences',
    'apps',
    'apps/catalog',
    'channels',
    'channel-settings',
    'models',
    'artifacts/:id',
    'artifacts/:id/versions',
    'artifacts/:id/metadata',
  ].map((name) => [name, []]),
  ['events', ['account']],
  ['messages', ['threadId', 'before', 'beforeId']],
  ['messages/search', ['q', 'botId']],
  ['messages/around/:id', ['botId', 'limit']],
  ['bots/:id/messages', ['before', 'beforeId']],
  ['artifacts', ['q', 'sort', 'type', 'before']],
  ['schedule-runs', ['scheduleId', 'limit', 'cursor']],
]);
const writes = new Map([
  [
    'POST messages',
    'text displayText attachmentIds replyToMessageId replyQuote seenMessageId botId mentions clientMessageId threadId chatClearedAt questionAnswer cardChoice',
  ],
  ['POST interactions/:id/select', 'optionIds'],
  ['POST interactions/:id/dismiss', ''],
  ['POST messages/:id/dismiss', ''],
  ['POST uploads/renew', 'ids'],
  ['POST thread/stop', 'botId'],
  ['POST tasks/:id/stop', ''],
  ['PATCH tasks/:id', 'title'],
  ['PATCH bots/:id', 'name avatar instructions'],
  ['DELETE bots/:id', ''],
  ['PATCH preferences', 'locale hourCycle'],
  ['PATCH account', 'theme'],
]);
const appPolicy =
  "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; worker-src 'self' blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

function route(method, url, uuid) {
  const [path, query] = url.split(/\?(.*)/s);
  if (!/^\/[\w./-]*$/.test(path) || path.includes('..') || path.includes('//')) return;
  const normalized = path
    .split('/')
    .map((part) => (uuid(part) ? ':id' : part))
    .join('/');
  if (method === 'GET' && !path.startsWith('/api/')) {
    if (
      /^\/(?:index\.html|bot\/:id|tasks|artifacts|library|apps|channels|settings(?:\/[a-z-]+)?)?\/?$/.test(
        normalized,
      )
    )
      return { name: 'page', path: '/' };
    if (
      /^\/(?:(?:assets|fonts|logos)\/[\w./-]+\.(?:css|js|woff2|png|svg|webp|jpg)|theme-init\.js|favicon\.ico|(?:favicon|apple-touch-icon|nod-character|nod-logo)\.png)$/.test(
        path,
      )
    )
      return { name: 'asset', path };
    return;
  }
  if (!path.startsWith('/api/')) return;
  const name = normalized.slice(5);
  if (method !== 'GET') {
    if (query !== undefined) return;
    if (name === 'uploads' && method === 'POST') return { name, path };
    const keys = writes.get(`${method} ${name}`);
    if (keys !== undefined) return { name, path, keys: keys.split(' ').filter(Boolean) };
    return;
  }
  if (
    query === undefined &&
    (/^apps\/catalog\/[\w-]+\/icon$/.test(name) || name === 'apps/:id/icon')
  )
    return { name: 'icon', path };
  const allowed = reads.get(name);
  if (!allowed) return;
  const params = new URLSearchParams(query);
  for (const [key, value] of params) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1 || value.length > 1500) return;
    if (['account', 'threadId', 'botId', 'scheduleId', 'beforeId'].includes(key) && !uuid(value))
      return;
  }
  return { name, path: params.size ? `${path}?${params}` : path };
}

export const clayAvatar =
  /^clay:(drop|ball|ghost|heart|flower|planet|crystal|pencil|fox|cat|dog|owl|frog|penguin|duck):(pink|tangerine|butter|leaf|mint|sky|iris|ink)$/;

function validWrite({ name, keys }, input, uuid) {
  if (!input || !Object.keys(input).every((key) => keys.includes(key))) return false;
  if (name === 'bots/:id') {
    const { name: label, avatar, instructions } = input;
    if (
      instructions !== undefined &&
      (typeof instructions !== 'string' || instructions.trim().length > 2000)
    )
      return false;
    if (avatar !== undefined && (typeof avatar !== 'string' || !clayAvatar.test(avatar)))
      return false;
    if (label === undefined) return avatar !== undefined || instructions !== undefined;
    return (
      typeof label === 'string' &&
      label.length <= 24 &&
      /[\p{L}\p{N}\p{P}\p{S}]/u.test(label) &&
      !/\p{Cc}/u.test(label)
    );
  }
  const ids = (values) => Array.isArray(values) && values.length <= 100 && values.every(uuid);
  const choices = (values) => ids(values) && values.length >= 1 && values.length <= 6;
  if (name === 'interactions/:id/select') return choices(input.optionIds);
  if (name === 'uploads/renew') return ids(input.ids);
  if (name === 'tasks/:id')
    return typeof input.title === 'string' && input.title.trim() && input.title.length <= 160;
  if (name === 'preferences') {
    const fields = Object.keys(input);
    if (!fields.length) return false;
    return fields.every((field) => {
      const value = input[field];
      switch (field) {
        case 'locale':
          return value === null || (typeof value === 'string' && /^en-[A-Z]{2}$/.test(value));
        case 'hourCycle':
          return ['auto', 'h12', 'h23'].includes(value);
        default:
          return false;
      }
    });
  }
  if (name === 'account') return ['light', 'dark', 'system'].includes(input.theme);
  if (input.botId !== undefined && !uuid(input.botId)) return false;
  if (name !== 'messages') return true;
  const { text, attachmentIds = [], replyToMessageId, threadId, questionAnswer } = input;
  if (
    !uuid(input.clientMessageId) ||
    typeof text !== 'string' ||
    text.length > 100000 ||
    text.trimStart().startsWith('/') ||
    !ids(attachmentIds) ||
    (!text.trim() && !attachmentIds.length)
  )
    return false;
  if (threadId === undefined ? !uuid(replyToMessageId) : !uuid(threadId)) return false;
  if (replyToMessageId !== undefined && !uuid(replyToMessageId)) return false;
  if (
    input.cardChoice !== undefined &&
    (input.cardChoice !== true ||
      !replyToMessageId ||
      questionAnswer !== undefined ||
      attachmentIds.length)
  )
    return false;
  if (questionAnswer !== undefined) {
    if (
      !uuid(replyToMessageId) ||
      !questionAnswer ||
      !Object.keys(questionAnswer).every((key) => ['custom', 'choiceIds'].includes(key))
    )
      return false;
    if (questionAnswer.custom !== undefined && questionAnswer.custom !== true) return false;
    if (
      questionAnswer.choiceIds === undefined
        ? !questionAnswer.custom
        : !choices(questionAnswer.choiceIds)
    )
      return false;
  }
  return true;
}

function fileHeaders(result, response) {
  const type = result.headers.get('content-type')?.toLowerCase() ?? '';
  const inline =
    /^(?:image\/(?:png|jpeg|webp|gif|avif|bmp|svg\+xml)|audio\/(?:mpeg|wav|x-wav|webm|ogg|mp4|aac|flac)|video\/(?:mp4|webm|ogg)|application\/pdf)$/.test(
      type,
    );
  response.setHeader('Content-Type', inline ? type : 'application/octet-stream');
  response.setHeader('Content-Disposition', inline ? 'inline' : 'attachment');
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; sandbox; frame-ancestors 'self'",
  );
  for (const key of ['content-range', 'accept-ranges', 'content-length']) {
    const value = result.headers.get(key);
    if (value && !result.headers.has('content-encoding')) response.setHeader(key, value);
  }
}

export async function servePhoneWeb({
  request,
  response,
  send,
  engineOrigin,
  authToken,
  readBody,
  uuid,
  session,
}) {
  const { headers, method, url } = request;
  const origin = `https://${session.host}`;
  const site = headers['sec-fetch-site'];
  if ((headers.origin !== undefined || method !== 'GET') && headers.origin !== origin)
    return send(403);
  if (site && site !== 'same-origin' && !(method === 'GET' && site === 'none')) return send(403);
  const target = route(method, url, uuid);
  if (!target) return send(404, { error: 'Use Nod on the Mac for this action.' });
  const { name, path } = target;
  if (name === 'preferences') response.setHeader('X-Nod-Preferences', 'format-v2');
  const upstream = { 'accept-encoding': 'identity' };
  if (path.startsWith('/api/')) {
    upstream['x-nod-desktop-token'] = authToken;
    upstream['x-nod-phone'] = '1';
  }
  const closed = new AbortController();
  const cancel = () => response.destroy();
  session.controller.signal.addEventListener('abort', cancel, { once: true });
  response.once('close', () => {
    session.controller.signal.removeEventListener('abort', cancel);
    closed.abort();
  });
  let body;
  let editingInstructions = false;
  if (name === 'uploads') {
    const type = headers['content-type'];
    if (!/^multipart\/form-data;\s*boundary=[\w-]{1,70}$/i.test(type)) return send(400);
    const size = Number(headers['content-length']);
    if (!Number.isSafeInteger(size) || size <= 0 || size > 91 * 1024 * 1024) return send(413);
    upstream['content-type'] = type;
    upstream['content-length'] = String(size);
    body = request;
  } else if (method === 'DELETE') {
    if (!session.writableInstructions)
      return send(403, { error: 'Pair again on the Mac to remove nods.' });
  } else if (target.keys) {
    const input = await readBody(request, 640 * 1024);
    if (!validWrite(target, input, uuid))
      return send(400, {
        error: 'Unsupported input. Use Nod on the Mac for approvals and verification.',
      });
    editingInstructions = name === 'bots/:id' && input.instructions !== undefined;
    if (editingInstructions && !session.writableInstructions)
      return send(403, { error: 'Pair again on the Mac to edit saved agent instructions.' });
    upstream['content-type'] = 'application/json';
    body = JSON.stringify(input);
  }
  if (name === 'artifacts/:id' && /^bytes=\d*-\d*$/.test(headers.range))
    upstream.range = headers.range;
  const signals = [closed.signal, session.controller.signal];
  if (name !== 'events')
    signals.push(
      AbortSignal.timeout(name === 'uploads' || name === 'artifacts/:id' ? 120000 : 30000),
    );
  const signal = AbortSignal.any(signals);
  signal.throwIfAborted();
  const result = await fetch(engineOrigin + path, {
    method,
    headers: upstream,
    body,
    duplex: 'half',
    redirect: 'error',
    signal,
  });
  if (!result.ok) {
    const failure = { error: 'Nod on the Mac returned HTTP ' + result.status + '.' };
    if (result.status < 500 && result.headers.get('content-type')?.startsWith('application/json')) {
      const reason = await result.json().catch(() => null);
      if (
        /^(?:interaction_(?:closed|expired|not_found|invalid_option)|question_(?:not_found|unavailable)|model_required|message_too_long)$/.test(
          reason?.code,
        )
      )
        failure.code = reason.code;
      if (failure.code && typeof reason.error === 'string' && !reason.error.includes(authToken))
        failure.error = reason.error.slice(0, 500);
    } else await result.body?.cancel();
    return send(result.status, failure);
  }
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const type = result.headers.get('content-type') ?? '';
  if (name === 'icon' || name === 'artifacts/:id') fileHeaders(result, response);
  else if (name === 'page' || name === 'asset') {
    if (name === 'page' ? !type.startsWith('text/html') : type.startsWith('text/html')) {
      await result.body?.cancel();
      return send(404);
    }
    response.setHeader('Content-Security-Policy', appPolicy);
    response.setHeader('Content-Type', type);
  } else if (name === 'events') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.flushHeaders();
    return pipeline(result.body, eventStream(authToken), response, { signal });
  } else {
    const data = projectWeb(name, await result.text(), authToken, editingInstructions);
    signal.throwIfAborted();
    if (name === 'state' && session.writableInstructions)
      response.setHeader('X-Nod-Agent-Instructions', 'writable');
    return send(result.status, data);
  }
  response.writeHead(result.status);
  return pipeline(result.body, response, { signal });
}
