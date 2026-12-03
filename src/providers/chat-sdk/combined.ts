import type { MessagingChannel, MessagingTransport } from '../../ports/messaging.ts';

export function combineMessagingTransports(
  ...transports: MessagingTransport[]
): MessagingTransport {
  const forChannel = (id: string) =>
    transports.findLast((transport) => transport.channels.some((channel) => channel.id === id));
  return {
    get channels() {
      return [
        ...new Map(
          transports.flatMap((transport) =>
            transport.channels.map((channel) => [channel.id, channel] as const),
          ),
        ).values(),
      ];
    },
    onInput(listener) {
      for (const transport of transports) transport.onInput?.(listener);
    },
    link(request) {
      forChannel(request.channelId)?.link?.(request);
    },
    async poll(accept, pair, react, approve, interact, acceptNew) {
      const results = await Promise.allSettled(
        transports.map((transport) => {
          const scoped =
            <T extends { channelId: string }>(handler: (value: T) => Promise<void>) =>
            async (value: T) => {
              if (forChannel(value.channelId) === transport) await handler(value);
            };
          return transport.poll?.(
            scoped(accept),
            pair && scoped(pair),
            react && scoped(react),
            approve && scoped(approve),
            interact && scoped(interact),
            acceptNew && scoped(acceptNew),
          );
        }),
      );
      const failed = results.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    },
    async receive(input) {
      return (
        (await forChannel(input.channelId)?.receive(input)) ?? {
          status: 404,
          body: { error: 'Channel is not configured.' },
        }
      );
    },
    async post(input) {
      const transport = forChannel(input.channelId);
      if (!transport) throw new Error('Channel is not configured.');
      return transport.post(input);
    },
    canDeliverLiteral(input) {
      return forChannel(input.channelId)?.canDeliverLiteral?.(input) ?? false;
    },
    async react(input) {
      return (await forChannel(input.channelId)?.react?.(input)) ?? 'unsupported';
    },
    async presence(input) {
      await forChannel(input.channelId)?.presence?.(input);
    },
    async progress(input) {
      const transport = forChannel(input.channelId);
      if (!transport?.progress) throw new Error('Channel progress is unavailable.');
      await transport.progress(input);
    },
    async pairing() {
      const transport = transports.findLast((transport) => transport.pairing);
      if (!transport?.pairing) throw new Error('QR pairing is unavailable.');
      return transport.pairing();
    },
    async unlink() {
      for (const transport of transports) await transport.unlink?.();
    },
    async cancelPairing(pairingId, restart) {
      const transport = transports.findLast((transport) => transport.cancelPairing);
      return (await transport?.cancelPairing?.(pairingId, restart)) ?? false;
    },
    async close() {
      const results = await Promise.allSettled(transports.map((transport) => transport.close()));
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('A channel could not close.');
    },
  };
}

export function createRegisteredMessagingTransport(
  id: string,
  source: Omit<MessagingTransport, 'receive'>,
): MessagingTransport {
  const channel = () => {
    const [current, extra] = source.channels;
    return !extra && current?.id === id ? current : undefined;
  };
  if (
    !/^[a-z][a-z0-9_-]{0,46}$/.test(id) ||
    ['telegram', 'whatsapp', 'web'].includes(id) ||
    !channel()
  ) {
    void source.close().catch(() => {});
    throw new Error('The additional transport did not provide a unique registered channel.');
  }
  let pollError: string | undefined;
  return {
    get channels(): MessagingChannel[] {
      const current = channel();
      if (!current) return [{ id, status: 'disabled', missing: [], allowedSenderIds: [] }];
      return [
        {
          ...current,
          requiresExplicitMessages: true,
          ...(pollError ? { available: false, error: pollError } : {}),
        },
      ];
    },
    onInput(listener) {
      source.onInput?.(listener);
    },
    async poll(_accept, _pair, react, approve, interact, acceptNew) {
      if (!channel()) return;
      if (!acceptNew) {
        pollError = 'The receiver does not support explicit channel messages.';
        return;
      }
      try {
        await source.poll?.(async () => {}, undefined, react, approve, interact, acceptNew);
        pollError = undefined;
      } catch {
        pollError = 'The registered channel could not poll.';
      }
    },
    async receive() {
      return { status: 404, body: { error: 'This channel does not accept webhooks.' } };
    },
    async post(input) {
      if (input.channelId !== id || !channel()) throw new Error('Channel is not configured.');
      return source.post(input);
    },
    ...(source.canDeliverLiteral && {
      canDeliverLiteral: (input) => source.canDeliverLiteral!(input),
    }),
    ...(source.react && { react: (input) => source.react!(input) }),
    ...(source.presence && { presence: (input) => source.presence!(input) }),
    ...(source.progress && { progress: (input) => source.progress!(input) }),
    close: () => source.close(),
  };
}
