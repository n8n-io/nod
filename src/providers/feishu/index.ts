import type { Readable } from 'node:stream';
import {
  createLarkChannel,
  LarkChannelError,
  type CardActionEvent,
  type CardActionResponse,
  type LarkChannelOptions,
  type NormalizedMessage,
  type ReactionEvent,
  type RejectEvent,
  type ResourceDescriptor,
} from '@larksuite/channel';
import {
  feishuAppId,
  feishuDomains,
  feishuOpenId,
  feishuPermissions,
} from '../../ports/channel-settings.ts';
import type {
  InboundApproval,
  InboundInteraction,
  InboundMessage,
  InboundReaction,
  MessagingAttachment,
  MessagingChannel,
  MessagingTransport,
  TapResult,
} from '../../ports/messaging.ts';
import { MessagingAttachmentError } from '../../ports/messaging.ts';
import { feishuText } from '../chat-sdk/format.ts';
import {
  feishuAnsweredCard,
  feishuApprovalCard,
  feishuChoiceButtons,
  feishuChoiceCard,
  feishuChosenLabel,
  feishuLocale,
  feishuProgressCard,
  feishuProgressDone,
  feishuProgressOpen,
  feishuTap,
  feishuTapText,
  type FeishuLocale,
  type FeishuTap,
} from './cards.ts';
import { fileMimeType } from '../../shared/files.ts';
import {
  feishuDownloadBytes,
  feishuOutboundKind,
  feishuReadLimited,
  feishuUploadBytes,
} from './media.ts';
import { feishuPresentationCard } from './presentation.ts';
import { feishuEmojiType, feishuReaction } from './reactions.ts';

type FeishuReactionItem = {
  reaction_id?: string;
  operator?: { operator_id: string; operator_type: 'app' | 'user' };
  action_time?: string;
  reaction_type?: { emoji_type?: string };
};

export type FeishuChannel = {
  on(event: 'message', handler: (message: NormalizedMessage) => void): () => void;
  on(event: 'reject', handler: (event: RejectEvent) => void): () => void;
  on(event: 'reaction', handler: (event: ReactionEvent) => void): () => void;
  on(
    event: 'cardAction',
    handler: (event: CardActionEvent) => Promise<CardActionResponse | undefined>,
  ): () => void;
  on(event: 'reconnecting' | 'reconnected', handler: () => void): () => void;
  on(event: 'error', handler: (error: Error) => void): () => void;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  send(
    to: string,
    input:
      | { markdown: string }
      | { text: string }
      | { card: object }
      | { image: { source: Buffer } }
      | { audio: { source: Buffer } }
      | { video: { source: Buffer } }
      | { file: { source: Buffer; fileName: string } },
    options?: { replyTo?: string },
  ): Promise<{ messageId: string; chunkIds?: string[] }>;
  updateCard(messageId: string, card: object): Promise<void>;
  fetchRawMessage(messageId: string): Promise<{ msg_type?: string; body?: { content?: string } }[]>;
  addReaction(messageId: string, emojiType: string): Promise<string>;
  removeReaction(messageId: string, reactionId: string): Promise<void>;
  rawClient: {
    im: {
      v1: {
        message: {
          list(payload: {
            params: {
              container_id_type: 'chat';
              container_id: string;
              sort_type: 'ByCreateTimeDesc';
              page_size: number;
              card_msg_content_type: 'user_card_content';
            };
          }): Promise<
            | {
                data?: {
                  items?: {
                    message_id?: string;
                    parent_id?: string;
                    msg_type?: string;
                    sender?: { sender_type: string };
                    body?: { content: string };
                  }[];
                };
              }
            | undefined
          >;
        };
        messageResource: {
          get(payload: {
            params: { type: string };
            path: { message_id: string; file_key: string };
          }): Promise<{ getReadableStream(): Readable }>;
        };
        messageReaction: {
          list(payload: {
            path: { message_id: string };
            params: { page_size: number; user_id_type: 'open_id' };
          }): Promise<{ data?: { items?: FeishuReactionItem[] } } | undefined>;
        };
      };
    };
  };
};

