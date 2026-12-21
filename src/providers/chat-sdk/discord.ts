import { DiscordAdapter } from '@chat-adapter/discord';
import type { DiscordAdapterConfig } from '@chat-adapter/discord';
import { parseMarkdown } from 'chat';
import { z } from 'zod';
import type {
  InboundMessage,
  InboundReaction,
  MessagingAttachment,
} from '../../ports/messaging.ts';
import { MessagingAttachmentError } from '../../ports/messaging.ts';
import { discordSnowflake } from '../../ports/channel-settings.ts';
import { isMessageReaction } from '../../shared/emoji.ts';
import { textChunks } from './format.ts';

const discordCdnHosts = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const discordDownloadBytes = 25 * 1024 * 1024;
const voiceFlag = 1 << 13;

interface DiscordGatewayEvent {
  type: string;
  timestamp: number;
  data: unknown;
}

const attachment = z.object({
  id: z.string().regex(discordSnowflake),
  filename: z.string().min(1).max(255),
  size: z.number().int().nonnegative(),
  url: z.url().max(2048),
  content_type: z.string().min(1).max(200).optional(),
});

export const discordMessage = z.object({
  id: z.string().regex(discordSnowflake),
  channel_id: z.string().regex(discordSnowflake),
  guild_id: z.string().regex(discordSnowflake).optional(),
  author: z.object({
    id: z.string().regex(discordSnowflake),
    username: z.string().min(1).max(100),
    global_name: z.string().max(100).nullish(),
    bot: z.boolean().optional(),
  }),
  content: z.string().max(100_000).default(''),
  timestamp: z.iso.datetime({ offset: true }),
  flags: z.number().int().nonnegative().optional(),
  attachments: z.array(attachment).max(10).default([]),
  referenced_message: z
    .object({ id: z.string().regex(discordSnowflake) })
    .passthrough()
    .nullish(),
  message_reference: z
    .object({ message_id: z.string().regex(discordSnowflake).optional() })
    .passthrough()
    .nullish(),
});

export const discordReactionEvent = z.object({
  user_id: z.string().regex(discordSnowflake),
  channel_id: z.string().regex(discordSnowflake),
  message_id: z.string().regex(discordSnowflake),
  guild_id: z.string().regex(discordSnowflake).optional(),
  emoji: z.object({
    id: z.string().regex(discordSnowflake).nullish(),
    name: z.string().max(64).nullish(),
  }),
});

interface DiscordOptions {
  accountId: string;
  applicationId: string;
  allowedUserId: string;
  allowedGuildId?: string;
  request: typeof fetch;
  threadId(guildId: string, channelId: string): string;
}

function permitted(guildId: string | undefined, options: { allowedGuildId?: string }) {
  return !guildId || guildId === options.allowedGuildId;
}

