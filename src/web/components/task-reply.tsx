import { useEffect, useState } from 'react';
import type { QuestionAnswer } from '../../shared/answer-choices';
import { splitQuestion } from '../../shared/answer-text';
import type { Message, Task } from '../../shared/contracts';
import { api, errorMessage, post } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import { ApprovalCard, ApprovalChoiceCard, ApprovalFields } from './action-card';
import { ChoiceAnswer } from './choice';
import { AnswerChoices, MessageText } from './message';
import { Button, Notice } from './ui';

export function TaskNeedsYou({
  task,
  onAnswered,
  onStopTask,
}: {
  task: Task;
  onAnswered?(): void;
  onStopTask?(): Promise<void>;
}) {
  const [message, setMessage] = useState<Message | null | undefined>(
    task.questionMessageId && !task.browserHandoff ? undefined : null,
  );
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const id = task.questionMessageId;
    if (!id || task.browserHandoff) {
      setMessage(null);
      return;
    }
    let active = true;
    setMessage(undefined);
    const query = task.botId ? `?botId=${encodeURIComponent(task.botId)}` : '';
    void api<Message[]>(`/api/messages/around/${encodeURIComponent(id)}${query}`)
      .then((items) => {
        if (!active) return;
        setMessage(items.find((item) => item.id === id) ?? null);
      })
      .catch(() => {
        if (active) setMessage(null);
      });
    return () => {
      active = false;
    };
  }, [task.questionMessageId, task.botId, task.browserHandoff]);

  const finish = () => {
    void pageDataCache.refresh('/api/tasks', true);
    onAnswered?.();
  };

  const approve = async (approved: boolean, label: string): Promise<boolean | 'unavailable'> => {
    if (!message?.approval) return 'unavailable';
    try {
      await post('/api/messages', {
        text: label,
        replyToMessageId: message.id,
        ...(task.botId ? { botId: task.botId } : {}),
        clientMessageId: crypto.randomUUID(),
        approvalAnswer: { approvalId: message.approval.id, approved },
      });
      finish();
      return true;
    } catch (caught) {
      const code = (caught as { code?: string })?.code;
      if (code === 'question_not_found' || code === 'question_unavailable') return 'unavailable';
      throw caught;
    }
  };

  const answer = async (
    value: string,
    selection: QuestionAnswer,
  ): Promise<boolean | 'unavailable'> => {
    if (!message) return 'unavailable';
    if (
      message.interaction?.id &&
      message.interaction.status === 'open' &&
      'choiceIds' in selection &&
      !selection.custom
    ) {
      try {
        await post(`/api/interactions/${message.interaction.id}/select`, {
          optionIds: selection.choiceIds,
        });
        finish();
        return true;
      } catch (caught) {
        const code = (caught as { code?: string })?.code;
        if (code === 'interaction_closed' || code === 'interaction_expired') return 'unavailable';
        throw caught;
      }
    }
    try {
      await post('/api/messages', {
        text: value,
        replyToMessageId: message.id,
        ...(task.botId ? { botId: task.botId } : {}),
        clientMessageId: crypto.randomUUID(),
        questionAnswer: selection,
      });
      finish();
      return true;
    } catch (caught) {
      const code = (caught as { code?: string })?.code;
      if (code === 'question_not_found' || code === 'question_unavailable') return 'unavailable';
      throw caught;
    }
  };

  const dismiss = async (): Promise<boolean> => {
    if (!message) return true;
    const interactionId = message.interaction?.id;
    const endpoint = interactionId
      ? message.interaction?.status === 'open'
        ? `/api/interactions/${interactionId}/dismiss`
        : null
      : message.answerChoicesPending
        ? `/api/messages/${message.id}/dismiss`
        : null;
    if (!endpoint) return true;
    try {
      await post(endpoint, {});
    } catch (caught) {
      const code = (caught as { code?: string })?.code;
      if (
        code !== 'interaction_closed' &&
        code !== 'interaction_not_found' &&
        code !== 'question_not_found' &&
        code !== 'question_unavailable'
      )
        throw caught;
    }
    finish();
    return true;
  };

  const sendReply = async () => {
    const text = reply.trim();
    const replyToMessageId = message?.id ?? task.questionMessageId;
    if (!text || sending || !replyToMessageId) return;
    setSending(true);
    setError('');
    try {
      await post('/api/messages', {
        text,
        replyToMessageId,
        ...(task.botId ? { botId: task.botId } : {}),
        clientMessageId: crypto.randomUUID(),
        ...(message?.answerChoicesPending ? { questionAnswer: { custom: true } } : {}),
      });
      setReply('');
      finish();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSending(false);
    }
  };

  if (task.browserHandoff)
    return task.question ? (
      <div className="task-preview-question">
        <MessageText text={task.question} />
      </div>
    ) : null;

  if (message?.approval) {
    if (message.approval.fields) {
      const intro = message.approval.cardQuestion ?? message.text;
      return (
        <div className="task-needs-you">
          {intro && (
            <div className="task-preview-question">
              <MessageText text={intro} />
            </div>
          )}
          <ApprovalCard approval={message.approval} onAnswer={approve}>
            <ApprovalFields
              fields={message.approval.fields}
              body={message.approval.body}
              bodyCut={message.approval.bodyCut}
            />
          </ApprovalCard>
        </div>
      );
    }
    const parts = splitQuestion(message.text);
    return (
      <div className="task-needs-you">
        {parts.lead && (
          <div className="task-preview-question">
            <MessageText text={parts.lead} />
          </div>
        )}
        <ApprovalChoiceCard approval={message.approval} onAnswer={approve} onStopTask={onStopTask}>
          <MessageText text={parts.question} />
        </ApprovalChoiceCard>
      </div>
    );
  }

  if (message?.answerChoices && message.answerChoicesPending) {
    const parts = splitQuestion(message.text);
    return (
      <div className="task-needs-you">
        {parts.lead && (
          <div className="task-preview-question">
            <MessageText text={parts.lead} />
          </div>
        )}
        <AnswerChoices
          key={message.id}
          choices={message.answerChoices}
          question={message}
          title={<MessageText text={parts.question} />}
          onAnswer={answer}
          onDismiss={dismiss}
        />
      </div>
    );
  }

  if (message?.answerChoices && message.choiceAnswer) {
    const parts = splitQuestion(message.text);
    return (
      <div className="task-needs-you">
        {parts.lead && (
          <div className="task-preview-question">
            <MessageText text={parts.lead} />
          </div>
        )}
        <ChoiceAnswer
          choices={message.answerChoices}
          answer={message.choiceAnswer}
          title={<MessageText text={parts.question} />}
        />
      </div>
    );
  }

  const text = message?.text || task.question;
  const speaker = task.delegation?.name ?? 'Nod';
  const canReply = Boolean(task.questionMessageId) && message !== undefined;

  return (
    <div className="task-needs-you">
      {text && (
        <div className="task-preview-question">
          <MessageText text={text} />
        </div>
      )}
      {canReply && (
        <form
          className="task-reply-form"
          onSubmit={(event) => {
            event.preventDefault();
            void sendReply();
          }}
        >
          <textarea
            className="input task-reply-input"
            rows={2}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void sendReply();
              }
            }}
            placeholder={`Reply to ${speaker}…`}
            aria-label={`Reply to ${speaker}`}
            disabled={sending}
          />
          <Button type="submit" variant="default" size="sm" disabled={sending || !reply.trim()}>
            {sending ? 'Sending…' : 'Send'}
          </Button>
        </form>
      )}
      {error && <Notice>{error}</Notice>}
    </div>
  );
}
