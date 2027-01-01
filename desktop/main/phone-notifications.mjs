import { createHash, createPrivateKey, randomUUID, sign } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { connect } from 'node:http2';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assistantNotificationPreview } from './notifications.mjs';

const environments = new Set(['sandbox', 'production']);
const tokenValid = (value) =>
  typeof value === 'string' && /^[a-f0-9]{32,512}$/.test(value) && value.length % 2 === 0;
const identifier = (value) => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,160}$/.test(value);
const uuid = (value) =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const lifetime = 30 * 86400_000;
const reasons = new Set([
  'BadCollapseId',
  'BadExpirationDate',
  'BadMessageId',
  'BadPriority',
  'DuplicateHeaders',
  'IdleTimeout',
  'InvalidPushType',
  'MissingDeviceToken',
  'MissingTopic',
  'PayloadEmpty',
  'BadCertificate',
  'BadCertificateEnvironment',
  'Forbidden',
  'MissingProviderToken',
  'BadPath',
  'MethodNotAllowed',
  'Shutdown',
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
  'Unregistered',
  'ExpiredProviderToken',
  'InvalidProviderToken',
  'TooManyProviderTokenUpdates',
  'TooManyRequests',
  'ServiceUnavailable',
  'InternalServerError',
  'TopicDisallowed',
  'BadTopic',
  'PayloadTooLarge',
]);

export function apnsConfiguration(env = process.env) {
  const values = [
    env.NOD_APNS_KEY_PATH,
    env.NOD_APNS_KEY_ID,
    env.NOD_APNS_TEAM_ID,
    env.NOD_APNS_TOPIC,
    env.NOD_APNS_ENVIRONMENT,
  ];
  if (values.every((value) => !value)) return null;
  const [keyPath, keyId, teamId, topic, environment] = values;
  if (
    !keyPath ||
    !isAbsolute(keyPath) ||
    !/^[A-Z0-9]{10}$/.test(keyId ?? '') ||
    !/^[A-Z0-9]{10}$/.test(teamId ?? '') ||
    !/^[A-Za-z0-9.-]{3,200}$/.test(topic ?? '') ||
    !environments.has(environment)
  )
    throw new Error(
      'APNs configuration requires an absolute key path, key ID, team ID, topic and environment.',
    );
  return { keyPath, keyId, teamId, topic, environment };
}

export function createAPNsProvider(
  config,
  { transport = connect, readKey, now = Date.now, timeoutMs = 10_000 } = {},
) {
  if (!config) return null;
  let signingKey;
  let cached;
  let pendingKey;
  async function authorization() {
    if (!signingKey) {
      pendingKey ??= (async () => {
        if (readKey) return createPrivateKey(await readKey());
        const file = await open(
          config.keyPath,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const info = await file.stat();
          if (
            !info.isFile() ||
            info.nlink !== 1 ||
            info.size > 16_384 ||
            (process.platform !== 'win32' && info.mode & 0o077)
          )
            throw new Error('APNs signing key must be a private, regular file.');
          return createPrivateKey(await file.readFile());
        } finally {
          await file.close();
        }
      })();
      try {
        signingKey = await pendingKey;
      } finally {
        pendingKey = undefined;
      }
      if (
        signingKey.asymmetricKeyType !== 'ec' ||
        signingKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
      ) {
        signingKey = undefined;
        throw new Error('APNs signing key must use P-256.');
      }
    }
    const seconds = Math.floor(now() / 1000);
    if (!cached || seconds - cached.at >= 3000 || seconds < cached.at) {
      const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const input = `${encode({ alg: 'ES256', kid: config.keyId })}.${encode({ iss: config.teamId, iat: seconds })}`;
      cached = {
        at: seconds,
        value: `${input}.${sign('sha256', Buffer.from(input), { key: signingKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`,
      };
    }
    return cached.value;
  }
  return {
    topic: config.topic,
    environment: config.environment,
    async send(registration, payload, collapseId) {
      if (
        registration.topic !== config.topic ||
        registration.environment !== config.environment ||
        !tokenValid(registration.token)
      )
        return { status: 400, reason: 'RegistrationMismatch' };
      const body = JSON.stringify(payload);
      if (Buffer.byteLength(body) > 4096) return { status: 413, reason: 'PayloadTooLarge' };
      let jwt;
      try {
        jwt = await authorization();
      } catch {
        return { status: 0, reason: 'SigningKeyUnavailable' };
      }
      return new Promise((resolve) => {
        let session;
        let stream;
        let timer;
        let finished = false;
        function finish(result) {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          stream?.close();
          session?.destroy();
          resolve(result);
        }
        try {
          session = transport(
            config.environment === 'sandbox'
              ? 'https://api.sandbox.push.apple.com'
              : 'https://api.push.apple.com',
          );
          session.on('error', () => finish({ status: 0, reason: 'TransportFailure' }));
          session.on('close', () => finish({ status: 0, reason: 'TransportClosed' }));
          timer = setTimeout(() => finish({ status: 0, reason: 'Timeout' }), timeoutMs);
          stream = session.request({
            ':method': 'POST',
            ':path': `/3/device/${registration.token}`,
            authorization: `bearer ${jwt}`,
            'apns-topic': config.topic,
            'apns-push-type': 'alert',
            'apns-priority': '5',
            'apns-expiration': '0',
            'apns-collapse-id': collapseId,
            'apns-id': randomUUID(),
            'content-type': 'application/json',
          });
          let status = 0;
          let response = '';
          stream.on('response', (headers) => {
            status = Number(headers[':status']);
          });
          stream.setEncoding('utf8');
          stream.on('data', (chunk) => {
            response += chunk;
            if (response.length > 4096) finish({ status: 0, reason: 'InvalidResponse' });
          });
          stream.on('error', () => finish({ status: 0, reason: 'TransportFailure' }));
          stream.on('end', () => {
            let reason;
            try {
              reason = JSON.parse(response).reason;
            } catch {}
            finish({
              status,
              reason: status === 200 ? 'Accepted' : reasons.has(reason) ? reason : 'Rejected',
            });
          });
          stream.end(body);
        } catch {
          finish({ status: 0, reason: 'TransportFailure' });
        }
      });
    },
  };
}