function readable(file: z.infer<typeof attachment>, request: typeof fetch): MessagingAttachment {
  return {
    name: file.filename,
    mimeType: file.content_type ?? 'application/octet-stream',
    size: file.size,
    async read(signal) {
      if (file.size > discordDownloadBytes)
        throw new MessagingAttachmentError(discordDownloadBytes);
      const url = new URL(file.url);
      if (url.protocol !== 'https:' || !discordCdnHosts.has(url.hostname))
        throw new Error('The Discord file is unavailable.');
      const operation = AbortSignal.any([AbortSignal.timeout(60_000), ...(signal ? [signal] : [])]);
      const response = await request(url.href, { signal: operation, redirect: 'error' });
      if (!response.ok) throw new Error(`Discord refused the file with status ${response.status}.`);
      if (!response.body) throw new Error('The Discord file is unavailable.');
      if (Number(response.headers.get('content-length') ?? 0) > discordDownloadBytes) {
        await response.body.cancel().catch(() => {});
        throw new MessagingAttachmentError(discordDownloadBytes);
      }
      const reader = response.body.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          operation.throwIfAborted();
          const next = await reader.read();
          if (next.done) break;
          size += next.value.length;
          if (size > discordDownloadBytes) throw new MessagingAttachmentError(discordDownloadBytes);
          parts.push(next.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      return Buffer.concat(parts, size);
    },
  };
}

export function discordInbound(data: unknown, options: DiscordOptions): InboundMessage | undefined {
  const parsed = discordMessage.safeParse(data);
  if (!parsed.success) return undefined;
  const message = parsed.data;
  if (message.author.bot || message.author.id !== options.allowedUserId) return undefined;
  if (!permitted(message.guild_id, options)) return undefined;
  const mention = new RegExp(`<@!?${options.applicationId}>`, 'g');
  const text = message.content.replace(mention, '').trim();
  const voice = ((message.flags ?? 0) & voiceFlag) !== 0;
  const attachments = message.attachments.map((file) => ({
    ...readable(file, options.request),
    ...(voice && file.content_type?.startsWith('audio/') ? { voice: true } : {}),
  }));
  if (!text && !attachments.length) return undefined;
  return {
    channelId: 'discord',
    accountId: options.accountId,
    senderId: message.author.id,
    messageId: message.id,
    replyToMessageId: message.referenced_message?.id ?? message.message_reference?.message_id,
    threadId: options.threadId(message.guild_id ?? '@me', message.channel_id),
    text,
    ...(attachments.length ? { attachments } : {}),
    sentAt: new Date(message.timestamp),
  };
}

export function discordReaction(
  data: unknown,
  added: boolean,
  options: Pick<DiscordOptions, 'accountId' | 'allowedUserId' | 'allowedGuildId'>,
): InboundReaction | undefined {
  const parsed = discordReactionEvent.safeParse(data);
  if (!parsed.success) return undefined;
  const reaction = parsed.data;
  if (reaction.user_id !== options.allowedUserId) return undefined;
  if (!permitted(reaction.guild_id, options)) return undefined;
  if (reaction.emoji.id) return undefined;
  const emoji = reaction.emoji.name ?? '';
  if (added && !isMessageReaction(emoji)) return undefined;
  return {
    channelId: 'discord',
    accountId: options.accountId,
    senderId: reaction.user_id,
    messageId: reaction.message_id,
    reaction: added ? emoji : null,
  };
}

export class Discord extends DiscordAdapter {
  private readonly lifetime: AbortSignal;
  private readonly queued: DiscordGatewayEvent[] = [];
  private listener: Promise<void> | undefined;
  private lastStart = 0;
  private input: (() => void) | undefined;
  private readonly reactions = new Map<string, string>();

  constructor(config: DiscordAdapterConfig, lifetime: AbortSignal) {
    super(config);
    this.lifetime = lifetime;
  }

  listen(input: () => void) {
    this.input = input;
    if (this.listener || this.lifetime.aborted || Date.now() - this.lastStart < 30_000) return;
    this.lastStart = Date.now();
    this.listener = this.runGatewayListener(86_400_000, this.lifetime, 'https://discord.invalid')
      .catch(() => {})
      .finally(() => {
        this.listener = undefined;
      });
  }

  nextEvent() {
    return this.queued.shift();
  }

  protected override async forwardGatewayEvent(_webhookUrl: string, event: DiscordGatewayEvent) {
    if (this.lifetime.aborted) return;
    if (
      event.type !== 'GATEWAY_MESSAGE_CREATE' &&
      event.type !== 'GATEWAY_MESSAGE_REACTION_ADD' &&
      event.type !== 'GATEWAY_MESSAGE_REACTION_REMOVE'
    )
      return;
    this.queued.push(event);
    if (this.queued.length > 500) this.queued.shift();
    this.input?.();
  }

  chunks(text: string) {
    return textChunks(this.formatConverter.fromAst(parseMarkdown(text)), 1900);
  }

  rememberReaction(messageId: string, reaction: string) {
    this.reactions.set(messageId, reaction);
  }

  previousReaction(messageId: string) {
    return this.reactions.get(messageId);
  }

  forgetReaction(messageId: string) {
    this.reactions.delete(messageId);
  }

  async closed() {
    await this.listener;
  }
}
