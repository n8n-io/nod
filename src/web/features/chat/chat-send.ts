import type { Dispatch, SetStateAction } from 'react';
import type { AppState, Artifact, Message, SubmitMessageResponse } from '../../../shared/contracts';
import type { QuestionAnswer } from '../../../shared/answer-choices';
import { classifyVerificationReply, securityCodeIn } from '../../../shared/verification-code';
import type { ComposerSendResult } from './composer';
import type { Bot } from '../../lib/bots';
import { api, apiResponse, ApiError, errorMessage, responseError } from '../../lib/api';
import { analyticsForCurrentSession } from '../../lib/analytics';
import { recordingSource } from '../../lib/recording';
import type { ImagePreview } from '../../components/attachment-images';

export type ComposerReply = NonNullable<Message['replyTo']> & {
  answerQuestion?: true;
  from?: string;
};

type Ref<T> = { current: T };

export type ChatSendOptions = {
  value: string;
  attachments: Artifact[];
  reply?: ComposerReply | null;
  source?:
    | 'composer'
    | 'task_card'
    | 'ask_nod'
    | 'pass'
    | 'task_reply'
    | 'answer_choice'
    | 'approval_card';
  recording?: File;
  questionAnswer?: QuestionAnswer;
  displayText?: string;
  approvalAnswer?: { approvalId: string; approved: boolean };
  inlineError?: boolean;
  mentions?: Message['mentions'];
};

type SendRetry = {
  id: string;
  threadId: string;
  signature: string;
  plainSignature: string;
  replyId?: string;
  retired?: boolean;
  warned?: boolean;
  recording?: File;
  body?: string;
};

export type ChatSendContext<Visit> = {
  welcoming: boolean;
  replyTo: ComposerReply | null | undefined;
  unavailableQuestions: ReadonlySet<string>;
  allMessages: Message[];
  persistedMessages: Message[];
  state: AppState;
  threadId: string;
  chat: Bot | undefined;
  aroundScope: string;
  refresh(): Promise<void>;
  taskReply: Ref<string | null>;
  unreadPositioned: Ref<Visit | 'target'>;
  currentUnreadVisit: Ref<Visit>;
  recordingIds: Ref<WeakMap<File, string>>;
  retry: Ref<SendRetry | null>;
  acknowledgedIds: Ref<ReadonlySet<string>>;
  audioPreviews: Ref<Map<string, string>>;
  sendQueue: Ref<Promise<boolean>>;
  sendCount: Ref<number>;
  pendingSends: Ref<number>;
  outstandingSends: Ref<number>;
  historyVersion: Ref<number>;
  stickToBottom: Ref<boolean>;
  activeReplySends: Ref<Map<string, Set<{ retired: boolean }>>>;
  clearedHistory: Ref<{ at: string | undefined }>;
  hiddenMessageIds: Ref<ReadonlySet<string>>;
  hiddenHistory: Ref<{ epoch: number }>;
  threadRef: Ref<string>;
  setError: Dispatch<SetStateAction<string>>;
  setReplyTo: Dispatch<SetStateAction<ComposerReply | null | undefined>>;
  setUnavailableQuestions: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setOptimistic: Dispatch<
    SetStateAction<Array<{ threadId: string; message: Message; audio?: ImagePreview }>>
  >;
  setLoadingHistory: Dispatch<SetStateAction<boolean>>;
  setSending: Dispatch<SetStateAction<boolean>>;
  releaseRead(): void;
  replyNeedsValidation(id: string): boolean;
  retireReplyTarget(id: string): void;
  confirmReplyTarget(id: string, epoch: number): void;
};

type SendResult = ComposerSendResult & { error?: string; questionUnavailable?: true };

type SendDraft = {
  value: string;
  attachments: Artifact[];
  reply: ComposerReply | null | undefined;
  source: NonNullable<ChatSendOptions['source']>;
  recording: File | undefined;
  questionAnswer: QuestionAnswer | undefined;
  displayText: string | undefined;
  approvalAnswer: ChatSendOptions['approvalAnswer'];
  mentions: Message['mentions'];
  replyId: string | undefined;
  cardChoice: boolean;
  directAnswer: boolean;
  silentError: boolean;
  captureAnalytics: ReturnType<typeof analyticsForCurrentSession>;
  sentThread: string;
  sentChatClearedAt: string | null;
  activeReply: { retired: boolean };
  replyRetired(): boolean;
  verificationRequests: NonNullable<AppState['verificationRequests']>;
  explicitVerification: boolean;
  privateVerification: boolean;
  verificationRequestId: string | undefined;
  recordingKey: File | undefined;
  attachmentIds: string[];
  plainSignature: string | null;
  signature: string | null;
  previousAttempt: SendRetry | null;
  id: string;
  submittedRecording: File | undefined;
  audio: ImagePreview | undefined;
};

