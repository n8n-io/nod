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
  retry: Ref<{
    id: string;
    threadId: string;
    signature: string;
    plainSignature: string;
    replyId?: string;
    retired?: boolean;
    warned?: boolean;
    recording?: File;
    body?: string;
  } | null>;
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

export async function sendChatMessage<Visit>(
  {
    welcoming,
    replyTo,
    unavailableQuestions,
    allMessages,
    persistedMessages,
    state,
    threadId,
    chat,
    aroundScope,
    refresh,
    taskReply,
    unreadPositioned,
    currentUnreadVisit,
    recordingIds,
    retry,
    acknowledgedIds,
    audioPreviews,
    sendQueue,
    sendCount,
    pendingSends,
    outstandingSends,
    historyVersion,
    stickToBottom,
    activeReplySends,
    clearedHistory,
    hiddenMessageIds,
    hiddenHistory,
    threadRef,
    setError,
    setReplyTo,
    setUnavailableQuestions,
    setOptimistic,
    setLoadingHistory,
    setSending,
    releaseRead,
    replyNeedsValidation,
    retireReplyTarget,
    confirmReplyTarget,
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
): Promise<ComposerSendResult & { error?: string; questionUnavailable?: true }> {
  if (welcoming) return { sent: false, restoreText: true };
  if (value.trim().toLowerCase() === '/clear' && (attachments.length || recording)) {
    setError('Send /clear as a text message without attachments or a recording.');
    return { sent: false, restoreText: true, restoreRecording: true };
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
  let privateVerification = Boolean(securityCodeIn(value)) && verificationRequests.length > 0;
  const verificationRequestId =
    privateVerification && verificationRequests.length === 1
      ? verificationRequests[0].id
      : undefined;
  let verificationStatus: SubmitMessageResponse['verificationStatus'];
  const masked = 'Security code sent securely.';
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
      return { sent: false, restoreText: true, restoreRecording: true };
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
  const previous = sendQueue.current;
  let finished!: (sent: boolean) => void;
  sendQueue.current = new Promise<boolean>((resolve) => {
    finished = resolve;
  });
  const sequence = ++sendCount.current;
  pendingSends.current++;
  outstandingSends.current++;
  let failed = false;
  let retryableFailure = false;
  let questionUnavailable = false;
  let replyUnavailable = false;
  let responseConflict = false;
  let submittedBody = previousAttempt?.body;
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
  try {
    if (!(await previous)) {
      failed = true;
      setOptimistic((current) => current.filter((item) => item.message.id !== id));
      return {
        sent: false,
        restoreText: !privateVerification || !explicitVerification,
        restoreRecording: !privateVerification,
      };
    }
    if (!replyId && (clearedHistory.current.at ?? null) !== sentChatClearedAt) {
      failed = true;
      retry.current = null;
      if (recordingKey) recordingIds.current.delete(recordingKey);
      setOptimistic((current) => current.filter((item) => item.message.id !== id));
      setError('This message was cancelled when the chat was cleared.');
      return { sent: false, restoreText: true, restoreRecording: true };
    }
    if (replyId && (hiddenMessageIds.current.has(replyId) || replyRetired())) {
      failed = true;
      retry.current = previousAttempt
        ? { ...previousAttempt, replyId: undefined, body: undefined, retired: true }
        : null;
      setOptimistic((current) => current.filter((item) => item.message.id !== id));
      setError('The reply is unavailable in this conversation.');
      return {
        sent: false,
        restoreText: !privateVerification || !explicitVerification,
        restoreRecording: !privateVerification,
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
          failed = true;
          setOptimistic((current) => current.filter((item) => item.message.id !== id));
          setError('The reply changed while sending. Try again.');
          return { sent: false, restoreText: true, restoreRecording: true };
        }
        if (!nearby.some((message) => message.id === replyId)) {
          replyUnavailable = true;
          retireReplyTarget(replyId);
        } else confirmReplyTarget(replyId, expectedEpoch);
      } catch (cause) {
        if (threadRef.current !== sentThread) return { sent: true };
        if (cause instanceof ApiError && cause.status === 404) {
          replyUnavailable = true;
          retireReplyTarget(replyId);
        } else setError(errorMessage(cause));
        failed = true;
        setOptimistic((current) => current.filter((item) => item.message.id !== id));
        if (replyUnavailable) setError('The reply is unavailable in this conversation.');
        return { sent: false, restoreText: true, restoreRecording: true };
      }
      if (replyUnavailable) {
        failed = true;
        setOptimistic((current) => current.filter((item) => item.message.id !== id));
        setError('The reply is unavailable in this conversation.');
        return { sent: false, restoreText: true, restoreRecording: true };
      }
    }
    const messageBody =
      submittedBody ??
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
    submittedBody = messageBody;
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
    verificationStatus = result.verificationStatus;
    privateVerification ||= verificationStatus !== undefined;
    if (!response.ok) {
      retryableFailure = result.retryable === true;
      responseConflict = response.status === 409;
      replyUnavailable =
        Boolean(replyId) &&
        (response.status === 404 ||
          (response.status === 400 &&
            result.error === 'The reply is unavailable in this conversation.'));
      questionUnavailable =
        response.status === 409 &&
        (result.code === 'question_unavailable' || result.code === 'approval_unavailable') &&
        Boolean((questionAnswer || approvalAnswer) && replyId) &&
        !privateVerification;
      if (response.status === 409 && verificationStatus === undefined)
        void refresh().catch(() => {});
      throw await responseError(response);
    }
    if (threadRef.current !== sentThread) return { sent: true };
    if (result.messageId !== id || typeof result.turnId !== 'string')
      throw new Error('The message could not be confirmed. Try sending it again.');
    const turnId = result.turnId;
    if (!privateVerification)
      captureAnalytics('chat_message_sent', {
        has_attachments: attachments.length > 0 || Boolean(recording),
        input: recording ? 'voice' : 'text',
        is_reply: Boolean(replyId),
        source,
      });
    const messageText =
      typeof result.messageText === 'string'
        ? result.messageText
        : privateVerification
          ? masked
          : message.text;
    retry.current = null;
    setOptimistic((current) =>
      current.map((item) =>
        item.message.id === id
          ? {
              ...item,
              audio:
                privateVerification ||
                result.attachments?.some((attachment) => attachment.mimeType.startsWith('audio/'))
                  ? undefined
                  : item.audio,
              message: {
                ...item.message,
                turnId,
                text: messageText,
                ...(privateVerification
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
    if (verificationStatus === 'unavailable')
      setError(verificationFailure(verificationStatus, false));
    await refresh().catch(() => {});
    return { sent: true };
  } catch (cause) {
    if (threadRef.current !== sentThread) return { sent: true };
    const acknowledged = acknowledgedIds.current.has(id);
    if (acknowledged && !responseConflict) {
      retry.current = null;
      return { sent: true };
    }
    failed = true;
    const retiredReply = Boolean(
      replyId && (replyUnavailable || hiddenMessageIds.current.has(replyId) || replyRetired()),
    );
    if (questionUnavailable && replyId && !retiredReply) {
      retry.current = null;
      setOptimistic((current) => current.filter((item) => item.message.id !== id));
      setUnavailableQuestions((current) => new Set([...current, replyId]));
      if (reply) reply = { ...reply, answerQuestion: undefined };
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
    if (retryableFailure && recordingKey && !retiredReply)
      recordingIds.current.delete(recordingKey);
    if (retiredReply && replyId) retireReplyTarget(replyId);
    retry.current =
      responseConflict && acknowledged
        ? null
        : retiredReply &&
            !replyUnavailable &&
            !questionUnavailable &&
            !privateVerification &&
            signature !== null &&
            plainSignature !== null &&
            submittedBody
          ? {
              id,
              threadId: sentThread,
              signature,
              plainSignature,
              retired: true,
              recording: submittedRecording,
            }
          : !retiredReply &&
              !privateVerification &&
              !retryableFailure &&
              signature !== null &&
              plainSignature !== null &&
              submittedBody
            ? {
                id,
                threadId: sentThread,
                signature,
                plainSignature,
                replyId,
                recording: submittedRecording,
                body: submittedBody,
              }
            : null;
    setOptimistic((current) => current.filter((item) => item.message.id !== id));
    const failure = privateVerification
      ? attachments.length
        ? 'Send the security code by itself, without attachments.'
        : verificationFailure(verificationStatus, verificationRequests.length > 1)
      : errorMessage(cause);
    if (!silentError) setError(failure);
    captureAnalytics('ui_error', { area: 'chat', action: 'send' });
    return {
      sent: false,
      restoreText: !privateVerification || !explicitVerification,
      restoreRecording: !privateVerification,
      error: failure,
    };
  } finally {
    if (replyId) {
      const sends = activeReplySends.current.get(replyId);
      sends?.delete(activeReply);
      if (!sends?.size) activeReplySends.current.delete(replyId);
    }
    outstandingSends.current--;
    finished(!failed);
    if (
      failed &&
      reply &&
      !directAnswer &&
      !replyUnavailable &&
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
}
