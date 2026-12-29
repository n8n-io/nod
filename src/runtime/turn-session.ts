import { randomUUID } from 'node:crypto';
import type {
  Agent,
  AgentEvent,
  AgentSessionOptions,
  AgentTool,
  RuntimeContext,
} from '../ports/agent.ts';
import type { WorkspaceSession } from '../ports/computer.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import {
  forgetSentMemory,
  languageInstruction,
  steeredInstruction,
  type SentMemoryStore,
} from './prompt.ts';
import type { turnAttachments } from './turn-attachments.ts';
import { stripToolMarkup, type turnReply } from './turn-reply.ts';
import type { TurnState } from './turn-state.ts';
import { imageBudget, type toolProgress } from './turn-tools.ts';

type Attachments = ReturnType<typeof turnAttachments>;
type Reply = ReturnType<typeof turnReply>;

interface SessionTurn {
  state: TurnState;
  agent: Agent;
  context: RuntimeContext;
  dependencies: {
    redactError?(text: string): string;
    keepWarm?(threadId: string): Promise<boolean>;
  };
  execution: ExecutionScope;
  sessionId: string;
  threadId: string;
  coordinator: boolean;
  speaks: boolean;
  progress: ReturnType<typeof toolProgress>;
  sentMemory: SentMemoryStore;
  system: Pick<AgentSessionOptions, 'systemPrompt' | 'sharedSystemPrompt'>;
  owner: string;
  compactInstructions: AgentSessionOptions['compactInstructions'];
  tools: AgentTool[];
  workspace: WorkspaceSession;
  sandboxTool(source: ExecutionScope, cwd: string): AgentSessionOptions['runTool'];
  takeMessages: RuntimeContext['takeMessages'];
  countUsage(event: AgentEvent): void;
  instruct(instruction: string): string;
  inline: Attachments['inline'];
  nativeAudio: Attachments['nativeAudio'];
  flushText: Reply['flushText'];
  isSilent: Reply['isSilent'];
  queueStreamReply: Reply['queueStreamReply'];
  completeStream: Reply['completeStream'];
}

function nextMessages({
  state,
  context,
  execution,
  instruct,
  inline,
  nativeAudio,
  takeMessages,
}: SessionTurn & {
  takeMessages: NonNullable<RuntimeContext['takeMessages']>;
}): NonNullable<AgentSessionOptions['nextMessages']> {
  return async (step?: { ending: boolean }) => {
    const budget = { left: imageBudget };
    const messages = [];
    const incoming = await takeMessages();
    if (incoming.length) {
      state.requestRevision++;
      state.finalDelivered = false;
      context.memoryBrief = undefined;
      state.checkInSpent = state.checkInPlan = state.checkInStrikes = 0;
      state.owed = [...state.owed, ...incoming.map((message) => message.id)];
      state.owedRefused = false;
    }
    for (const [index, message] of incoming.entries()) {
      const batch = { index, total: incoming.length };
      const { images, omitted, analysis } = await inline(message.attachments, message.text, budget);
      const fallback = instruct(steeredInstruction(message, omitted, analysis, batch));
      const audio = nativeAudio(message.attachments, fallback);
      messages.push({
        text: audio
          ? instruct(
              steeredInstruction(
                { ...message, text: message.audioCaption ?? message.text },
                omitted,
                analysis,
                batch,
              ),
            )
          : fallback,
        images,
        ...(audio ? { audio } : {}),
      });
    }
    if (messages.length) {
      state.pendingReplies = state.pendingReplies.then(() =>
        context.emit('steered', '', { execution }).catch(() => {}),
      );
      void state.pendingReplies.catch(() => {});
    }
    const language =
      step?.ending && !incoming.length ? undefined : await context.currentLanguage?.();
    if (language?.owner && language.owner.at !== context.conversationLanguage?.owner?.at) {
      context.conversationLanguage = language;
      if (!incoming.length)
        messages.push({ text: instruct(languageInstruction(language)), images: [] });
    }
    return messages;
  };
}

