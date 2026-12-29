import type { AgentSession, RuntimeContext, RuntimeResult } from '../ports/agent.ts';
import { ContextLimitError, ModelRequestError, OutputLimitError } from '../ports/agent.ts';
import { appPages } from '../shared/app-links.ts';
import { endsWithNoReplyLine, isNoReplyMarker, isQuietReply } from '../shared/quiet-reply.ts';
import {
  forgetSentMemory,
  type observerInstruction,
  type prepareSentMemory,
  type scheduledInstruction,
  type SentMemoryStore,
} from './prompt.ts';
import { isQuietNudgeReply, restates, stripToolMarkup, type turnReply } from './turn-reply.ts';
import type { TurnState } from './turn-state.ts';
import { dollars, type toolProgress } from './turn-tools.ts';

type Reply = ReturnType<typeof turnReply>;

export function turnSettle({
  state,
  context,
  dependencies,
  signal,
  progress,
  overBudget,
}: {
  state: TurnState;
  context: RuntimeContext;
  dependencies: { redactError?(text: string): string };
  signal: AbortSignal;
  progress: ReturnType<typeof toolProgress>;
  overBudget(): boolean;
}) {
  const paused = () =>
    `Paused at the ${dollars(context.checkIn!.budgetUsd)} check-in. Reply to keep going.`;
  const settlePrompt = async () => {
    await state.pendingReplies;
    signal.throwIfAborted();
    const toolFailure = progress.failure(dependencies.redactError ?? String);
    if (toolFailure) throw toolFailure;
    if (state.modelError)
      throw Object.assign(
        new (state.contextExhausted ? ContextLimitError : ModelRequestError)(
          `The model request failed: ${(dependencies.redactError ?? String)(state.modelError)}`,
        ),
        { failure: state.modelFailure },
      );
    if (state.modelIncomplete === 'context' && state.status === 'succeeded')
      throw new ContextLimitError(
        `The model response was cut off because its context is full. Choose a model with a larger context in ${appPages['/settings/models']}.`,
      );
    if (state.modelIncomplete && state.status === 'succeeded')
      throw new OutputLimitError(
        `The model response was cut off at its output limit. Say continue to pick up where it stopped, or choose a model with a larger output limit in ${appPages['/settings/models']}.`,
      );
    if (state.stopped && state.status === 'succeeded') throw new Error('The turn was stopped.');
    if (
      state.status === 'succeeded' &&
      (context.proactivity ? overBudget() : state.checkInStopped)
    ) {
      state.status = 'waiting_user';
      state.waitingFor = 'question';
      state.waitingMessage = paused();
      state.waitingReplyTo = undefined;
    }
  };
  return settlePrompt;
}

interface EndingTurn {
  state: TurnState;
  context: RuntimeContext;
  dependencies: { redactError?(text: string): string };
  signal: AbortSignal;
  session: AgentSession | undefined;
  sessionId: string;
  sentMemory: SentMemoryStore;
  speaks: boolean;
  coordinator: boolean;
  instruct(instruction: string): string;
  observer: ReturnType<typeof observerInstruction> | undefined;
  scheduled: ReturnType<typeof scheduledInstruction> | undefined;
  settlePrompt(): Promise<void>;
  scheduleBlocked(): string | undefined;
  isPlaceholder: Reply['isPlaceholder'];
  isSilent: Reply['isSilent'];
  mixesMarker: Reply['mixesMarker'];
  deliverReply: Reply['deliverReply'];
  appOutages: Map<string, string>;
  failedEmails: Map<string, { unsent: boolean; reason: string }>;
  preparedMemory: ReturnType<typeof prepareSentMemory> | undefined;
}

