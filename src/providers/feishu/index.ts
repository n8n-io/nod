import {
  createLarkChannel,
  LarkChannelError,
  type LarkChannelOptions,
  type NormalizedMessage,
  type RejectEvent,
} from '@larksuite/channel';
import { feishuAppId, feishuDomains, feishuOpenId } from '../../ports/channel-settings.ts';
import type {
  InboundMessage,
  MessagingAttachment,
  MessagingChannel,
  MessagingTransport,
} from '../../ports/messaging.ts';
import { feishuText } from '../chat-sdk/format.ts';

export type FeishuChannel = {
  on(event: 'message', handler: (message: NormalizedMessage) => void): () => void;
  on(event: 'reject', handler: (event: RejectEvent) => void): () => void;
  on(event: 'reconnecting' | 'reconnected', handler: () => void): () => void;
  on(event: 'error', handler: (error: Error) => void): () => void;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  send(
    to: string,
    input: { markdown: string } | { text: string },
    options?: { replyTo?: string },
  ): Promise<{ messageId: string; chunkIds?: string[] }>;
};

export type FeishuDrop = {
  reason: 'group' | 'other_sender' | 'bot' | 'invalid';
  suppressed: number;
};

const silent = { debug() {}, info() {}, warn() {}, error() {}, trace() {} };
const identifiers = /\b(?:ou|oc|om|on|cli|omt)_[A-Za-z0-9_-]+/g;
const resourceMarkers = /!\[[^\]]*\]\([^)\s]*\)|<(?:file|audio|video|sticker)\b[^>]*\/>/g;

export function feishuOrigin(domain: string | undefined) {
  return domain === 'lark' ? 'https://open.larksuite.com' : 'https://open.feishu.cn';
}

export function feishuChannelOptions(configuration: {
  appId: string;
  appSecret: string;
  domain?: string;
  allowedOpenId?: string;
}): LarkChannelOptions {
  const { allowedOpenId } = configuration;
  return {
    appId: configuration.appId,
    appSecret: configuration.appSecret,
    domain: feishuOrigin(configuration.domain),
    logger: silent,
    source: 'nod',
    policy: {
      dmMode: allowedOpenId ? 'allowlist' : 'disabled',
      dmAllowlist: allowedOpenId ? [allowedOpenId] : [],
      groupAllowlist: [],
      requireMention: true,
      respondToMentionAll: false,
    },
    safety: {
      chatQueue: { enabled: false, mergeWhileBusy: false },
      batch: { text: { delayMs: 0, maxMessages: 1 } },
    },
    outbound: { retry: { maxAttempts: 1 }, ssrfGuard: true },
  };
}

