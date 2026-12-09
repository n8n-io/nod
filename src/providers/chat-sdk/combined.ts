import type { MessagingTransport } from '../../ports/messaging.ts';

export function combineMessagingTransports(
  ...transports: MessagingTransport[]
): MessagingTransport {
  const forChannel = (id: string) =>
    transports.findLast((transport) => transport.channels.some((channel) => channel.id === id));
  const offers = (capability: keyof MessagingTransport) =>
    transports.some((transport) => transport[capability]);
  const combined: MessagingTransport = {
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
    async poll(accept, pair, react, approve, interact) {
      const results = await Promise.allSettled(
        transports.map((transport) => transport.poll?.(accept, pair, react, approve, interact)),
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
    async unlink() {
      for (const transport of transports) await transport.unlink?.();
    },
    async close() {
      const results = await Promise.allSettled(transports.map((transport) => transport.close()));
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('A channel could not close.');
    },
  };
  if (offers('react'))
    combined.react = async (input) =>
      (await forChannel(input.channelId)?.react?.(input)) ?? 'unsupported';
  if (offers('presence'))
    combined.presence = async (input) => {
      await forChannel(input.channelId)?.presence?.(input);
    };
  if (offers('progress'))
    combined.progress = async (input) => {
      const transport = forChannel(input.channelId);
      if (!transport?.progress) throw new Error('Channel progress is unavailable.');
      await transport.progress(input);
    };
  if (offers('pairing'))
    combined.pairing = async () => {
      const transport = transports.findLast((transport) => transport.pairing);
      return transport!.pairing!();
    };
  if (offers('cancelPairing'))
    combined.cancelPairing = async (pairingId, restart) => {
      const transport = transports.findLast((transport) => transport.cancelPairing);
      return (await transport!.cancelPairing!(pairingId, restart)) ?? false;
    };
  return combined;
}