export function directReplyPayload(event, registration, secrets = []) {
  const previews = registration.previews === true;
  const preview = previews
    ? {
        title:
          Array.from(assistantNotificationPreview({ text: event.botName }, secrets))
            .slice(0, 100)
            .join('') || 'Nod',
        body: assistantNotificationPreview({ text: event.text }, secrets),
      }
    : undefined;
  return {
    aps: {
      alert: {
        title: 'Nod',
        body: 'You have a new reply. Open Nod to read it.',
      },
      sound: 'default',
      'mutable-content': 1,
      'interruption-level': 'active',
      category: 'NOD_DIRECT_CHAT',
      'thread-id': digest(`${registration.scopeId}:${event.threadId}:${event.chatId}`),
    },
    nod: {
      version: 1,
      kind: 'direct_chat_reply',
      scopeId: registration.scopeId,
      threadId: event.threadId,
      chatId: event.chatId,
      messageId: event.messageId,
      previews,
      ...(preview ? { preview } : {}),
    },
  };
}

export function createPhoneNotifications({
  saved,
  persist,
  isPaired,
  provider,
  now = Date.now,
  secrets = [],
}) {
  let records = saved ? JSON.parse(saved) : [];
  if (
    !Array.isArray(records) ||
    records.length > 1000 ||
    !records.every(
      (item) =>
        uuid(item?.deviceId) &&
        validRegistration(item) &&
        Number.isFinite(item.expiresAt) &&
        Number.isFinite(item.since) &&
        Array.isArray(item.attempts) &&
        item.attempts.length <= 256 &&
        item.attempts.every(
          (entry) => /^[a-f0-9]{64}$/.test(entry?.id) && Number.isFinite(entry.at),
        ),
    )
  )
    throw new Error('Invalid phone notification registrations.');
  records = records.filter((record) => isPaired(record.deviceId) && record.expiresAt > now());
  let pausedUntil = 0;
  let closed = false;
  let queued = 0;
  let delivery = Promise.resolve();
  function commit(next) {
    persist(JSON.stringify(next));
    records = next;
  }
  function revoke(deviceId) {
    commit(records.filter((record) => record.deviceId !== deviceId));
  }
  function register(deviceId, input) {
    if (closed || !isPaired(deviceId)) return { status: 401 };
    if (
      !validRegistration(input) ||
      Object.keys(input).some(
        (key) => !['token', 'topic', 'environment', 'scopeId', 'previews'].includes(key),
      )
    )
      return { status: 400, error: 'Invalid notification registration.' };
    if (!provider)
      return { status: 503, error: 'APNs delivery is not configured on this computer.' };
    if (input.topic !== provider.topic || input.environment !== provider.environment)
      return { status: 409, error: 'The app and APNs provider topic or environment do not match.' };
    const previous = records.find((record) => record.deviceId === deviceId);
    const record = {
      ...input,
      deviceId,
      since:
        previous?.scopeId === input.scopeId && previous.expiresAt > now() ? previous.since : now(),
      expiresAt: now() + lifetime,
      attempts: previous?.attempts ?? [],
    };
    commit([
      ...records.filter((record) => record.deviceId !== deviceId && record.token !== input.token),
      record,
    ]);
    return { status: 200, expiresAt: record.expiresAt };
  }
  async function deliver(event) {
    const timestamp = Date.parse(event?.createdAt);
    if (
      closed ||
      !provider ||
      now() < pausedUntil ||
      event?.kind !== 'direct_chat_reply' ||
      event.source !== 'direct_user_reply' ||
      event.completed !== true ||
      event.role !== 'assistant' ||
      !uuid(event.threadId) ||
      !(event.chatId === 'main' || uuid(event.chatId)) ||
      !uuid(event.messageId) ||
      !Number.isFinite(timestamp) ||
      timestamp < now() - 120_000 ||
      timestamp > now() + 5000 ||
      typeof event.text !== 'string' ||
      event.text.length > 100_000 ||
      !event.text.trim() ||
      typeof event.botName !== 'string' ||
      event.botName.length > 500
    )
      return { accepted: 0 };
    let accepted = 0;
    const id = digest(`${event.threadId}:${event.chatId}:${event.messageId}`);
    const deviceIds = records.map((record) => record.deviceId);
    for (const deviceId of deviceIds) {
      const record = records.find((candidate) => candidate.deviceId === deviceId);
      if (
        !record ||
        closed ||
        now() < pausedUntil ||
        !isPaired(deviceId) ||
        record.expiresAt <= now() ||
        timestamp < record.since ||
        timestamp < now() - 120_000 ||
        record.attempts.some((entry) => entry.id === id)
      )
        continue;
      const recent = record.attempts.filter((entry) => entry.at > now() - 120_000);
      if (recent.length >= 256) continue;
      record.attempts = [...recent, { id, at: now() }];
      commit([...records]);
      try {
        if (closed || !isPaired(record.deviceId) || !records.includes(record)) continue;
        const result = await provider.send(record, directReplyPayload(event, record, secrets), id);
        if (result.status === 200) accepted++;
        if (
          (result.status === 410 ||
            ['BadDeviceToken', 'DeviceTokenNotForTopic'].includes(result.reason)) &&
          records.includes(record)
        )
          revoke(record.deviceId);
        if (result.status === 429 || result.status >= 500 || result.status === 0)
          pausedUntil = now() + 60_000;
        if (result.status === 403 || result.reason === 'SigningKeyUnavailable')
          pausedUntil = now() + 600_000;
      } catch {
        pausedUntil = now() + 60_000;
      }
    }
    return { accepted };
  }
  function notifyAssistantReply(event) {
    if (closed || queued >= 32) return Promise.resolve({ accepted: 0 });
    queued++;
    const result = delivery.then(() => deliver(event));
    delivery = result.catch(() => {});
    return result.finally(() => {
      queued--;
    });
  }
  return {
    register,
    revoke,
    notifyAssistantReply,
    close() {
      closed = true;
    },
  };
}

