import { scheduleRunText } from '../shared/presentation.ts';
import { answerChoicesSchema, questionWithChoices } from '../shared/answer-choices.ts';
import { logFailure } from './failure-log.ts';
import { isQuietReply } from '../shared/quiet-reply.ts';
import { afterRollback } from './transaction.ts';
import { refresh } from './events.ts';
import { SpeechLanguageError } from './speech.ts';
import type { GeneratedAudio } from '../ports/speech.ts';
import type { RuntimeResult } from '../ports/agent.ts';
import { ModelRequestError } from '../ports/agent.ts';
import { spendingLimitReached } from './ledger.ts';
import type { createCardInteractions } from './card-interactions.ts';
import {
  failTurn,
  finishTurn,
  insertAssistantMessage,
  offlineFailure,
  scheduleRunNotice,
  tookOutsideAction,
} from './turn-records.ts';
import type { ThreadDependencies } from './turn-context.ts';
import type { createTurnPost } from './turn-post.ts';
import type { TurnRun } from './turn-run.ts';
import type { createFenced } from './turn-tools.ts';
import type { startTurnWatch } from './turn-watch.ts';

type TurnSettle = ReturnType<typeof createTurnPost> &
  Pick<ReturnType<typeof startTurnWatch>, 'timeoutFailure'> & {
    fenced: ReturnType<typeof createFenced>;
    cardInteractions: ReturnType<typeof createCardInteractions>;
    taskContext: Awaited<ReturnType<NonNullable<ThreadDependencies['taskContext']>>> | undefined;
    selectedModel: { provider?: Parameters<typeof offlineFailure>[1] } | undefined;
    providerChannel: string;
  };

type QuestionSpeech = {
  result: RuntimeResult;
  questionText: string | undefined;
  answerChoices: ReturnType<typeof answerChoicesSchema.parse> | undefined;
  finalReply: TurnRun['replies'][number] | undefined;
};

async function turnResult(run: TurnRun, ran: RuntimeResult, tools: TurnSettle) {
  const { dependencies, ref, turnId, threadId, replies, filed, shared } = run;
  const { post, taskContext, selectedModel } = tools;
  const result: RuntimeResult =
    ran.failure === 'no_message' && (await tookOutsideAction(turnId, threadId))
      ? { status: 'succeeded' }
      : ran;
  if (
    result.status === 'failed' &&
    result.failure === 'no_message' &&
    result.cause !== undefined &&
    (result.cause instanceof ModelRequestError ||
      (result.cause instanceof Error && result.cause.message === spendingLimitReached) ||
      Boolean(offlineFailure(result.cause, selectedModel?.provider)))
  )
    throw result.cause;
  if (!['succeeded', 'failed', 'waiting_credentials', 'waiting_user'].includes(result.status))
    throw new Error('Invalid turn result.');
  if (taskContext && result.status === 'succeeded' && result.result)
    await post(result.result, shared.splice(0));
  if (
    taskContext?.assigned &&
    result.status === 'succeeded' &&
    !replies.length &&
    (run.assignmentResult || result.completed)
  )
    await post(run.assignmentResult || result.completed!, shared.splice(0));
  if (shared.length && (result.status === 'succeeded' || !result.message)) {
    const files = shared.splice(0);
    filed.push({ id: await post('', files), name: files.map(({ name }) => name).join(', ') });
  }
  const finish = replies.findLast(({ text }) => !isQuietReply(text));
  const finishMessageId = finish?.id ?? filed.at(-1)?.id;
  const delivered =
    [result.completed, finish?.text]
      .map((text) => text?.trim())
      .find((text) => text && !isQuietReply(text)) ??
    filed.at(-1)?.name ??
    '';
  if (
    taskContext
      ? result.completed || result.status === 'succeeded'
      : result.status === 'succeeded' && (await dependencies.taskContext?.(ref))
  )
    await dependencies.settleTask?.(ref, delivered, finishMessageId);
  return result;
}