type SendAttempt = ReturnType<typeof queueSend>;

const masked = 'Security code sent securely.';

function verificationFailure(
  status: SubmitMessageResponse['verificationStatus'],
  ambiguous: boolean,
) {
  if (ambiguous)
    return 'More than one payment needs a security code. Reply to the payment request you want to complete.';
  if (status === 'unavailable')
    return 'The result could not be confirmed. Check the payment before trying again.';
  return 'The security code could not be confirmed. Check the payment request and try again.';
}

function describeSend<Visit>(
  {
    welcoming,
    replyTo,
    unavailableQuestions,
    allMessages,
    state,
    threadId,
    taskReply,
    unreadPositioned,
    currentUnreadVisit,
    recordingIds,
    retry,
    acknowledgedIds,
    audioPreviews,
    setError,
  }: ChatSendContext<Visit>,
  {
    value,
    attachments,
    reply = replyTo,
    source = reply && reply.id === taskReply.current ? 'task_reply' : 'composer',
    recording,
    questionAnswer,
    displayText,
    approvalAnswer,
    inlineError = false,
    mentions,
  }: ChatSendOptions,
): SendDraft | { refused: SendResult } {
  if (welcoming) return { refused: { sent: false, restoreText: true } };
  if (value.trim().toLowerCase() === '/clear' && (attachments.length || recording)) {
    setError('Send /clear as a text message without attachments or a recording.');
    return { refused: { sent: false, restoreText: true, restoreRecording: true } };
  }
  unreadPositioned.current = currentUnreadVisit.current;
  const replyId = reply?.id;
  questionAnswer ??=
    !approvalAnswer &&
    reply &&
    !unavailableQuestions.has(reply.id) &&
    (reply.answerQuestion ||
      allMessages.some((message) => message.id === replyId && message.answerChoicesPending) ||
      state.pendingAnswerChoiceMessageIds?.includes(reply.id))
      ? { custom: true }
      : undefined;
  const cardChoice =
    source === 'answer_choice' && !questionAnswer && !approvalAnswer && Boolean(replyId);
  const directAnswer = source === 'answer_choice' || source === 'approval_card';
  const silentError = directAnswer || inlineError;
  const captureAnalytics = analyticsForCurrentSession();
  const sentThread = threadId;
  const sentChatClearedAt = state.chatClearedAt ?? null;
  const activeReply = { retired: false };
  const replyRetired = () => activeReply.retired;
  const verificationRequests = (
    (questionAnswer && !('custom' in questionAnswer)) || approvalAnswer
      ? []
      : (state.verificationRequests ?? [])
  ).filter(
    (request) =>
      !reply || request.turnId === allMessages.find((message) => message.id === replyId)?.turnId,
  );
  const explicitVerification =
    classifyVerificationReply(value).kind !== 'ordinary' || Boolean(securityCodeIn(value));
  const privateVerification = Boolean(securityCodeIn(value)) && verificationRequests.length > 0;
  const verificationRequestId =
    privateVerification && verificationRequests.length === 1
      ? verificationRequests[0].id
      : undefined;
  const recordingKey = recording && recordingSource(recording);
  if (recordingKey && !recordingIds.current.has(recordingKey))
    recordingIds.current.set(recordingKey, crypto.randomUUID());
  const attachmentIds = attachments.map((item) => item.id);
  const recordingId = recordingKey ? recordingIds.current.get(recordingKey) : null;
  const plainSignature = privateVerification
    ? null
    : JSON.stringify([value, attachmentIds, null, null, false, recordingId, null, displayText]);
  const signature = privateVerification
    ? null
    : JSON.stringify([
        value,
        attachmentIds,
        reply?.id ?? null,
        reply?.text ?? null,
        reply?.isQuote === true,
        recordingId,
        questionAnswer ?? null,
        displayText,
        approvalAnswer ?? null,
      ]);
  if (privateVerification) retry.current = null;
  const unresolvedReply =
    !reply &&
    retry.current?.threadId === sentThread &&
    (retry.current.replyId || retry.current.retired)
      ? retry.current
      : null;
  if (unresolvedReply) {
    if (acknowledgedIds.current.has(unresolvedReply.id) || unresolvedReply.warned)
      retry.current = null;
    else {
      retry.current = { ...unresolvedReply, warned: true };
      setError(
        'The previous reply may have been sent. Check this chat before sending a new message.',
      );
      return { refused: { sent: false, restoreText: true, restoreRecording: true } };
    }
  }
  const previousAttempt =
    signature !== null &&
    retry.current?.threadId === sentThread &&
    retry.current.retired !== true &&
    retry.current.signature === signature
      ? retry.current
      : null;
  const id = previousAttempt?.id ?? crypto.randomUUID();
  const submittedRecording = previousAttempt?.recording ?? recording;
  let audio: ImagePreview | undefined;
  if (submittedRecording && !privateVerification) {
    const previousUrl = audioPreviews.current.get(id);
    if (previousUrl) URL.revokeObjectURL(previousUrl);
    const url = URL.createObjectURL(submittedRecording);
    audioPreviews.current.set(id, url);
    audio = {
      id,
      name: submittedRecording.name,
      mimeType: submittedRecording.type,
      size: submittedRecording.size,
      url,
    };
  }
  return {
    value,
    attachments,
    reply,
    source,
    recording,
    questionAnswer,
    displayText,
    approvalAnswer,
    mentions,
    replyId,
    cardChoice,
    directAnswer,
    silentError,
    captureAnalytics,
    sentThread,
    sentChatClearedAt,
    activeReply,
    replyRetired,
    verificationRequests,
    explicitVerification,
    privateVerification,
    verificationRequestId,
    recordingKey,
    attachmentIds,
    plainSignature,
    signature,
    previousAttempt,
    id,
    submittedRecording,
    audio,
  };
}