export type FeishuDrop = {
  reason: 'group' | 'other_sender' | 'bot' | 'invalid' | 'unsupported_content';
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
      dedup: { ttl: 10_000 },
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
    permissions: Number(environment.FEISHU_PERMISSIONS) || 1,
  };
  const missing = [
    feishuAppId.test(values.appId) ? '' : 'FEISHU_APP_ID',
    values.appSecret ? '' : 'FEISHU_APP_SECRET',
    feishuOpenId.test(values.allowedOpenId) ? '' : 'FEISHU_ALLOWED_OPEN_ID',
    (feishuDomains as readonly string[]).includes(values.domain) ? '' : 'FEISHU_DOMAIN',
  ].filter(Boolean);
  return { enabled, values, missing };
}

type FeishuDownload = (
  messageId: string,
  resource: ResourceDescriptor,
  signal?: AbortSignal,
) => Promise<Buffer>;

function attachments(message: NormalizedMessage, download?: FeishuDownload): MessagingAttachment[] {
  const unavailable = () => Promise.reject(new Error('Feishu files are not supported.'));
  if (message.resources.length)
    return message.resources.map((resource) => {
      const attachment: MessagingAttachment = {
        name:
          resource.type === 'audio'
            ? 'voice.ogg'
            : resource.fileName?.slice(0, 255) ||
              (resource.type === 'video' ? 'video.mp4' : resource.type),
        mimeType:
          resource.type === 'image'
            ? 'image/jpeg'
            : resource.type === 'audio'
              ? 'audio/ogg'
              : resource.type === 'video'
                ? 'video/mp4'
                : resource.type === 'sticker'
                  ? 'image/webp'
                  : fileMimeType(resource.fileName ?? ''),
        size: 0,
        ...(resource.type === 'audio' ? { voice: true } : {}),
        ...(resource.type === 'sticker' ? { source: 'sticker' as const } : {}),
        read: unavailable,
      };
      if (download && resource.type !== 'sticker')
        attachment.read = (signal) => download(message.messageId, resource, signal);
      return attachment;
    });
  return [
    {
      name: message.rawContentType.slice(0, 64) || 'message',
      mimeType: 'application/octet-stream',
      size: 0,
      read: unavailable,
    },
  ];
}

export function feishuInbound(
  message: NormalizedMessage,
  appId: string,
  download?: FeishuDownload,
): InboundMessage {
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
    ...(textual && !message.resources.length
      ? {}
      : { attachments: attachments(message, download) }),
    ...(message.replyToMessageId ? { replyToMessageId: message.replyToMessageId } : {}),
    sentAt: new Date(message.createTime || Date.now()),
  };
}

