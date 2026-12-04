import {
  Client,
  Events,
  GatewayIntentBits,
  GatewayDispatchEvents,
  Partials,
  ChannelType,
  Routes,
  ComponentType,
  ButtonStyle,
  RESTJSONErrorCodes,
  type Message,
  type GatewayMessageReactionAddDispatchData,
  type GatewayMessageReactionRemoveDispatchData,
  type Interaction,
} from 'discord.js';
import type {
  MessagingTransport,
  MessagingChannel,
  MessagingAttachment,
  InboundMessage,
  InboundReaction,
  InboundApproval,
  InboundInteraction,
  ChannelPairingRequest,
} from '../../ports/messaging.ts';
import { MessagingAttachmentError, MessagingConnectionError } from '../../ports/messaging.ts';
import { publicUrl } from '../agent-browser/network.ts';
import { requestPublicPreview } from '../public-web/link-preview.ts';

const fileLimit = 10 * 1024 * 1024;
const snowflake = /^[1-9]\d{16,19}$/;
const pairingCommand = /^\/pair ([A-Za-z0-9_-]{32})$/;

function discordParts(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  let fence = false;
  while (rest.length) {
    const prefix = fence ? '```\n' : '';
    const limit = 1990 - prefix.length;
    let end = Math.min(rest.length, limit);
    if (end < rest.length) {
      const newline = rest.lastIndexOf('\n', end);
      if (newline > end / 2) end = newline + 1;
      if (/[\uD800-\uDBFF]/.test(rest[end - 1] ?? '')) end--;
      const marker = rest.lastIndexOf('```', end - 1);
      if (marker >= 0 && marker + 3 > end) end = marker;
    }
    const chunk = rest.slice(0, end);
    if ((chunk.match(/```/g)?.length ?? 0) % 2) fence = !fence;
    parts.push(prefix + chunk + (fence ? '\n```' : ''));
    rest = rest.slice(end);
  }
  return parts;
}

export function createDiscordTransport(options: {
  enabled: boolean;
  token?: string;
  accountId?: string;
  allowedUserId?: string;
  createClient?: () => Client;
}): MessagingTransport {
  const valid = Boolean(options.token && snowflake.test(options.accountId ?? ''));
  let owner = options.allowedUserId;
  const channel: MessagingChannel = {
    id: 'discord',
    status: !options.enabled
      ? 'disabled'
      : valid && snowflake.test(owner ?? '')
        ? 'configured'
        : 'setup_required',
    missing: !options.enabled
      ? []
      : [
          ...(!options.token ? ['DISCORD_BOT_TOKEN'] : []),
          ...(!snowflake.test(options.accountId ?? '') ? ['DISCORD_APPLICATION_ID'] : []),
          ...(!snowflake.test(owner ?? '') ? ['DISCORD_ALLOWED_USER_ID'] : []),
        ],
    accountId: options.accountId,
    allowedSenderIds: snowflake.test(owner ?? '') ? [owner!] : [],
    supportsAttachments: true,
    presenceMs: 5000,
    available: false,
  };
  const client =
    options.enabled && valid
      ? (options.createClient?.() ??
        new Client({
          intents: [GatewayIntentBits.DirectMessages, GatewayIntentBits.DirectMessageReactions],
          partials: [Partials.Channel],
          allowedMentions: { parse: [], repliedUser: false },
          rest: { retries: 0, timeout: 15_000 },
        }))
      : undefined;
  const lifetime = new AbortController();
  type Event =
    | { message: InboundMessage }
    | { reaction: InboundReaction }
    | { pairing: ChannelPairingRequest }
    | { approval: InboundApproval }
    | { interaction: InboundInteraction };
  const pending: Event[] = [];
  let listener: (() => void) | undefined;
  let closed = false;
  let starting: Promise<void> | undefined;
  let polling = false;
  const handlers = new Set<Promise<void>>();
  function failure(error: unknown, operation: string) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    const safeCode = /^[A-Za-z0-9_]{1,64}$/.test(code) ? ` (${code})` : '';
    const reason = /^\d+$/.test(code) ? RESTJSONErrorCodes[Number(code)] : undefined;
    const status =
      error && typeof error === 'object' && 'status' in error && typeof error.status === 'number'
        ? ` HTTP ${error.status}`
        : '';
    return new MessagingConnectionError(
      `Discord ${operation} failed${status}${safeCode}${reason ? `: ${reason}` : ''}.`,
    );
  }
  async function api(
    method: 'post' | 'put' | 'delete',
    path: `/${string}`,
    data?: Parameters<Client['rest']['post']>[1],
  ) {
    const signal = data?.signal ? AbortSignal.any([lifetime.signal, data.signal]) : lifetime.signal;
    signal.throwIfAborted();
    try {
      return await client!.rest[method](path, { ...data, signal });
    } catch (error) {
      throw failure(error, method === 'post' ? 'delivery' : 'reaction');
    }
  }
  function enqueue(event: Event) {
    if (closed) return false;
    if (pending.length >= 100) {
      channel.error =
        'Discord incoming queue is full. Send the message again after the current work finishes.';
      return false;
    }
    pending.push(event);
    listener?.();
    return true;
  }
  function handle(operation: () => Promise<void>) {
    if (closed) return;
    if (handlers.size >= 100) {
      channel.error =
        'Discord incoming queue is full. Send the message again after the current work finishes.';
      return;
    }
    const task = operation()
      .catch((error: unknown) => {
        if (!closed) channel.error = failure(error, 'event processing').message;
      })
      .finally(() => handlers.delete(task));
    handlers.add(task);
  }
  function authorized(senderId: string) {
    return (
      !closed &&
      client?.user?.id === options.accountId &&
      senderId === owner &&
      channel.status === 'configured'
    );
  }
  async function incoming(message: Message) {
    if (
      closed ||
      client?.user?.id !== options.accountId ||
      message.channel.type !== ChannelType.DM ||
      message.author.bot ||
      message.webhookId
    )
      return;
    const code = pairingCommand.exec(message.content)?.[1];
    if (code) {
      enqueue({
        pairing: {
          channelId: 'discord',
          accountId: options.accountId!,
          senderId: message.author.id,
          senderName: (message.author.globalName || message.author.username).slice(0, 200),
          messageId: message.id,
          threadId: message.channelId,
          code,
          sentAt: message.createdAt,
        },
      });
      return;
    }
    if (!authorized(message.author.id)) return;
    const attachments: MessagingAttachment[] = [...message.attachments.values()].map((file) => ({
      name: file.name.slice(0, 255),
      mimeType: file.contentType || 'application/octet-stream',
      size: file.size,
      async read(signal) {
        const operation = AbortSignal.any([
          lifetime.signal,
          AbortSignal.timeout(30_000),
          ...(signal ? [signal] : []),
        ]);
        operation.throwIfAborted();
        if (file.size > fileLimit) throw new MessagingAttachmentError(fileLimit);
        const url = new URL(file.url);
        if (
          url.protocol !== 'https:' ||
          !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname) ||
          url.username ||
          url.password ||
          url.port
        )
          throw new Error('The Discord file address is unavailable.');
        const resolved = await publicUrl(url.href);
        operation.throwIfAborted();
        const response = await requestPublicPreview({
          ...resolved,
          signal: operation,
          maxBytes: fileLimit,
          metadata: false,
          purpose: 'download',
        });
        if (response.status !== 200)
          throw new Error(`Discord file download failed (HTTP ${response.status}).`);
        return response.body;
      },
    }));
    if (!message.content.trim() && !attachments.length) return;
    enqueue({
      message: {
        channelId: 'discord',
        accountId: options.accountId!,
        senderId: message.author.id,
        messageId: message.id,
        threadId: message.channelId,
        text: message.content,
        sentAt: message.createdAt,
        attachments,
        ...(message.reference?.messageId ? { replyToMessageId: message.reference.messageId } : {}),
      },
    });
  }
  async function reaction(
    data: GatewayMessageReactionAddDispatchData | GatewayMessageReactionRemoveDispatchData,
    added: boolean,
  ) {
    if (
      !authorized(data.user_id) ||
      data.user_id === client?.user?.id ||
      data.guild_id ||
      data.emoji.id ||
      !data.emoji.name
    )
      return;
    enqueue({
      reaction: {
        channelId: 'discord',
        accountId: options.accountId!,
        senderId: data.user_id,
        messageId: data.message_id,
        reaction: added ? data.emoji.name : null,
      },
    });
  }
  async function interaction(event: Interaction) {
    if (!event.isButton() || event.channel?.type !== ChannelType.DM || !authorized(event.user.id))
      return;
    const approval = /^nod:approval:(yes|no)$/.exec(event.customId);
    const choice = /^nod:choice:([A-Za-z0-9_-]{1,64}):(\d)$/.exec(event.customId);
    if (!approval && !choice) return;
    const button = event;
    await button.deferUpdate();
    const base = {
      channelId: 'discord',
      accountId: options.accountId!,
      senderId: event.user.id,
      threadId: event.channelId!,
      messageId: event.message.id,
    };
    async function acknowledge(result: string) {
      if (closed || !authorized(event.user.id)) return;
      if (['recorded', 'answered', 'expired', 'unavailable'].includes(result))
        await button.editReply({ components: [] });
      if (result !== 'recorded')
        await button.followUp({
          content:
            result === 'retry'
              ? 'Please try again in a moment.'
              : 'This question is no longer available.',
          flags: 64,
          allowedMentions: { parse: [] },
        });
    }
    const accepted = approval
      ? enqueue({ approval: { ...base, approved: approval[1] === 'yes', acknowledge } })
      : enqueue({
          interaction: {
            ...base,
            interactionId: choice![1]!,
            optionIndex: Number(choice![2]),
            acknowledge,
          },
        });
    if (!accepted) await acknowledge('retry');
  }
  if (client) {
    client.on(Events.ClientReady, () => {
      if (closed) return;
      if (client.user?.id !== options.accountId) {
        channel.available = false;
        channel.error = 'Discord bot identity does not match the application ID.';
        void client.destroy();
        return;
      }
      channel.available = true;
      channel.error = undefined;
    });
    client.on(Events.ShardReady, () => {
      if (!closed) {
        channel.available = true;
        channel.error = undefined;
      }
    });
    client.on(Events.ShardResume, () => {
      if (!closed) {
        channel.available = true;
        channel.error = undefined;
      }
    });
    client.on(Events.ShardDisconnect, () => {
      channel.available = false;
    });
    client.on(Events.Invalidated, () => {
      channel.available = false;
      channel.error = 'Discord session is invalid. Select Reconnect.';
    });
    client.on(Events.Error, (error) => {
      channel.error = failure(error, 'connection').message;
    });
    client.on(Events.ShardError, (error) => {
      channel.available = false;
      channel.error = failure(error, 'Gateway connection').message;
    });
    client.on(Events.MessageCreate, (event) => handle(() => incoming(event)));
    client.on(Events.Raw, (packet) => {
      if (
        packet.t === GatewayDispatchEvents.MessageReactionAdd ||
        packet.t === GatewayDispatchEvents.MessageReactionRemove
      )
        handle(() => reaction(packet.d, packet.t === GatewayDispatchEvents.MessageReactionAdd));
    });
    client.on(Events.InteractionCreate, (event) => handle(() => interaction(event)));
  }
  async function destination(input: { channelId: string; accountId: string; threadId: string }) {
    if (
      closed ||
      input.channelId !== 'discord' ||
      !client ||
      !channel.available ||
      channel.status !== 'configured' ||
      client.user?.id !== options.accountId ||
      input.accountId !== options.accountId ||
      !snowflake.test(input.threadId)
    )
      throw new MessagingConnectionError('Discord is not connected to the owner.');
    const target = await client.channels.fetch(input.threadId).catch((error: unknown) => {
      throw failure(error, 'destination lookup');
    });
    if (closed || target?.type !== ChannelType.DM || target.recipientId !== owner)
      throw new MessagingConnectionError('Discord destination is not the owner’s private chat.');
    return target;
  }
  return {
    channels: [channel],
    canDeliverLiteral(input) {
      return (
        input.channelId === 'discord' &&
        discordParts(input.text).some((part) => part.includes(input.literal))
      );
    },
    onInput(next) {
      listener = next;
    },
    link(request) {
      if (
        request.channelId !== 'discord' ||
        request.accountId !== options.accountId ||
        !snowflake.test(request.senderId)
      )
        return;
      owner = request.senderId;
      channel.allowedSenderIds = [owner];
      channel.missing = [];
      channel.status = 'configured';
    },
    async poll(accept, pair, react, approve, interact) {
      if (closed || !client || polling) return;
      if (!starting) {
        starting = client
          .login(options.token)
          .then(async () => {
            if (closed) await client.destroy();
          })
          .catch((error: unknown) => {
            if (!closed) {
              channel.available = false;
              channel.error = failure(error, 'login').message;
            }
          });
      }
      polling = true;
      try {
        while (pending.length && !closed) {
          const event = pending[0]!;
          if ('pairing' in event) await pair?.(event.pairing);
          else if ('message' in event) await accept(event.message);
          else if ('reaction' in event) await react?.(event.reaction);
          else if ('approval' in event) await approve?.(event.approval);
          else await interact?.(event.interaction);
          pending.shift();
        }
      } finally {
        polling = false;
      }
    },
    async receive() {
      return { status: 404, body: { error: 'Discord uses a private Gateway connection.' } };
    },
    async post(input) {
      const target = await destination(input);
      const parts = discordParts(input.text);
      const components =
        input.approval && parts.length === 1 && !input.attachments?.length
          ? [
              {
                type: ComponentType.ActionRow,
                components: [
                  {
                    type: ComponentType.Button,
                    style: ButtonStyle.Success,
                    label: input.approval.approve.slice(0, 80),
                    custom_id: 'nod:approval:yes',
                  },
                  {
                    type: ComponentType.Button,
                    style: ButtonStyle.Secondary,
                    label: input.approval.decline.slice(0, 80),
                    custom_id: 'nod:approval:no',
                  },
                ],
              },
            ]
          : input.interaction
            ? Array.from({ length: Math.ceil(input.interaction.options.length / 5) }, (_, row) => ({
                type: ComponentType.ActionRow,
                components: input
                  .interaction!.options.slice(row * 5, row * 5 + 5)
                  .map((option, index) => ({
                    type: ComponentType.Button,
                    style: ButtonStyle.Secondary,
                    label: option.label.slice(0, 80),
                    custom_id: `nod:choice:${input.interaction!.id}:${row * 5 + index}`,
                  })),
              }))
            : [];
      const ids: string[] = [];
      for (let index = 0; index < parts.length; index++) {
        if (closed) throw new MessagingConnectionError('Discord delivery stopped.');
        const result = (await api('post', Routes.channelMessages(target.id), {
          body: {
            content: parts[index],
            allowed_mentions: { parse: [], replied_user: false },
            ...(index === parts.length - 1 ? { components } : {}),
            ...(input.replyToMessageId
              ? {
                  message_reference: {
                    message_id: input.replyToMessageId,
                    fail_if_not_exists: false,
                  },
                }
              : {}),
          },
        })) as { id: string };
        ids.push(result.id);
      }
      const failed: { name: string; reason?: string }[] = [];
      for (const file of input.attachments ?? []) {
        if (file.size > fileLimit) {
          failed.push({ name: file.name, reason: 'Discord files are limited to 10 MB in Nod.' });
          continue;
        }
        let data: Uint8Array;
        try {
          data = await file.read(AbortSignal.any([lifetime.signal, AbortSignal.timeout(60_000)]));
          if (data.length > fileLimit) throw new MessagingAttachmentError(fileLimit);
        } catch {
          failed.push({ name: file.name, reason: 'The file could not be prepared for Discord.' });
          continue;
        }
        if (closed) throw new MessagingConnectionError('Discord delivery stopped.');
        const result = (await api('post', Routes.channelMessages(target.id), {
          body: { allowed_mentions: { parse: [] } },
          files: [{ name: file.name, data: Buffer.from(data), contentType: file.mimeType }],
        })) as { id: string };
        ids.push(result.id);
      }
      if (failed.length) {
        const notice = await input.attachmentFailure?.(failed);
        for (const content of discordParts(
          notice || 'Some files could not be sent. Open Nod to get them.',
        )) {
          if (closed) throw new MessagingConnectionError('Discord delivery stopped.');
          const result = (await api('post', Routes.channelMessages(target.id), {
            body: { content, allowed_mentions: { parse: [] } },
          })) as { id: string };
          ids.push(result.id);
        }
      }
      if (!ids.length) throw new Error('Discord reply is empty.');
      return {
        id: ids[0]!,
        ids,
        ...(input.approval && components.length && ids.length === 1
          ? { approvalButtons: true as const }
          : {}),
      };
    },
    async react(input) {
      input.signal?.throwIfAborted();
      const target = await destination(input);
      if (input.reaction === null) {
        try {
          const message = await target.messages.fetch(input.messageId);
          for (const reaction of message.reactions.cache.values())
            if (reaction.me)
              await api(
                'delete',
                Routes.channelMessageOwnReaction(
                  target.id,
                  input.messageId,
                  reaction.emoji.identifier,
                ),
                { signal: input.signal },
              );
        } catch (error) {
          throw failure(error, 'reaction removal');
        }
        return 'sent';
      }
      await api(
        'put',
        Routes.channelMessageOwnReaction(
          target.id,
          input.messageId,
          encodeURIComponent(input.reaction),
        ),
        { signal: input.signal },
      );
      return 'sent';
    },
    async presence(input) {
      input.signal?.throwIfAborted();
      const target = await destination(input);
      await api('post', Routes.channelTyping(target.id), { signal: input.signal });
    },
    async close() {
      closed = true;
      lifetime.abort();
      pending.length = 0;
      channel.available = false;
      await client?.destroy();
      await starting;
      await Promise.allSettled([...handlers]);
    },
  };
}
