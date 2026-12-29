import type { QuestionAnswer } from '../../../shared/answer-choices';
import type { Message } from '../../../shared/contracts';
import { analyticsForCurrentSession } from '../../lib/analytics';
import { post } from '../../lib/api';
import { replyTarget } from './chat-messages';
import type { ChatContext } from './context';

function ensureNoReplyDraft({ replyTo, composer }: ChatContext, messageId: string) {
  if (replyTo?.id === messageId && composer.current?.hasDraft()) {
    composer.current.focus();
    throw new Error('Send your answer from the composer to include your edits.');
  }
}

function clearUneditedReply({ replyTo, composer, setReplyTo }: ChatContext, messageId: string) {
  if (replyTo?.id === messageId && !composer.current?.hasDraft())
    setReplyTo((current) => (current?.id === messageId ? null : current));
}

export async function choose(context: ChatContext, message: Message, value: string) {
  ensureNoReplyDraft(context, message.id);
  const result = await context.send(value, [], {
    reply: replyTarget(message),
    source: 'answer_choice',
  });
  if (!result.sent && result.error) throw new Error(result.error);
  if (result.sent) clearUneditedReply(context, message.id);
  return result.sent;
}

export async function answer(
  context: ChatContext,
  message: Message,
  value: string,
  answer: QuestionAnswer,
): Promise<boolean | 'unavailable'> {
  ensureNoReplyDraft(context, message.id);
  if (
    message.interaction?.id &&
    message.interaction.status === 'open' &&
    'choiceIds' in answer &&
    !answer.custom
  ) {
    try {
      await post(`/api/interactions/${message.interaction.id}/select`, {
        optionIds: answer.choiceIds,
      });
      clearUneditedReply(context, message.id);
      return true;
    } catch (caught) {
      const code = (caught as { code?: string })?.code;
      if (code === 'interaction_closed' || code === 'interaction_expired') return 'unavailable';
      throw caught;
    }
  }
  const result = await context.send(value, [], {
    reply: replyTarget(message),
    source: 'answer_choice',
    questionAnswer: answer,
  });
  if (result.questionUnavailable) return 'unavailable';
  if (!result.sent && result.error) throw new Error(result.error);
  if (result.sent) clearUneditedReply(context, message.id);
  return result.sent;
}

export async function dismiss(
  { composer, setUnavailableQuestions, setReplyTo }: ChatContext,
  message: Message,
) {
  const clearReply = () => {
    setUnavailableQuestions((current) => new Set([...current, message.id]));
    setReplyTo((current) => {
      if (current?.id !== message.id) return current;
      if (!composer.current?.hasDraft()) return null;
      if (!current?.answerQuestion) return current;
      const { answerQuestion: _, ...rest } = current;
      return rest;
    });
    return true;
  };
  const interactionId = message.interaction?.id;
  const endpoint = interactionId
    ? message.interaction?.status === 'open'
      ? `/api/interactions/${interactionId}/dismiss`
      : null
    : message.answerChoicesPending
      ? `/api/messages/${message.id}/dismiss`
      : null;
  if (!endpoint) return clearReply();
  try {
    await post(endpoint, {});
    return clearReply();
  } catch (caught) {
    const code = (caught as { code?: string })?.code;
    if (
      code === 'interaction_closed' ||
      code === 'interaction_not_found' ||
      code === 'question_not_found' ||
      code === 'question_unavailable'
    )
      return clearReply();
    throw caught;
  }
}

export async function approve(
  { send }: ChatContext,
  message: Message,
  approved: boolean,
  label: string,
): Promise<boolean | 'unavailable'> {
  const result = await send(label, [], {
    reply: replyTarget(message),
    source: 'approval_card',
    approvalAnswer: { approvalId: message.approval!.id, approved },
  });
  if (result.questionUnavailable) return 'unavailable';
  if (!result.sent && result.error) throw new Error(result.error);
  return result.sent;
}

export async function pass({ refresh }: ChatContext, message: Message) {
  const capture = analyticsForCurrentSession();
  const result = await post<{ botId: string; alreadySent: boolean }>(
    `/api/messages/${message.id}/pass`,
    {},
  );
  if (!result.alreadySent) {
    capture('presentation_action', { kind: 'pass', location: 'message', action: 'pass' });
    capture('chat_message_sent', {
      has_attachments: false,
      input: 'text',
      is_reply: false,
      source: 'pass',
    });
  }
  await refresh().catch(() => {});
  return result;
}

export async function connectionNotice(outcome: string, slug: string | null) {
  const name = await import('../../../shared/integrations')
    .then(({ integrationServices }) =>
      slug && Object.hasOwn(integrationServices, slug)
        ? integrationServices[slug as keyof typeof integrationServices].name
        : 'App',
    )
    .catch(() => 'App');
  return {
    text:
      outcome === 'connected'
        ? `${name} connected.`
        : outcome === 'cancelled'
          ? `${name} connection cancelled. Try again in chat.`
          : `${name} could not connect. Try again in chat.`,
    kind: outcome === 'connected' ? ('success' as const) : ('error' as const),
  };
}