export function createFeishuTransport(options: {
  environment: Record<string, string | undefined>;
  createChannel?: (options: LarkChannelOptions) => FeishuChannel;
  onDrop?: (drop: FeishuDrop) => void;
  retryMs?: number;
  locale?: () => Promise<string | null | undefined>;
  tapWaitMs?: number;
}): MessagingTransport {
  const { enabled, values, missing } = configuration(options.environment);
  const configured = enabled && !missing.length;
  const upgraded = configured && values.permissions >= feishuPermissions;
  const channel: MessagingChannel = {
    id: 'feishu',
    status: !enabled ? 'disabled' : configured ? 'configured' : 'setup_required',
    missing: enabled ? missing : [],
    ...(configured ? { accountId: values.appId, presentations: true } : {}),
    allowedSenderIds: configured ? [values.allowedOpenId] : [],
    ...(configured ? { available: false } : {}),
    ...(upgraded ? { buttons: true, supportsAttachments: true, liveProgress: true } : {}),
  };
  const incoming: (
    | { kind: 'message'; value: InboundMessage }
    | { kind: 'reaction'; value: InboundReaction }
    | { kind: 'approval'; value: InboundApproval }
    | { kind: 'interaction'; value: InboundInteraction }
  )[] = [];
  const drops = new Map<string, { at: number; suppressed: number }>();
  const secrets = [values.appSecret];
  const reactions = upgraded;
  const cards = new Map<string, object>();
  const progressCards = new Map<string, string>();
  const createChannel: (options: LarkChannelOptions) => FeishuChannel =
    options.createChannel ?? createLarkChannel;
  let client: FeishuChannel | undefined;
  let starting: Promise<void> | undefined;
  let failedAt = 0;
  let closed = false;
  let inputListener: (() => void) | undefined;
  let reactionEvents = Promise.resolve();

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
    incoming.push({
      kind: 'message',
      value: feishuInbound(message, values.appId, upgraded ? download : undefined),
    });
    inputListener?.();
  }
  async function listReactions(current: FeishuChannel, messageId: string) {
    return (
      (
        await current.rawClient.im.v1.messageReaction.list({
          path: { message_id: messageId },
          params: { page_size: 50, user_id_type: 'open_id' },
        })
      )?.data?.items ?? []
    );
  }
  async function remainingReaction(messageId: string) {
    const items = (await listReactions(sender(), messageId))
      .filter(
        (item) =>
          item.operator?.operator_type === 'user' &&
          item.operator.operator_id === values.allowedOpenId,
      )
      .map((item) => ({
        at: Number(item.action_time) || 0,
        reaction: feishuReaction(item.reaction_type?.emoji_type ?? ''),
      }))
      .filter((item) => item.reaction)
      .sort((a, b) => b.at - a.at);
    return items[0]?.reaction ?? null;
  }
  async function reactionEvent(event: ReactionEvent) {
    if (closed || !reactions) return;
    if (event.operator?.openId !== values.allowedOpenId) return drop('other_sender');
    if (!/^om_[A-Za-z0-9_-]+$/.test(event.messageId ?? '')) return drop('invalid');
    let reaction: string | null;
    if (event.action === 'added') {
      const mapped = feishuReaction(event.emojiType);
      if (!mapped) return drop('unsupported_content');
      reaction = mapped;
    } else reaction = await remainingReaction(event.messageId).catch(() => null);
    if (closed) return;
    incoming.push({
      kind: 'reaction',
      value: {
        channelId: 'feishu',
        accountId: values.appId,
        senderId: values.allowedOpenId,
        messageId: event.messageId,
        reaction,
      },
    });
    inputListener?.();
  }
  function reacted(event: ReactionEvent) {
    reactionEvents = reactionEvents.then(() => reactionEvent(event)).catch(() => {});
  }
  async function download(messageId: string, resource: ResourceDescriptor, signal?: AbortSignal) {
    signal?.throwIfAborted();
    try {
      const response = await sender().rawClient.im.v1.messageResource.get({
        path: { message_id: messageId, file_key: resource.fileKey },
        params: { type: resource.type === 'image' ? 'image' : 'file' },
      });
      return await feishuReadLimited(response.getReadableStream(), feishuDownloadBytes, signal);
    } catch (error) {
      if (error instanceof MessagingAttachmentError || signal?.aborted) throw error;
      throw feishuFailure('Feishu file download', error, secrets);
    }
  }
  function remember(messageId: string, card: object) {
    cards.delete(messageId);
    cards.set(messageId, card);
    if (cards.size > 200) cards.delete(cards.keys().next().value!);
  }
  async function sentCard(messageId: string) {
    const saved = cards.get(messageId);
    if (saved) return saved;
    const item = (await sender().fetchRawMessage(messageId))[0];
    if (item?.msg_type !== 'interactive' || !item.body?.content) return undefined;
    return JSON.parse(item.body.content) as unknown;
  }
  async function answered(
    messageId: string,
    tap: FeishuTap,
    result: TapResult,
    locale: FeishuLocale,
  ) {
    if (result !== 'recorded' && result !== 'answered' && result !== 'expired') return undefined;
    const original = await sentCard(messageId).catch(() => undefined);
    const card = feishuAnsweredCard(original, result, feishuChosenLabel(original, tap), locale);
    if (card) remember(messageId, card);
    return card;
  }
  async function tapped(event: CardActionEvent): Promise<CardActionResponse | undefined> {
    if (closed || !upgraded) return undefined;
    if (event.operator?.openId !== values.allowedOpenId) {
      drop('other_sender');
      return undefined;
    }
    const tap = feishuTap(event.action?.value);
    if (
      !tap ||
      !/^oc_[A-Za-z0-9_-]+$/.test(event.chatId ?? '') ||
      !/^om_[A-Za-z0-9_-]+$/.test(event.messageId ?? '')
    ) {
      drop('invalid');
      return undefined;
    }
    const locale = (options.locale?.() ?? Promise.resolve(undefined)).then(feishuLocale, () =>
      feishuLocale(undefined),
    );
    let settle: (result: TapResult) => void = () => {};
    const result = new Promise<TapResult>((resolve) => {
      settle = resolve;
    });
    const route = {
      channelId: 'feishu',
      accountId: values.appId,
      senderId: values.allowedOpenId,
      threadId: event.chatId,
      messageId: event.messageId,
    };
    if (tap.nod === 'pick')
      incoming.push({
        kind: 'interaction',
        value: {
          ...route,
          interactionId: tap.id,
          optionIndex: tap.index,
          acknowledge: async (outcome) => settle(outcome),
        },
      });
    else
      incoming.push({
        kind: 'approval',
        value: {
          ...route,
          approved: tap.nod === 'approve',
          acknowledge: async (outcome) => settle(outcome),
        },
      });
    inputListener?.();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = await Promise.race([
      result,
      new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), options.tapWaitMs ?? 2500);
      }),
    ]);
    clearTimeout(timer);
    const language = await locale;
    if (first === 'late') {
      void result
        .then(async (outcome) => {
          const card = await answered(event.messageId, tap, outcome, language);
          if (card && !closed) await sender().updateCard(event.messageId, card);
        })
        .catch(() => {});
      return { toast: { type: 'info', content: feishuTapText('checking', language) } };
    }
    const card = await answered(event.messageId, tap, first, language);
    return {
      toast: {
        type:
          first === 'recorded'
            ? 'success'
            : first === 'answered' || first === 'expired'
              ? 'info'
              : 'warning',
        content: feishuTapText(first, language),
      },
      ...(card ? { card: { type: 'raw', data: card } } : {}),
    };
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
    const current = createChannel(feishuChannelOptions(values));
    client = current;
    current.on('message', receive);
    current.on('reject', rejected);
    current.on('reaction', reacted);
    current.on('cardAction', tapped);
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
    return client ?? createChannel(feishuChannelOptions(values));
  }

  return {
    get channels() {
      return [channel];
    },
    onInput(listener) {
      inputListener = listener;
    },
    async poll(accept, _pair, react, approve, interact) {
      await start();
      while (!closed && incoming.length) {
        const next = incoming[0]!;
        if (next.kind === 'message') await accept(next.value);
        else if (next.kind === 'reaction') await react?.(next.value);
        else if (next.kind === 'approval')
          await (approve ? approve(next.value) : next.value.acknowledge('unavailable'));
        else await (interact ? interact(next.value) : next.value.acknowledge('unavailable'));
        incoming.shift();
      }
    },
    async receive() {
      return { status: 404, body: { error: 'Feishu uses a long connection, not a webhook.' } };
    },
    async post(input) {
      target(input);
      let text = feishuText(input.text);
      const files = upgraded ? (input.attachments ?? []) : [];
      if (!upgraded && input.attachments?.length) {
        const notice = await input.attachmentFailure?.(
          input.attachments.map((file) => ({ name: file.name })),
        );
        text = [text, notice ? feishuText(notice) : ''].filter(Boolean).join('\n\n');
      }
      const choices = input.presentation?.choices ? feishuText(input.presentation.choices) : '';
      if (input.presentation && !input.approval && !input.attachments?.length) {
        const language = await (options.locale?.() ?? Promise.resolve(undefined)).then(
          feishuLocale,
          () => feishuLocale(undefined),
        );
        const buttons = upgraded && input.interaction ? feishuChoiceButtons(input.interaction) : [];
        const card = feishuPresentationCard(
          input.presentation.value,
          buttons.length ? text : [text, choices].filter(Boolean).join('\n\n'),
          language,
          buttons,
        );
        if (card) {
          let sent: { messageId: string } | undefined;
          try {
            sent = await sender().send(
              input.threadId,
              { card },
              input.replyToMessageId ? { replyTo: input.replyToMessageId } : {},
            );
          } catch (error) {
            if (!(error instanceof LarkChannelError && error.code === 'format_error'))
              throw feishuFailure('Feishu delivery', error, secrets);
          }
          if (sent) {
            if (!sent.messageId) throw new Error('Feishu delivery was not confirmed.');
            remember(sent.messageId, card);
            return { id: sent.messageId, ids: [sent.messageId] };
          }
        }
      }
      if (input.presentation)
        text = [text, choices, feishuText(input.presentation.text)].filter(Boolean).join('\n\n');
      if (!text.trim() && !files.length) throw new Error('The Feishu message is empty.');
      const card =
        upgraded && !input.attachments?.length && text.length <= 3500
          ? input.approval
            ? feishuApprovalCard(text, input.approval)
            : input.interaction
              ? feishuChoiceCard(text, input.interaction)
              : undefined
          : undefined;
      if (card) {
        let sent: { messageId: string };
        try {
          sent = await sender().send(
            input.threadId,
            { card },
            input.replyToMessageId ? { replyTo: input.replyToMessageId } : {},
          );
        } catch (error) {
          throw feishuFailure('Feishu delivery', error, secrets);
        }
        if (!sent.messageId) throw new Error('Feishu delivery was not confirmed.');
        remember(sent.messageId, card);
        return { id: sent.messageId, ids: [sent.messageId], approvalButtons: true };
      }
      const reply = input.replyToMessageId ? { replyTo: input.replyToMessageId } : {};
      const ids: string[] = [];
      const deliver = async (message: Parameters<FeishuChannel['send']>[1]) => {
        const result = await sender().send(input.threadId, message, reply);
        const sent = result.chunkIds?.length ? result.chunkIds : [result.messageId];
        if (!sent[0]) throw new Error('Feishu delivery was not confirmed.');
        ids.push(...sent);
      };
      try {
        if (text.trim()) await deliver({ markdown: text });
        const unsent: { name: string; reason?: string }[] = [];
        for (const file of files) {
          let bytes: Uint8Array;
          try {
            bytes = await file.read();
          } catch {
            unsent.push({ name: file.name });
            continue;
          }
          if (bytes.length > feishuUploadBytes) {
            unsent.push({ name: file.name, reason: "larger than Feishu's 30 MB upload limit" });
            continue;
          }
          const source = Buffer.from(bytes);
          const kind = feishuOutboundKind(file, bytes);
          const attempts: Parameters<FeishuChannel['send']>[1][] = [
            ...(kind === 'image'
              ? [{ image: { source } }]
              : kind === 'audio'
                ? [{ audio: { source } }]
                : kind === 'video'
                  ? [{ video: { source } }]
                  : []),
            { file: { source, fileName: file.name } },
          ];
          for (const [index, message] of attempts.entries()) {
            try {
              await deliver(message);
              break;
            } catch (error) {
              if (!(error instanceof LarkChannelError && error.code === 'upload_failed'))
                throw error;
              if (index === attempts.length - 1)
                unsent.push({
                  name: file.name,
                  reason: feishuFailure('Feishu upload', error, secrets).message,
                });
            }
          }
        }
        if (unsent.length) {
          const notice = await input.attachmentFailure?.(unsent);
          if (notice) await deliver({ markdown: feishuText(notice) });
        }
      } catch (error) {
        throw feishuFailure('Feishu delivery', error, secrets);
      }
      if (!ids[0]) throw new Error('Feishu delivery was not confirmed.');
      return { id: ids[0], ids };
    },
    async progress(input) {
      target(input);
      if (!/^om_[A-Za-z0-9_-]+$/.test(input.messageId))
        throw new Error('The Feishu message is unavailable.');
      if (!upgraded) throw new Error('Feishu progress is unavailable.');
      const current = sender();
      try {
        input.signal.throwIfAborted();
        let card = progressCards.get(input.messageId);
        if (!card) {
          const items =
            (
              await current.rawClient.im.v1.message.list({
                params: {
                  container_id_type: 'chat',
                  container_id: input.threadId,
                  sort_type: 'ByCreateTimeDesc',
                  page_size: 20,
                  card_msg_content_type: 'user_card_content',
                },
              })
            )?.data?.items ?? [];
          card = items.find((item) => {
            if (
              item.sender?.sender_type !== 'app' ||
              item.msg_type !== 'interactive' ||
              item.parent_id !== input.messageId ||
              !item.message_id
            )
              return false;
            try {
              return feishuProgressOpen(JSON.parse(item.body?.content ?? ''));
            } catch {
              return false;
            }
          })?.message_id;
        }
        input.signal.throwIfAborted();
        if (input.status === null) {
          if (!card) return;
          const locale = feishuLocale(await options.locale?.().catch(() => undefined));
          input.signal.throwIfAborted();
          await current.updateCard(card, feishuProgressDone(locale));
          progressCards.delete(input.messageId);
          return;
        }
        if (card) await current.updateCard(card, feishuProgressCard(input.status));
        else {
          const sent = await current.send(
            input.threadId,
            { card: feishuProgressCard(input.status) },
            { replyTo: input.messageId },
          );
          if (!sent.messageId) throw new Error('Feishu progress was not confirmed.');
          card = sent.messageId;
        }
        progressCards.delete(input.messageId);
        progressCards.set(input.messageId, card);
        if (progressCards.size > 200) progressCards.delete(progressCards.keys().next().value!);
      } catch (error) {
        if (input.signal.aborted) throw error;
        throw feishuFailure('Feishu progress', error, secrets);
      }
    },
    async react(input) {
      target(input);
      if (!/^om_[A-Za-z0-9_-]+$/.test(input.messageId))
        throw new Error('The Feishu message is unavailable.');
      const type = input.reaction === null ? null : feishuEmojiType(input.reaction);
      if (!reactions || type === undefined) return 'unsupported';
      const current = sender();
      try {
        input.signal?.throwIfAborted();
        const mine = (await listReactions(current, input.messageId)).filter(
          (item) => item.operator?.operator_type === 'app' && item.reaction_id,
        );
        for (const item of mine) {
          if (item.reaction_type?.emoji_type === type) continue;
          input.signal?.throwIfAborted();
          await current.removeReaction(input.messageId, item.reaction_id!);
        }
        if (type && !mine.some((item) => item.reaction_type?.emoji_type === type)) {
          input.signal?.throwIfAborted();
          await current.addReaction(input.messageId, type);
        }
      } catch (error) {
        if (input.signal?.aborted) throw error;
        throw feishuFailure('Feishu reaction', error, secrets);
      }
      return 'sent';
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