function queueSend<Visit>(
  {
    persistedMessages,
    taskReply,
    sendQueue,
    sendCount,
    pendingSends,
    outstandingSends,
    historyVersion,
    stickToBottom,
    activeReplySends,
    setError,
    setReplyTo,
    setOptimistic,
    setLoadingHistory,
    setSending,
    releaseRead,
  }: ChatSendContext<Visit>,
  draft: SendDraft,
) {
  const {
    value,
    attachments,
    reply,
    recording,
    questionAnswer,
    displayText,
    approvalAnswer,
    mentions,
    replyId,
    cardChoice,
    directAnswer,
    silentError,
    sentThread,
    activeReply,
    privateVerification,
    previousAttempt,
    id,
    audio,
  } = draft;
  const previous = sendQueue.current;
  let finished!: (sent: boolean) => void;
  sendQueue.current = new Promise<boolean>((resolve) => {
    finished = resolve;
  });
  const sequence = ++sendCount.current;
  pendingSends.current++;
  outstandingSends.current++;
  if (reply && !directAnswer) {
    taskReply.current = null;
    setReplyTo(null);
  }
  const message: Message = {
    id,
    role: 'user',
    text: privateVerification ? masked : value,
    ...(!privateVerification && mentions?.length ? { mentions } : {}),
    ...(!privateVerification && displayText ? { displayText } : {}),
    attachments,
    turnId: null,
    createdAt: new Date().toISOString(),
    ...((questionAnswer || approvalAnswer) && value.trim() && !attachments.length && !recording
      ? { cardAnswer: true as const }
      : {}),
    ...(cardChoice ? { cardChoice: true as const } : {}),
    ...(reply
      ? {
          replyToMessageId: reply.id,
          replyTo: { id: reply.id, role: reply.role, text: reply.text, isQuote: reply.isQuote },
        }
      : {}),
  };
  setOptimistic((current) => [
    ...current.filter((item) => item.message.id !== id),
    { threadId: sentThread, message, audio },
  ]);
  historyVersion.current++;
  setLoadingHistory(false);
  setSending(true);
  if (!silentError) setError('');
  stickToBottom.current = true;
  releaseRead();
  const seenMessageId = persistedMessages.findLast((item) => item.role === 'assistant')?.id;
  if (replyId) {
    const sends = activeReplySends.current.get(replyId) ?? new Set<{ retired: boolean }>();
    sends.add(activeReply);
    activeReplySends.current.set(replyId, sends);
  }
  return {
    ...draft,
    previous,
    finished,
    sequence,
    message,
    seenMessageId,
    failed: false,
    retryableFailure: false,
    questionUnavailable: false,
    replyUnavailable: false,
    responseConflict: false,
    submittedBody: previousAttempt?.body,
    verificationStatus: undefined as SubmitMessageResponse['verificationStatus'],
  };
}

