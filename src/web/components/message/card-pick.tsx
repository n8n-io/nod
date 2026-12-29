import { useState, type ReactNode } from 'react';
import type { AnswerChoicesProps } from '../answer-choices';
import type { Message } from '../../../shared/contracts';
import { choiceAnswerText } from '../../../shared/answer-text';
import { presentationChoices } from '../../../shared/presentation';
import { errorMessage } from '../../lib/api';
import { CardPickContext, type CardPick } from '../card-pick-context';

export function CardPicks({
  message,
  hasCardChoices,
  answersDisabled,
  chosenText,
  onChoose,
  onAnswer,
  onDismiss,
  onError: setError,
  children,
}: {
  message: Message;
  hasCardChoices: boolean;
  answersDisabled?: boolean;
  chosenText?: string;
  onChoose?(text: string): Promise<boolean>;
  onAnswer?: AnswerChoicesProps['onAnswer'];
  onDismiss?(): Promise<boolean>;
  onError(error: string): void;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [written, setWritten] = useState('');
  const [sending, setSending] = useState(false);
  const [gone, setGone] = useState(false);
  const pickOptions = hasCardChoices ? message.answerChoices?.options : undefined;
  const multiple = hasCardChoices && message.answerChoices?.multiple === true;
  const answeredIds = hasCardChoices ? message.choiceAnswer?.choiceIds : undefined;
  const openChoices =
    !pickOptions && onChoose && message.presentation
      ? presentationChoices(message.presentation).map((choice, index) => ({
          ...choice,
          id: String(index),
        }))
      : [];
  const openChosen = openChoices.findIndex(
    (choice) => chosenText !== undefined && choiceAnswerText([choice]) === chosenText,
  );
  const openAnswered = chosenText !== undefined;
  const interactionClosed = Boolean(
    hasCardChoices &&
    message.interaction &&
    (message.interaction.status === 'expired' ||
      message.interaction.status === 'superseded' ||
      message.interaction.status === 'cancelled'),
  );
  const interactionSelected = hasCardChoices ? message.interaction?.selectedOptionIds : undefined;
  const effectiveAnsweredIds = answeredIds ?? interactionSelected;
  const pickChoices = openChoices.length ? openChoices : (pickOptions ?? []);
  const answered = openChoices.length
    ? openChosen >= 0
      ? [openChosen]
      : []
    : pickOptions && effectiveAnsweredIds
      ? pickOptions.flatMap((option, index) =>
          effectiveAnsweredIds.includes(option.id) ? [index] : [],
        )
      : [];
  const pickedChoices = picked.map((index) => pickChoices[index]!);
  const cardPickClosed =
    gone ||
    interactionClosed ||
    (!openChoices.length &&
      hasCardChoices &&
      !message.answerChoicesPending &&
      !message.choiceAnswer &&
      !sending);
  const cardPickSent =
    answered.length > 0 ||
    openAnswered ||
    (hasCardChoices &&
      (Boolean(message.choiceAnswer) ||
        message.interaction?.status === 'selected' ||
        message.interaction?.status === 'fulfilled'));
  const cardPick: CardPick | null =
    pickChoices.length && (!cardPickClosed || cardPickSent)
      ? {
          chosen: answered.length ? answered : picked,
          written,
          multiple,
          sent: cardPickSent,
          disabled: openChoices.length
            ? answersDisabled === true || sending || openAnswered
            : gone ||
              interactionClosed ||
              !message.answerChoicesPending ||
              !onAnswer ||
              answersDisabled === true ||
              sending,
          choose(index) {
            if (sending || openAnswered) return;
            setPicked((current) =>
              !multiple
                ? [index]
                : current.includes(index)
                  ? current.filter((value) => value !== index)
                  : [...current, index].sort((a, b) => a - b),
            );
            if (!multiple) setWritten('');
            setError('');
          },
          write(next) {
            if (sending || openAnswered) return;
            setWritten(next);
            if (!multiple && next.trim()) setPicked([]);
            setError('');
          },
          send(fallback) {
            if (sending || openAnswered || gone) return;
            const note = (written.trim() || fallback?.trim() || '').trim();
            const chosen = multiple || !note ? pickedChoices : [];
            if (!note && !chosen.length) return;
            const text = [choiceAnswerText(chosen), note].filter(Boolean).join('\n');
            const choiceIds = chosen.map((choice) => choice.id);
            const outcome = openChoices.length
              ? onChoose?.(text)
              : onAnswer?.(
                  text,
                  !choiceIds.length
                    ? { custom: true }
                    : note
                      ? { choiceIds, custom: true }
                      : { choiceIds },
                );
            if (!outcome) return;
            setSending(true);
            setError('');
            void outcome.then(
              (result) => {
                setSending(false);
                if (result === true) {
                  setWritten('');
                  if (!chosen.length) setPicked([]);
                } else if (result === 'unavailable') {
                  setGone(true);
                  setError('This choice is no longer available.');
                } else if (result === false) {
                  setError('Your choice could not be sent. Try again.');
                }
              },
              (cause) => {
                setSending(false);
                setError(errorMessage(cause));
              },
            );
          },
          skip() {
            if (sending || openAnswered || gone) return;
            if (!onDismiss) {
              setGone(true);
              setWritten('');
              setPicked([]);
              return;
            }
            setSending(true);
            setError('');
            void onDismiss().then(
              (ok) => {
                setSending(false);
                if (ok) {
                  setGone(true);
                  setWritten('');
                  setPicked([]);
                } else {
                  setError('Could not dismiss this prompt. Try again.');
                }
              },
              (cause) => {
                setSending(false);
                setError(errorMessage(cause));
              },
            );
          },
        }
      : null;
  return <CardPickContext.Provider value={cardPick}>{children}</CardPickContext.Provider>;
}
