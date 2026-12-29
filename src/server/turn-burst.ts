import { refresh } from './events.ts';
import { loadMessage, takeQueuedMessages, type loadTurnContext } from './turn-context.ts';
import type { TurnRun } from './turn-run.ts';

export function createTurnBurst(run: TurnRun) {
  const { turn, turnId, ownerMessageIds, burst } = run;
  const merged = (id: string) => (burst.includes(id) ? burst.at(-1)! : id);
  const ownerRequest = (request: unknown) => {
    if (request !== undefined) {
      if (typeof request !== 'string' || !ownerMessageIds.includes(request))
        throw new Error(
          'request must be currentMessageId or the messageId of an owner message sent while you worked.',
        );
      return merged(request);
    }
    if (new Set(ownerMessageIds.map(merged)).size > 1)
      throw new Error(
        'The owner sent several messages during this turn. Set request to the messageId of the one this work serves.',
      );
    return run.sourceMessageId;
  };
  const mergeBurst = async (
    loaded: Awaited<ReturnType<typeof loadTurnContext>>,
    prompt: string,
  ) => {
    let initialPrompt = prompt;
    const extra = await takeQueuedMessages(turnId, turn.session_id, turn.channel);
    if (extra.length) {
      run.sourceMessageId = extra.at(-1)!.id;
      ownerMessageIds.push(...extra.map((message) => message.id));
      burst.push(...extra.map((message) => message.id));
      const parts = [{ text: initialPrompt, audioCaption: loaded.audioCaption }];
      for (const message of extra) {
        const loadedExtra = await loadMessage(message.id);
        loaded.uploads.push(...loadedExtra.uploads);
        loaded.inputAttachments.push(...loadedExtra.inputAttachments);
        loaded.voice ||= loadedExtra.voice;
        loaded.replyTo ??= loadedExtra.replyTo;
        parts.push({ text: message.text, audioCaption: loadedExtra.audioCaption });
      }
      const join = (lines: string[]) => lines.filter((part) => part.trim()).join('\n');
      initialPrompt = join(parts.map((part) => part.text));
      if (parts.some((part) => part.audioCaption !== undefined))
        loaded.audioCaption = join(parts.map((part) => part.audioCaption ?? part.text));
      refresh();
    }
    return initialPrompt;
  };
  return { ownerRequest, mergeBurst };
}