function validRegistration(input) {
  return (
    input &&
    tokenValid(input.token) &&
    environments.has(input.environment) &&
    typeof input.topic === 'string' &&
    /^[A-Za-z0-9.-]{3,200}$/.test(input.topic) &&
    identifier(input.scopeId) &&
    typeof input.previews === 'boolean'
  );
}

export function watchPhoneReplies({
  request,
  onReply,
  retryMs = 1000,
  maxRetryMs = 60_000,
  now = Date.now,
}) {
  const controller = new AbortController();
  const seen = new Map();
  const startedAt = now();
  let backoff = retryMs;
  async function subscribe() {
    while (!controller.signal.aborted) {
      let reader;
      try {
        const response = await request('/api/events', {
          signal: controller.signal,
          redirect: 'error',
        });
        if ([401, 403, 404].includes(response.status)) {
          await response.body?.cancel();
          return;
        }
        if (
          !response.ok ||
          !response.body ||
          !response.headers.get('content-type')?.startsWith('text/event-stream')
        ) {
          await response.body?.cancel();
          throw new Error('Phone notification events are unavailable.');
        }
        reader = response.body.getReader();
        let buffer = '';
        const decoder = new TextDecoder();
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          buffer = buffer.replaceAll('\r\n', '\n');
          if (buffer.length > 256 * 1024) throw new Error('Phone notification event is too large.');
          let end;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const data = frame
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trimStart())
              .join('\n');
            if (!data) continue;
            let event;
            try {
              event = JSON.parse(data);
            } catch {
              continue;
            }
            const createdAt = Date.parse(event?.createdAt);
            if (
              event?.type !== 'direct_chat_reply' ||
              event.kind !== 'direct_chat_reply' ||
              event.source !== 'direct_user_reply' ||
              event.completed !== true ||
              event.role !== 'assistant' ||
              !uuid(event.threadId) ||
              !uuid(event.messageId) ||
              !(event.botId === null || uuid(event.botId)) ||
              event.chatId !== (event.botId ?? 'main') ||
              typeof event.text !== 'string' ||
              !event.text.trim() ||
              event.text.length > 100_000 ||
              typeof event.botName !== 'string' ||
              event.botName.length > 100 ||
              !Number.isFinite(createdAt) ||
              createdAt < startedAt ||
              createdAt < now() - 120_000 ||
              createdAt > now() + 5000
            )
              continue;
            const id = `${event.threadId}:${event.chatId}:${event.messageId}`;
            if (seen.has(id)) continue;
            for (const [key, at] of seen) if (at < now() - 120_000) seen.delete(key);
            if (seen.size >= 4096) continue;
            seen.set(id, createdAt);
            backoff = retryMs;
            if (!controller.signal.aborted) await onReply(event);
          }
        }
      } catch {
      } finally {
        await reader?.cancel().catch(() => {});
      }
      if (!controller.signal.aborted) {
        await delay(backoff, undefined, { signal: controller.signal }).catch(() => {});
        backoff = Math.min(maxRetryMs, Math.max(retryMs, backoff * 2));
      }
    }
  }
  return { close: () => controller.abort(), done: subscribe() };
}
