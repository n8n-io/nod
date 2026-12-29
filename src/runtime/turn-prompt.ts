import type { AgentSession, RuntimeContext } from '../ports/agent.ts';
import {
  compactHistory,
  compactMemory,
  firstInstruction,
  forgetSentMemory,
  observerInstruction,
  prepareSentMemory,
  scheduledInstruction,
  type SentMemoryStore,
} from './prompt.ts';
import { currentUserTime } from './time-context.ts';
import type { turnAttachments } from './turn-attachments.ts';

type Attachments = ReturnType<typeof turnAttachments>;

export async function firstPrompt({
  context,
  session,
  sessionId,
  sentMemory,
  sourceReads,
  instruct,
  inline,
  nativeAudio,
}: {
  context: RuntimeContext;
  session: AgentSession;
  sessionId: string;
  sentMemory: SentMemoryStore;
  sourceReads: string | undefined;
  instruct(instruction: string): string;
  inline: Attachments['inline'];
  nativeAudio: Attachments['nativeAudio'];
}) {
  const resumed = session.resumed;
  const compact = session.compactContext === true;
  const { images, omitted, analysis } = await inline(context.attachments, context.prompt);
  const memoryMode =
    context.proactivity || context.scheduleCache || context.automatic
      ? 'skip'
      : resumed
        ? 'reuse'
        : 'record';
  if (compact || !resumed) forgetSentMemory(sessionId, sentMemory);
  const preparedMemory =
    !compact && context.memoryBrief
      ? prepareSentMemory(sessionId, context.memoryBrief, memoryMode, sentMemory, context.history)
      : undefined;
  const requestContext = compact
    ? {
        ...context,
        history: compactHistory(context.history),
        relatedConversation: undefined,
        tasks: [],
        memoryBrief: context.memoryBrief && compactMemory(context.memoryBrief),
      }
    : preparedMemory
      ? {
          ...context,
          memoryBrief: preparedMemory.brief,
        }
      : context;
  const observer = context.proactivity
    ? observerInstruction(
        requestContext,
        resumed && !compact,
        currentUserTime(context.timeZone),
        sourceReads,
      )
    : undefined;
  const scheduled =
    !context.proactivity && context.scheduleCache
      ? scheduledInstruction(
          requestContext,
          resumed && !compact,
          omitted,
          currentUserTime(context.timeZone),
          analysis,
        )
      : undefined;
  const fallback =
    observer?.text ??
    scheduled?.text ??
    instruct(firstInstruction(requestContext, resumed && !compact, omitted, analysis));
  const audio = nativeAudio(context.attachments, fallback);
  const nativeContext = audio
    ? {
        ...requestContext,
        prompt: context.audioCaption ?? context.prompt,
      }
    : requestContext;
  await session!.prompt(
    audio
      ? instruct(firstInstruction(nativeContext, resumed && !compact, omitted, analysis))
      : fallback,
    images,
    audio,
    audio ? undefined : (observer?.stable ?? scheduled?.stable),
  );
  return { observer, scheduled, preparedMemory };
}