async function checkQueuedSend<Visit>(
  {
    aroundScope,
    recordingIds,
    retry,
    clearedHistory,
    hiddenMessageIds,
    hiddenHistory,
    threadRef,
    setError,
    setOptimistic,
    replyNeedsValidation,
    retireReplyTarget,
    confirmReplyTarget,
  }: ChatSendContext<Visit>,
  attempt: SendAttempt,
): Promise<SendResult | undefined> {
  const {
    previous,
    id,
    replyId,
    replyRetired,
    explicitVerification,
    sentThread,
    sentChatClearedAt,
    recordingKey,
    previousAttempt,
  } = attempt;
  if (!(await previous)) {
    attempt.failed = true;
    setOptimistic((current) => current.filter((item) => item.message.id !== id));
    return {
      sent: false,
      restoreText: !attempt.privateVerification || !explicitVerification,
      restoreRecording: !attempt.privateVerification,
    };
  }
  if (!replyId && (clearedHistory.current.at ?? null) !== sentChatClearedAt) {
    attempt.failed = true;
    retry.current = null;
    if (recordingKey) recordingIds.current.delete(recordingKey);
    setOptimistic((current) => current.filter((item) => item.message.id !== id));
    setError('This message was cancelled when the chat was cleared.');
    return { sent: false, restoreText: true, restoreRecording: true };
  }
  if (replyId && (hiddenMessageIds.current.has(replyId) || replyRetired())) {
    attempt.failed = true;
    retry.current = previousAttempt
      ? { ...previousAttempt, replyId: undefined, body: undefined, retired: true }
      : null;
    setOptimistic((current) => current.filter((item) => item.message.id !== id));
    setError('The reply is unavailable in this conversation.');
    return {
      sent: false,
      restoreText: !attempt.privateVerification || !explicitVerification,
      restoreRecording: !attempt.privateVerification,
    };
  }
  if (replyId && replyNeedsValidation(replyId)) {
    const expectedEpoch = hiddenHistory.current.epoch;
    try {
      const nearby = await api<Message[]>(
        `/api/messages/around/${encodeURIComponent(replyId)}${aroundScope}`,
        { signal: AbortSignal.timeout(15_000) },
      );
      if (threadRef.current !== sentThread) return { sent: true };
      if (hiddenHistory.current.epoch !== expectedEpoch) {
        attempt.failed = true;
        setOptimistic((current) => current.filter((item) => item.message.id !== id));
        setError('The reply changed while sending. Try again.');
        return { sent: false, restoreText: true, restoreRecording: true };
      }
      if (!nearby.some((message) => message.id === replyId)) {
        attempt.replyUnavailable = true;
        retireReplyTarget(replyId);
      } else confirmReplyTarget(replyId, expectedEpoch);
    } catch (cause) {
      if (threadRef.current !== sentThread) return { sent: true };
      if (cause instanceof ApiError && cause.status === 404) {
        attempt.replyUnavailable = true;
        retireReplyTarget(replyId);
      } else setError(errorMessage(cause));
      attempt.failed = true;
      setOptimistic((current) => current.filter((item) => item.message.id !== id));
      if (attempt.replyUnavailable) setError('The reply is unavailable in this conversation.');
      return { sent: false, restoreText: true, restoreRecording: true };
    }
    if (attempt.replyUnavailable) {
      attempt.failed = true;
      setOptimistic((current) => current.filter((item) => item.message.id !== id));
      setError('The reply is unavailable in this conversation.');
      return { sent: false, restoreText: true, restoreRecording: true };
    }
  }
  return undefined;
}

