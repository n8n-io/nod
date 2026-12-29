import type { ReplyDelivery } from './turn.ts';

export function sendResult(delivery: ReplyDelivery) {
  if (delivery.quiet)
    return {
      ...delivery,
      message: delivery.held
        ? 'Not sent yet: this message contains NO_REPLY, the signal for nothing to send. If nothing needs sending, finish with no additional text. If the owner needs this message, call send_message again without the signal. Keep NO_REPLY only where it names something real, such as a sender: the next message is sent as written.'
        : 'Not sent: NO_REPLY is never shown to the owner. In a scheduled run with nothing to send, finish with no additional text. Otherwise call send_message again with a real answer in words.',
    };
  if (delivery.withheld)
    return {
      ...delivery,
      message:
        'Not sent: a scheduled message needs words, not only symbols. If the owner needs it, call send_message again with the message in words; otherwise finish with no additional text.',
    };
  const outcome = {
    none: 'The text answer is already visible to the owner.',
    original: 'The visual and accompanying text are already visible to the owner.',
  }[delivery.presentation];
  return {
    ...delivery,
    message: `${outcome} If this completes the request, finish with no additional text. Continue only for substantive new results, caveats or remaining work; do not announce or recap delivery.`,
  };
}