export async function endTurn(turn: EndingTurn): Promise<RuntimeResult> {
  const {
    state,
    context,
    dependencies,
    signal,
    session,
    speaks,
    coordinator,
    instruct,
    observer,
    scheduled,
    settlePrompt,
    scheduleBlocked,
    isPlaceholder,
    mixesMarker,
    deliverReply,
  } = turn;
  let silentSchedule = false;
  let nudgeFailure: string | undefined;
  let nudgeError: unknown;
  if (
    context.scheduledRun &&
    !context.proactivity &&
    !speaks &&
    state.status === 'succeeded' &&
    !state.stopped &&
    !state.reported &&
    !state.scheduleObserved
  ) {
    const undelivered = stripToolMarkup(state.finalText);
    const quietEnding = undelivered ? isQuietReply(undelivered) : state.silenced;
    if (!quietEnding && (undelivered || (!state.taskRecorded && !scheduleBlocked()))) {
      state.finalText = '';
      state.answered = false;
      let nudgeSucceeded = false;
      const quietSendsBefore = state.quietSends;
      try {
        await session!.prompt(
          instruct(
            `${state.silenced ? 'You ended this scheduled run with text after a send_message that said NO_REPLY, so nothing was sent to the owner.' : 'You ended this scheduled run without calling send_message, so nothing was sent to the owner.'}\nIf this schedule asks for a delivery in every run (such as a briefing, digest, reminder or report) or found an alert, useful result or blocker the owner asked for, call send_message now with the complete message for the owner, or ask_user when blocked on a necessary question. Otherwise—when this is a watch, check-in or background action with nothing to send—record the observation with nod schedule_record_observation if the schedule asks for one, then reply with NO_REPLY. If recording it shows a change the owner asked to hear about, call send_message with that change instead. Do not repeat any action you already took in this run.`,
          ),
          [],
          undefined,
          observer?.stable ?? scheduled?.stable,
        );
        await settlePrompt();
        nudgeSucceeded = true;
      } catch (error) {
        if (state.stopped || signal.aborted) throw error;
        nudgeError = error;
        nudgeFailure = (dependencies.redactError ?? String)(
          error instanceof Error ? error.message : String(error),
        ).slice(0, 1000);
        state.modelError = undefined;
        state.modelFailure = undefined;
        state.modelIncomplete = undefined;
        state.contextExhausted = false;
      }
      if (
        state.status === 'succeeded' &&
        !state.stopped &&
        !state.reported &&
        !state.scheduleObserved &&
        !scheduleBlocked()
      ) {
        const retryText = nudgeSucceeded ? stripToolMarkup(state.finalText) : '';
        const quietSend = state.quietSends > quietSendsBefore;
        const text =
          (retryText && !isPlaceholder(retryText) ? retryText : '') ||
          (quietSend ? '' : undelivered);
        const declined = nudgeSucceeded && (text ? isQuietNudgeReply(text) : state.silenced);
        const sent =
          !declined && text && !endsWithNoReplyLine(text) && (await deliverReply(text)).delivered;
        if (!declined && !sent && !state.lastReply) silentSchedule = !state.taskRecorded;
      }
    }
  }
  let askedAgain = false;
  if (
    coordinator &&
    !context.automatic &&
    state.silenced &&
    state.status === 'succeeded' &&
    !state.stopped &&
    !state.reported &&
    !state.acknowledged &&
    !state.lastReply &&
    !state.lastPresentation
  ) {
    askedAgain = true;
    state.speakNext = true;
    await session!.prompt(
      instruct(
        'You answered NO_REPLY, which Nod never shows, so the owner has no answer. Answer the owner now: reply in words, or use ask_user when blocked on a necessary question. Do not repeat any action you already took in this turn.',
      ),
      [],
      undefined,
    );
    await settlePrompt();
  }
  const unsentText =
    state.heldText || state.finalText || (state.answered || state.reported ? '' : state.lastNote);
  if (
    speaks &&
    state.status === 'succeeded' &&
    !state.stopped &&
    mixesMarker(unsentText) &&
    !restates(unsentText, state.lastReply)
  ) {
    state.finalText = '';
    state.finalDelivered = false;
    state.heldMarker = true;
    await session!.prompt(
      instruct(
        'Your text was not sent to the owner: it contains NO_REPLY, the signal for nothing to send. If nothing needs sending, reply with only NO_REPLY. If the owner needs that text, call send_message with it now: text that contains NO_REPLY reaches the owner only that way. Keep NO_REPLY only where it names something real, such as a sender: the next message is sent as written. Do not repeat any action you already took in this run.',
      ),
      [],
      undefined,
      scheduled?.stable,
    );
    await settlePrompt();
    state.lastNote = '';
  }
  if (
    context.taskContext &&
    !context.automatic &&
    !context.scheduledRun &&
    state.status === 'succeeded' &&
    !state.stopped &&
    !state.reported &&
    !state.taskRecorded &&
    !state.scheduleObserved &&
    !state.lastNote &&
    (!state.finalText || isNoReplyMarker(state.finalText))
  ) {
    try {
      await session!.prompt(
        instruct(
          'You ended this task without sending anything, so the owner has no result. Call send_message {intent:"final"} now with the result of the task, or with what blocked it and the closest next step. Use ask_user only when blocked on a necessary question.',
        ),
        [],
        undefined,
      );
      await settlePrompt();
    } catch (error) {
      if (state.stopped || signal.aborted) throw error;
      state.modelError = undefined;
      state.modelIncomplete = undefined;
      state.contextExhausted = false;
    }
  }
  if (
    speaks &&
    !context.proactivity &&
    state.status === 'succeeded' &&
    !state.answered &&
    !state.reported &&
    state.lastNote
  )
    await deliverReply(state.lastNote);
  const unanswered = askedAgain && !state.reported && !state.lastReply && !state.lastPresentation;
  return turnResult(turn, { silentSchedule, nudgeFailure, nudgeError, unanswered });
}