async function submitSend<Visit>(
  { chat, refresh, retry, threadRef, setError, setOptimistic }: ChatSendContext<Visit>,
  attempt: SendAttempt,
): Promise<SendResult> {
  const {
    value,
    attachments,
    reply,
    source,
    recording,
    questionAnswer,
    displayText,
    approvalAnswer,
    mentions,
    replyId,
    cardChoice,
    captureAnalytics,
    sentThread,
    sentChatClearedAt,
    verificationRequestId,
    attachmentIds,
    id,
    submittedRecording,
    message,
    seenMessageId,
  } = attempt;
  const messageBody =
    attempt.submittedBody ??
    JSON.stringify({
      threadId: sentThread,
      ...(chat ? { botId: chat.id } : {}),
      chatClearedAt: sentChatClearedAt,
      clientMessageId: id,
      text: value,
      ...(displayText ? { displayText } : {}),
      ...(mentions?.length ? { mentions } : {}),
      attachmentIds,
      ...(replyId
        ? {
            replyToMessageId: replyId,
            ...(reply?.isQuote ? { replyQuote: reply.text.slice(0, 4000) } : {}),
          }
        : {}),
      ...(seenMessageId ? { seenMessageId } : {}),
      ...(verificationRequestId ? { verificationRequestId } : {}),
      ...(questionAnswer ? { questionAnswer } : {}),
      ...(cardChoice ? { cardChoice: true } : {}),
      ...(approvalAnswer ? { approvalAnswer } : {}),
    });
  attempt.submittedBody = messageBody;
  let body: string | FormData = messageBody;
  if (submittedRecording) {
    body = new FormData();
    body.append('message', messageBody);
    body.append('file', submittedRecording);
  }
  const response = await apiResponse(recording ? '/api/messages/audio' : '/api/messages', {
    method: 'POST',
    credentials: 'same-origin',
    headers: recording ? undefined : { 'Content-Type': 'application/json' },
    body,
  });
  const result = (await response
    .clone()
    .json()
    .catch(() => ({}))) as Partial<SubmitMessageResponse> & {
    error?: string;
    attachments?: Artifact[];
    retryable?: boolean;
    code?: string;
  };
  attempt.verificationStatus = result.verificationStatus;
  attempt.privateVerification ||= attempt.verificationStatus !== undefined;
  if (!response.ok) {
    attempt.retryableFailure = result.retryable === true;
    attempt.responseConflict = response.status === 409;
    attempt.replyUnavailable =
      Boolean(replyId) &&
      (response.status === 404 ||
        (response.status === 400 &&
          result.error === 'The reply is unavailable in this conversation.'));
    attempt.questionUnavailable =
      response.status === 409 &&
      (result.code === 'question_unavailable' || result.code === 'approval_unavailable') &&
      Boolean((questionAnswer || approvalAnswer) && replyId) &&
      !attempt.privateVerification;
    if (response.status === 409 && attempt.verificationStatus === undefined)
      void refresh().catch(() => {});
    throw await responseError(response);
  }
  if (threadRef.current !== sentThread) return { sent: true };
  if (result.messageId !== id || typeof result.turnId !== 'string')
    throw new Error('The message could not be confirmed. Try sending it again.');
  const turnId = result.turnId;
  if (!attempt.privateVerification)
    captureAnalytics('chat_message_sent', {
      has_attachments: attachments.length > 0 || Boolean(recording),
      input: recording ? 'voice' : 'text',
      is_reply: Boolean(replyId),
      source,
    });
  const messageText =
    typeof result.messageText === 'string'
      ? result.messageText
      : attempt.privateVerification
        ? masked
        : message.text;
  retry.current = null;
  setOptimistic((current) =>
    current.map((item) =>
      item.message.id === id
        ? {
            ...item,
            audio:
              attempt.privateVerification ||
              result.attachments?.some((attachment) => attachment.mimeType.startsWith('audio/'))
                ? undefined
                : item.audio,
            message: {
              ...item.message,
              turnId,
              text: messageText,
              ...(attempt.privateVerification
                ? { displayText: undefined }
                : typeof result.displayText === 'string'
                  ? { displayText: result.displayText }
                  : {}),
              ...(typeof result.audioCaption === 'string'
                ? { audioCaption: result.audioCaption }
                : {}),
              ...(result.attachments ? { attachments: result.attachments } : {}),
            },
          }
        : item,
    ),
  );
  if (attempt.verificationStatus === 'unavailable')
    setError(verificationFailure(attempt.verificationStatus, false));
  await refresh().catch(() => {});
  return { sent: true };
}