function onEvent({
  state,
  context,
  dependencies,
  execution,
  sessionId,
  speaks,
  sentMemory,
  countUsage,
  flushText,
  isSilent,
  queueStreamReply,
  completeStream,
}: SessionTurn): AgentSessionOptions['onEvent'] {
  return (event) => {
    countUsage(event);
    if (event.type === 'provider_usage' && event.usage.operation === 'compaction') {
      state.compactedDuringTurn = true;
      forgetSentMemory(sessionId, sentMemory);
    }
    if (
      state.finalDelivered &&
      ['message_start', 'text_delta', 'thinking', 'message_end', 'final'].includes(event.type)
    )
      return;
    if (event.type === 'thinking' && !state.stopped) {
      const thought = (dependencies.redactError ?? String)(event.title).replace(/\s+/g, ' ');
      state.pendingReplies = state.pendingReplies.then(() =>
        context.emit('thought', thought, { execution }).catch(() => {}),
      );
      void state.pendingReplies.catch(() => {});
    }
    if (event.type === 'retry' && !state.stopped) {
      const retry = `${event.model} failed, trying again (${event.attempt} of ${event.attempts})`;
      state.pendingReplies = state.pendingReplies.then(() =>
        context.emit('retry', retry, { execution }).catch(() => {}),
      );
      void state.pendingReplies.catch(() => {});
    }
    if (event.type === 'fallback' && event.to !== state.fallbackNoted) {
      state.fallbackNoted = event.to;
      const note = `${event.from} failed, so this used ${event.to}.`;
      state.pendingReplies = state.pendingReplies.then(() =>
        context.emit('retry', note, { execution }).catch(() => {}),
      );
      void state.pendingReplies.catch(() => {});
    }
    if (event.type === 'message_start') {
      completeStream();
      state.streamId = randomUUID();
      state.modelError = undefined;
      state.contextExhausted = false;
    }
    if (event.type === 'message_end') {
      if (event.status === 'succeeded') {
        state.modelError = undefined;
        state.modelIncomplete = undefined;
      }
      if (event.status === 'incomplete')
        state.modelIncomplete = event.contextExhausted ? 'context' : 'output';
      flushText();
      const handsOff =
        !context.taskContext &&
        !state.owed.length &&
        (event.beforeTool === 'task' || (event.beforeTool === 'skills' && !state.spoke));
      const text =
        state.streamSubmitted || state.stopped || handsOff ? '' : state.streamedText.trim();
      if (
        text &&
        !state.modelError &&
        (event.status === undefined || event.status === 'succeeded')
      ) {
        if (state.speakNext || state.owed.length) {
          queueStreamReply(text, state.streamId ?? randomUUID());
          state.lastNote = '';
          state.owed = [];
        } else {
          state.lastNote = text;
          const step = (dependencies.redactError ?? String)(text.split('\n')[0]!).replace(
            /\s+/g,
            ' ',
          );
          state.pendingReplies = state.pendingReplies.then(() =>
            context.emit('step', step, { execution }).catch(() => {}),
          );
          void state.pendingReplies.catch(() => {});
        }
      }
      state.speakNext = false;
      completeStream();
    }
    if (event.type === 'error') {
      state.modelError = event.message;
      state.contextExhausted = event.contextExhausted === true;
      state.modelFailure = event.failure;
    }
    if (event.type === 'final') {
      state.modelError = undefined;
      state.modelIncomplete = undefined;
      state.finalText = context.taskContext ? stripToolMarkup(event.text) : event.text.trim();
      state.answered ||= Boolean(state.finalText) && !isSilent(state.finalText);
      if ((context.scheduledRun || context.automatic) && isSilent(state.finalText))
        state.lastNote = '';
    }
    if (state.stopped || !speaks) return;
    if (event.type === 'text_delta') {
      state.streamId ??= randomUUID();
      state.bufferedText += event.text;
      if (/[.!?\n]\s*$/.test(state.bufferedText)) flushText(true);
    }
    if (event.type === 'final') {
      state.pendingReplies = state.pendingReplies.then(() =>
        context.emit('final', '', { execution }).catch(() => {}),
      );
      if (state.taskStartRevision === state.requestRevision && !state.owed.length)
        state.streamSubmitted = true;
      else queueStreamReply(event.text, state.streamId ?? randomUUID());
    }
  };
}

export function openSession(turn: SessionTurn) {
  const {
    state,
    agent,
    context,
    dependencies,
    execution,
    sessionId,
    threadId,
    coordinator,
    progress,
    system,
    owner,
    compactInstructions,
    tools,
    workspace,
    sandboxTool,
    takeMessages,
  } = turn;
  return agent.open({
    ...execution,
    ...(context.model ? { model: context.model } : {}),
    ...(!context.modelChosen && (context.taskContext || coordinator || context.proactivity)
      ? { lighterEffort: true }
      : {}),
    automatic: Boolean(context.automatic),
    contextRestart: context.contextRestart,
    ...(context.proactivity ? { restricted: true } : {}),
    newRequest: !context.resumed,
    ...(context.scheduleCache ? { scheduleCache: context.scheduleCache } : {}),
    ...(sessionId === threadId && !context.proactivity && dependencies.keepWarm
      ? { keepWarm: () => dependencies.keepWarm!(threadId) }
      : {}),
    ...system,
    ownerContext: owner,
    compactInstructions,
    tools,
    workspace,
    ...(context.readAudio ? { readAudio: context.readAudio } : {}),
    timeZone: context.timeZone,
    runTool: sandboxTool(execution, workspace.path),
    shouldStop: (results) => {
      if (state.stopped || state.finalDelivered) return true;
      if (progress.stopped(results)) return true;
      if (state.checkInBlocked) state.checkInStrikes++;
      state.checkInBlocked = false;
      return (state.checkInStopped = state.checkInStrikes >= 2);
    },
    nextMessages: takeMessages && nextMessages({ ...turn, takeMessages }),
    onEvent: onEvent(turn),
  });
}