async function questionSpeech(run: TurnRun, tools: TurnSettle, question: QuestionSpeech) {
  const { dependencies, ref, turnId, threadId, signal, current, artifacts } = run;
  const { fenced } = tools;
  const { result, questionText, answerChoices, finalReply } = question;
  let questionAudio: GeneratedAudio | undefined;
  const speechText = (
    questionText && answerChoices
      ? questionWithChoices(questionText, answerChoices)
      : (questionText ?? finalReply?.text)
  )
    ?.replace(/```[\s\S]*?```/g, '')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/:[ \t]*$/gm, '')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, '')
    .replace(/(\*\*|__|`)(.*?)\1/g, '$2')
    .trim();
  if (
    (result.status === 'succeeded' || questionText) &&
    run.ownerMessage &&
    speechText &&
    speechText.length <= 4096 &&
    !run.explicitAudio &&
    dependencies.speech.configured
  ) {
    try {
      const mode = await dependencies.audioReplies?.();
      if (mode === 'always' || (mode === 'voice' && run.voice)) {
        const audio = await fenced(() => dependencies.speech.synthesize(speechText, signal))();
        if (questionText) questionAudio = audio;
        else if (finalReply) {
          await current(async (client) => {
            const artifact = await artifacts.storeArtifact(
              audio.bytes,
              audio.fileName,
              audio.mimeType,
              threadId,
              client,
            );
            await insertAssistantMessage(
              client,
              ref,
              '',
              [artifact],
              undefined,
              finalReply.id,
              undefined,
              undefined,
              dependencies.analytics,
            );
          });
          refresh();
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof SpeechLanguageError))
        logFailure('speech_reply_failed', error, { threadId, turnId });
    }
  }
  return questionAudio;
}

export async function settleTurn(run: TurnRun, ran: RuntimeResult, tools: TurnSettle) {
  const { turn, dependencies, ref, turnId, threadId, signal, current, artifacts, replies, shared } =
    run;
  const {
    fetchPresentationAssets,
    storePresentationAssets,
    timeoutFailure,
    cardInteractions,
    taskContext,
    providerChannel,
  } = tools;
  const result = await turnResult(run, ran, tools);
  const finalReply = result.spokenReply
    ? replies.findLast(({ source }) => source.trim() === result.spokenReply!.trim())
    : replies.at(-1);
  const questionText =
    result.status === 'waiting_user' &&
    (result.waitingFor ?? 'question') === 'question' &&
    !result.handoffBrowserId
      ? result.message
      : undefined;
  const answerChoices =
    questionText && result.answerChoices
      ? answerChoicesSchema.parse(result.answerChoices)
      : undefined;
  const questionPresentation =
    questionText && result.presentation ? result.presentation : undefined;
  const questionPresentationAssets = questionPresentation
    ? await fetchPresentationAssets(questionPresentation)
    : undefined;
  const questionAudio = await questionSpeech(run, tools, {
    result,
    questionText,
    answerChoices,
    finalReply,
  });
  const questionCleanup: Array<() => Promise<void>> = [];
  let questionRolledBack = false;
  await current(async (client) => {
    afterRollback(client, () => {
      questionRolledBack = true;
    });
    if (result.status === 'failed') return;
    if (result.status === 'succeeded') {
      await cardInteractions.fulfillSession(client, turn.session_id);
      if (!(await finishTurn(client, turnId, 'succeeded', { error: result.error }))) return;
      const notice = await scheduleRunNotice(client, turnId, { outcome: 'ran' });
      if (notice?.type === 'schedule-run')
        await insertAssistantMessage(
          client,
          ref,
          scheduleRunText(notice),
          [],
          undefined,
          undefined,
          notice,
        );
      if (
        (turn.source === 'user' || turn.source === 'resume') &&
        !turn.background &&
        !turn.bot_id &&
        providerChannel === 'web'
      )
        await dependencies.phoneOfferAnswered?.(client, turnId);
      return;
    }
    const waiting = await finishTurn(client, turnId, 'waiting', {
      waitingReason:
        result.status === 'waiting_credentials' ? 'credentials' : (result.waitingFor ?? 'question'),
      handoffBrowserId: result.handoffBrowserId,
    });
    if (waiting && result.message) {
      if (questionAudio)
        shared.push(
          await artifacts.storeArtifact(
            questionAudio.bytes,
            questionAudio.fileName,
            questionAudio.mimeType,
            threadId,
            client,
          ),
        );
      const storedPresentation = questionPresentationAssets
        ? await storePresentationAssets(
            client,
            questionPresentation,
            questionPresentationAssets,
            questionCleanup,
          )
        : undefined;
      const messageId = await insertAssistantMessage(
        client,
        ref,
        result.message,
        shared.splice(0),
        undefined,
        result.replyToMessageId,
        storedPresentation,
        answerChoices,
        dependencies.analytics,
      );
      if (answerChoices) {
        await cardInteractions.openInteraction(client, {
          threadId,
          messageId,
          turnId,
          sessionId: turn.session_id,
          taskId: taskContext?.id ?? null,
          taskRevision: taskContext?.revision ?? null,
          options: answerChoices.options.map((opt) => ({
            id: opt.id,
            label: opt.label,
            ...(opt.description ? { description: opt.description } : {}),
          })),
          multiple: answerChoices.multiple,
        });
      }
      if (result.status === 'waiting_credentials' || result.waitingFor === 'credentials')
        await dependencies.bindVerificationQuestion?.(turnId, messageId, client);
    }
  }).catch(async (error) => {
    if (questionRolledBack) await Promise.allSettled(questionCleanup.map((remove) => remove()));
    if (!signal.aborted || run.timeoutKind) throw error;
  });
  if (run.timeoutKind) {
    run.outcome = 'failed';
    const limit = timeoutFailure();
    await failTurn(turnId, dependencies.present, limit.message, {
      expected: true,
      failure: 'unknown',
      cause: limit.cause,
    });
    return;
  }
  run.settledTurn = true;
  if (result.status === 'failed' && !signal.aborted) {
    run.outcome = 'failed';
    run.failure = result.failure === 'connection_service' ? 'connection_service' : 'unknown';
    const error = result.error ?? 'A scheduled app read failed.';
    await failTurn(turnId, dependencies.present, error, {
      expected: true,
      failure: run.failure,
      cause: { reason: error.slice(0, 2_000) },
    });
    return;
  }
  run.outcome = signal.aborted ? 'cancelled' : result.status;
  if (run.outcome === 'waiting_credentials') run.waitingReason = 'credentials';
  else if (run.outcome === 'waiting_user') run.waitingReason = result.waitingFor ?? 'question';
}