function settleFailedSend<Visit>(
  {
    recordingIds,
    retry,
    acknowledgedIds,
    hiddenMessageIds,
    threadRef,
    setError,
    setReplyTo,
    setUnavailableQuestions,
    setOptimistic,
    retireReplyTarget,
  }: ChatSendContext<Visit>,
  attempt: SendAttempt,
  cause: unknown,
): SendResult {
  const {
    attachments,
    replyId,
    replyRetired,
    silentError,
    captureAnalytics,
    sentThread,
    verificationRequests,
    explicitVerification,
    recordingKey,
    plainSignature,
    signature,
    id,
    submittedRecording,
  } = attempt;
  if (threadRef.current !== sentThread) return { sent: true };
  const acknowledged = acknowledgedIds.current.has(id);
  if (acknowledged && !attempt.responseConflict) {
    retry.current = null;
    return { sent: true };
  }
  attempt.failed = true;
  const retiredReply = Boolean(
    replyId &&
    (attempt.replyUnavailable || hiddenMessageIds.current.has(replyId) || replyRetired()),
  );
  if (attempt.questionUnavailable && replyId && !retiredReply) {
    retry.current = null;
    setOptimistic((current) => current.filter((item) => item.message.id !== id));
    setUnavailableQuestions((current) => new Set([...current, replyId]));
    if (attempt.reply) attempt.reply = { ...attempt.reply, answerQuestion: undefined };
    setReplyTo((current) =>
      current?.id === replyId ? { ...current, answerQuestion: undefined } : current,
    );
    return {
      sent: false,
      restoreText: true,
      restoreRecording: true,
      questionUnavailable: true,
    };
  }
  if (attempt.retryableFailure && recordingKey && !retiredReply)
    recordingIds.current.delete(recordingKey);
  if (retiredReply && replyId) retireReplyTarget(replyId);
  retry.current =
    attempt.responseConflict && acknowledged
      ? null
      : retiredReply &&
          !attempt.replyUnavailable &&
          !attempt.questionUnavailable &&
          !attempt.privateVerification &&
          signature !== null &&
          plainSignature !== null &&
          attempt.submittedBody
        ? {
            id,
            threadId: sentThread,
            signature,
            plainSignature,
            retired: true,
            recording: submittedRecording,
          }
        : !retiredReply &&
            !attempt.privateVerification &&
            !attempt.retryableFailure &&
            signature !== null &&
            plainSignature !== null &&
            attempt.submittedBody
          ? {
              id,
              threadId: sentThread,
              signature,
              plainSignature,
              replyId,
              recording: submittedRecording,
              body: attempt.submittedBody,
            }
          : null;
  setOptimistic((current) => current.filter((item) => item.message.id !== id));
  const failure = attempt.privateVerification
    ? attachments.length
      ? 'Send the security code by itself, without attachments.'
      : verificationFailure(attempt.verificationStatus, verificationRequests.length > 1)
    : errorMessage(cause);
  if (!silentError) setError(failure);
  captureAnalytics('ui_error', { area: 'chat', action: 'send' });
  return {
    sent: false,
    restoreText: !attempt.privateVerification || !explicitVerification,
    restoreRecording: !attempt.privateVerification,
    error: failure,
  };
}

function finishSend<Visit>(
  {
    sendQueue,
    sendCount,
    pendingSends,
    outstandingSends,
    activeReplySends,
    hiddenMessageIds,
    threadRef,
    setReplyTo,
    setSending,
  }: ChatSendContext<Visit>,
  attempt: SendAttempt,
) {
  const {
    reply,
    replyId,
    directAnswer,
    activeReply,
    replyRetired,
    sentThread,
    finished,
    sequence,
  } = attempt;
  if (replyId) {
    const sends = activeReplySends.current.get(replyId);
    sends?.delete(activeReply);
    if (!sends?.size) activeReplySends.current.delete(replyId);
  }
  outstandingSends.current--;
  finished(!attempt.failed);
  if (
    attempt.failed &&
    reply &&
    !directAnswer &&
    !attempt.replyUnavailable &&
    !hiddenMessageIds.current.has(reply.id) &&
    !replyRetired() &&
    sequence === sendCount.current
  )
    setReplyTo((current) => current ?? reply);
  if (threadRef.current === sentThread && --pendingSends.current === 0) {
    sendQueue.current = Promise.resolve(true);
    setSending(false);
  }
}

export async function sendChatMessage<Visit>(
  context: ChatSendContext<Visit>,
  options: ChatSendOptions,
): Promise<SendResult> {
  const draft = describeSend(context, options);
  if ('refused' in draft) return draft.refused;
  const attempt = queueSend(context, draft);
  try {
    return (await checkQueuedSend(context, attempt)) ?? (await submitSend(context, attempt));
  } catch (cause) {
    return settleFailedSend(context, attempt, cause);
  } finally {
    finishSend(context, attempt);
  }
}