export function feishuFailure(service: string, error: unknown, secrets: string[] = []) {
  const cause = (error as { cause?: unknown })?.cause ?? error;
  const response = (cause as { response?: { status?: unknown; data?: Record<string, unknown> } })
    ?.response;
  const data = response?.data ?? (cause as { data?: Record<string, unknown> })?.data;
  const status = typeof response?.status === 'number' ? response.status : undefined;
  const feishuCode = typeof data?.code === 'number' ? data.code : undefined;
  const reason = [data?.msg, data?.message, (error as Error)?.message].find(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  let text = [
    `${service} failed`,
    status ? `with HTTP ${status}` : '',
    error instanceof LarkChannelError ? `(${error.code})` : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (feishuCode !== undefined) text += `. Feishu error code: ${feishuCode}`;
  if (reason) text += `. ${reason.slice(0, 300)}`;
  for (const secret of secrets.filter(Boolean)) text = text.replaceAll(secret, '[redacted]');
  return new Error(`${text.replace(identifiers, '[id]')}.`.replace(/\.\.$/, '.'));
}

function configuration(environment: Record<string, string | undefined>) {
  const enabled = environment.FEISHU_ENABLED === 'true';
  const values = {
    appId: environment.FEISHU_APP_ID ?? '',
    appSecret: environment.FEISHU_APP_SECRET ?? '',
    allowedOpenId: environment.FEISHU_ALLOWED_OPEN_ID ?? '',
    domain: environment.FEISHU_DOMAIN || 'feishu',
  };
  const missing = [
    feishuAppId.test(values.appId) ? '' : 'FEISHU_APP_ID',
    values.appSecret ? '' : 'FEISHU_APP_SECRET',
    feishuOpenId.test(values.allowedOpenId) ? '' : 'FEISHU_ALLOWED_OPEN_ID',
    (feishuDomains as readonly string[]).includes(values.domain) ? '' : 'FEISHU_DOMAIN',
  ].filter(Boolean);
  return { enabled, values, missing };
}

function attachments(message: NormalizedMessage): MessagingAttachment[] {
  const unavailable = () => Promise.reject(new Error('Feishu files are not supported.'));
  if (message.resources.length)
    return message.resources.map((resource) => ({
      name: resource.fileName?.slice(0, 255) || resource.type,
      mimeType:
        resource.type === 'image'
          ? 'image/jpeg'
          : resource.type === 'audio'
            ? 'audio/ogg'
            : resource.type === 'video'
              ? 'video/mp4'
              : resource.type === 'sticker'
                ? 'image/webp'
                : 'application/octet-stream',
      size: 0,
      ...(resource.type === 'audio' ? { voice: true } : {}),
      ...(resource.type === 'sticker' ? { source: 'sticker' as const } : {}),
      read: unavailable,
    }));
  return [
    {
      name: message.rawContentType.slice(0, 64) || 'message',
      mimeType: 'application/octet-stream',
      size: 0,
      read: unavailable,
    },
  ];
}

export function feishuInbound(message: NormalizedMessage, appId: string): InboundMessage {
  const textual = message.rawContentType === 'text' || message.rawContentType === 'post';
  return {
    channelId: 'feishu',
    accountId: appId,
    senderId: message.senderId,
    messageId: message.messageId,
    threadId: message.chatId,
    text: textual
      ? message.content
          .replace(resourceMarkers, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
      : '',
    ...(textual && !message.resources.length ? {} : { attachments: attachments(message) }),
    ...(message.replyToMessageId ? { replyToMessageId: message.replyToMessageId } : {}),
    sentAt: new Date(message.createTime || Date.now()),
  };
}

export function createFeishuTransport(options: {
  environment: Record<string, string | undefined>;
  createChannel?: (options: LarkChannelOptions) => FeishuChannel;
  onDrop?: (drop: FeishuDrop) => void;
  retryMs?: number;
}): MessagingTransport {
  const { enabled, values, missing } = configuration(options.environment);
  const configured = enabled && !missing.length;
  const channel: MessagingChannel = {
    id: 'feishu',
    status: !enabled ? 'disabled' : configured ? 'configured' : 'setup_required',
    missing: enabled ? missing : [],
    ...(configured ? { accountId: values.appId } : {}),
    allowedSenderIds: configured ? [values.allowedOpenId] : [],
    ...(configured ? { available: false } : {}),
  };
  const incoming: InboundMessage[] = [];
  const drops = new Map<string, { at: number; suppressed: number }>();
  const secrets = [values.appSecret];
  let client: FeishuChannel | undefined;
  let starting: Promise<void> | undefined;
  let failedAt = 0;
  let closed = false;
  let inputListener: (() => void) | undefined;

  function drop(reason: FeishuDrop['reason']) {
    const now = Date.now();
    const last = drops.get(reason);
    if (last && now - last.at < 60_000) {
      last.suppressed++;
      return;
    }
    drops.set(reason, { at: now, suppressed: 0 });
    options.onDrop?.({ reason, suppressed: last?.suppressed ?? 0 });
  }
  function receive(message: NormalizedMessage) {
    if (closed) return;
    if (message.chatType !== 'p2p') return drop('group');
    if (message.senderIsBot || (message.senderType && message.senderType !== 'user'))
      return drop('bot');
    if (message.senderId !== values.allowedOpenId) return drop('other_sender');
    if (!message.messageId || !message.chatId) return drop('invalid');
    incoming.push(feishuInbound(message, values.appId));
    inputListener?.();
  }
  function rejected(event: RejectEvent) {
    drop(
      event.reason === 'sender_not_allowed' || event.reason === 'dm_disabled'
        ? 'other_sender'
        : event.reason === 'bot_loop'
          ? 'bot'
          : 'group',
    );
  }
  function start() {
    if (!configured || closed || channel.available) return starting;
    if (starting || Date.now() - failedAt < (options.retryMs ?? 30_000)) return starting;
    const current = (options.createChannel ?? createLarkChannel)(feishuChannelOptions(values));
    client = current;
    current.on('message', receive);
    current.on('reject', rejected);
    current.on('reconnecting', () => {
      if (client === current) channel.available = false;
    });
    current.on('reconnected', () => {
      if (client !== current) return;
      channel.available = true;
      channel.error = undefined;
    });
    current.on('error', () => {});
    starting = current
      .connect()
      .then(() => {
        if (closed || client !== current) return;
        channel.available = true;
        channel.error = undefined;
      })
      .catch((error: unknown) => {
        if (client !== current) return;
        failedAt = Date.now();
        channel.available = false;
        channel.error = feishuFailure('The Feishu connection', error, secrets).message;
        client = undefined;
        void current.disconnect().catch(() => {});
      })
      .finally(() => {
        starting = undefined;
      });
    return starting;
  }
  function target(input: { channelId: string; accountId: string; threadId: string }) {
    if (
      !configured ||
      input.channelId !== 'feishu' ||
      input.accountId !== values.appId ||
      !/^oc_[A-Za-z0-9_-]+$/.test(input.threadId)
    )
      throw new Error('The Feishu target is unavailable.');
  }
  function sender() {
    return client ?? (options.createChannel ?? createLarkChannel)(feishuChannelOptions(values));
  }

  return {
    get channels() {
      return [channel];
    },
    onInput(listener) {
      inputListener = listener;
    },
    async poll(accept) {
      await start();
      while (!closed && incoming.length) {
        await accept(incoming[0]);
        incoming.shift();
      }
    },
    async receive() {
      return { status: 404, body: { error: 'Feishu uses a long connection, not a webhook.' } };
    },
    async post(input) {
      target(input);
      let text = feishuText(input.text);
      if (input.attachments?.length) {
        const notice = await input.attachmentFailure?.(
          input.attachments.map((file) => ({ name: file.name })),
        );
        text = [text, notice ? feishuText(notice) : ''].filter(Boolean).join('\n\n');
      }
      if (!text.trim()) throw new Error('The Feishu message is empty.');
      let result: { messageId: string; chunkIds?: string[] };
      try {
        result = await sender().send(
          input.threadId,
          { markdown: text },
          input.replyToMessageId ? { replyTo: input.replyToMessageId } : {},
        );
      } catch (error) {
        throw feishuFailure('Feishu delivery', error, secrets);
      }
      const ids = result.chunkIds?.length ? result.chunkIds : [result.messageId];
      if (!ids[0]) throw new Error('Feishu delivery was not confirmed.');
      return { id: ids[0], ids };
    },
    async close() {
      if (closed) return;
      closed = true;
      const current = client;
      client = undefined;
      channel.available = false;
      incoming.length = 0;
      await starting;
      await current?.disconnect().catch(() => {});
    },
  };
}
