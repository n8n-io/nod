import type { MessagingTransport } from '../../ports/messaging.ts';
import { cedarChannel } from '../../shared/cedar-channel.ts';

export function createCedarTransport(): Omit<MessagingTransport, 'receive'> {
  return {
    channels: [
      {
        id: cedarChannel.id,
        status: 'configured',
        accountId: cedarChannel.accountId,
        allowedSenderIds: [cedarChannel.senderId],
        missing: [],
        supportsApprovalButtons: true,
        supportsAttachments: true,
      },
    ],
    async post(input) {
      if (input.accountId !== cedarChannel.accountId || !input.deliveryId)
        throw new Error('Cedar delivery is missing its saved conversation message.');
      return { id: input.deliveryId, ...(input.approval && { approvalButtons: true as const }) };
    },
    async react(input) {
      input.signal?.throwIfAborted();
      return input.accountId === cedarChannel.accountId ? 'sent' : 'unsupported';
    },
    async close() {},
  };
}
