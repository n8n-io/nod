import type { Artifact, Message, SubmitMessageResponse } from '../../../shared/contracts';
import { classifyVerificationReply, securityCodeIn } from '../../../shared/verification-code';
import type { ImagePreview } from '../../components/attachment-images';
import { analyticsForCurrentSession } from '../../lib/analytics';
import { api, ApiError, apiResponse, errorMessage, responseError } from '../../lib/api';
import { recordingSource } from '../../lib/recording';
import type { ChatContext, SendOptions, SendResult } from './context';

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
export function confirmReplyTarget(context: ChatContext, id: string, epoch: number) {
  const { threadId, replyTo, focusTarget, optimistic, targetValidation } = context;
  if (context.threadRef.current !== threadId || context.hiddenHistory.current.epoch !== epoch)
    return;
  if (targetValidation.current.confirmedTargetIds.has(id)) return;
  const confirmedTargetIds = new Set(targetValidation.current.confirmedTargetIds);
  confirmedTargetIds.add(id);
  const active = new Set([
    replyTo?.id,
    context.taskReply.current,
    context.retry.current?.replyId,
    focusTarget?.id,
    ...optimistic
      .filter((item) => item.threadId === threadId)
      .map((item) => item.message.replyToMessageId),
    ...context.activeReplySends.current.keys(),
  ]);
  for (const candidate of confirmedTargetIds) {
    if (confirmedTargetIds.size <= 150) break;
    if (!active.has(candidate)) confirmedTargetIds.delete(candidate);
  }
  targetValidation.current = { ...targetValidation.current, confirmedTargetIds };
  context.setConfirmedReplyTargets({ threadId, epoch, ids: confirmedTargetIds });
}

export async function sendMessage(
  context: ChatContext,
  value: string,
  attachments: Artifact[],
  {
    reply,
    source = 'composer',
    recording,
    questionAnswer,
    displayText,
    approvalAnswer,
    inlineError = false,
    mentions,
  }: SendOptions,
): Promise<SendResult> {
  const {
    chat,
    state,
    threadId,
    aroundScope,
    allMessages,
    persistedMessages,
    unavailableQuestions,
    unreadPositioned,
    currentUnreadVisit,
    recordingIds,
    retry,
    acknowledgedIds,
    audioPreviews,
    sendQueue,
    sendCount,
    historyVersion,
    stickToBottom,
    activeReplySends,
    clearedHistory,
    hiddenMessageIds,
    hiddenHistory,
    threadRef,
    setError,
    setReplyTo,
    setOptimistic,
    setLoadingHistory,
    setUnavailableQuestions,
    releaseRead,
    replyNeedsValidation,
    retireReplyTarget,
    refresh,
  } = context;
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
  let failed = false;
  let retryableFailure = false;
  let questionUnavailable = false;
  let replyUnavailable = false;
  let responseConflict = false;
  let submittedBody = previousAttempt?.body;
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
        } else confirmReplyTarget(context, replyId, expectedEpoch);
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
  }
}