function turnResult(
  {
    state,
    context,
    sessionId,
    sentMemory,
    scheduleBlocked,
    isPlaceholder,
    isSilent,
    appOutages,
    failedEmails,
    preparedMemory,
  }: EndingTurn,
  {
    silentSchedule,
    nudgeFailure,
    nudgeError,
    unanswered,
  }: {
    silentSchedule: boolean;
    nudgeFailure: string | undefined;
    nudgeError: unknown;
    unanswered: boolean;
  },
): RuntimeResult {
  const result =
    context.taskContext &&
    state.finalText &&
    !state.finalDelivered &&
    state.finalText !== state.lastReply &&
    !isPlaceholder(state.finalText) &&
    !isSilent(state.finalText)
      ? state.finalText
      : undefined;
  const spokenReply = result || state.lastReply;
  const undeliveredAnswer = isSilent(state.finalText) ? '' : state.finalText;
  const answer =
    context.taskContext && state.status === 'succeeded'
      ? state.finalDelivered
        ? state.lastReply
        : undeliveredAnswer
      : '';
  state.waitingForUser = state.status !== 'succeeded';
  state.completed = true;
  const unread =
    context.scheduledRun &&
    !context.proactivity &&
    !spokenReply &&
    !state.lastPresentation &&
    !state.reported &&
    !state.taskRecorded &&
    !state.appActed
      ? appOutages.values().next().value
      : undefined;
  const emailReasons = [...failedEmails.values()]
    .sort((a, b) => Number(a.unsent) - Number(b.unsent))
    .map((email) => email.reason);
  const blocked = [...new Set([...emailReasons, scheduleBlocked() ?? unread])]
    .filter(Boolean)
    .join('\n');
  if (state.status === 'succeeded' && blocked && !state.scheduleCompleted)
    return {
      status: 'failed',
      error: blocked,
      failure: state.scheduledReadFailure ? 'connection_service' : 'unknown',
    };
  if (state.status === 'succeeded' && unanswered)
    return {
      status: 'failed',
      error: 'The model gave no answer to the owner, even after Nod asked it again.',
    };
  if (state.status === 'succeeded' && silentSchedule)
    return {
      status: 'failed',
      error: nudgeFailure
        ? `This run finished without sending a message: the model ended without one, and asking it again failed: ${nudgeFailure}`
        : 'This run finished without sending a message: the model ended without one, even after Nod asked it again.',
      failure: 'no_message',
      ...(nudgeError !== undefined ? { cause: nudgeError } : {}),
    };
  if (state.compactedDuringTurn) forgetSentMemory(sessionId, sentMemory);
  else preparedMemory?.commit();
  return {
    status: state.status,
    ...(state.status === 'succeeded' && blocked
      ? {
          error: `Nod says it finished another way after this failed: ${blocked.slice(0, 2000)}`,
        }
      : {}),
    ...(result ? { result } : {}),
    ...(spokenReply ? { spokenReply } : {}),
    ...(answer ? { completed: answer } : {}),
    ...(state.waitingFor ? { waitingFor: state.waitingFor } : {}),
    ...(state.waitingMessage ? { message: state.waitingMessage } : {}),
    ...(state.waitingMessage && state.waitingReplyTo
      ? { replyToMessageId: state.waitingReplyTo }
      : {}),
    ...(state.waitingPresentation ? { presentation: state.waitingPresentation } : {}),
    ...(state.answerChoices ? { answerChoices: state.answerChoices } : {}),
    ...(state.handoffBrowserId ? { handoffBrowserId: state.handoffBrowserId } : {}),
  };
}
