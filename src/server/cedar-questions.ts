import { createHash } from 'node:crypto';
import { answerChoicesSchema, type AnswerChoices } from '../shared/answer-choices.ts';
import { channelText } from './channel-text.ts';
import { confirmationText } from './communication.ts';

export function cedarHandoffLink(text: string) {
  return (
    channelText(text).secureAction ||
    /\/api\/apps\/(?:callback|connect|setup)(?![\p{L}\p{M}\p{N}_])/iu.test(text) ||
    /\/payments\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\b/iu.test(text) ||
    /^\[[^\]\r\n]+\]\(<https?:\/\/[^<>\s]+>\)$/iu.test(text.trim())
  );
}

export function cedarQuestion(text: string, answerChoices: unknown) {
  const question = text.trim();
  let choices: AnswerChoices | null = null;
  if (answerChoices !== null) {
    const parsed = answerChoicesSchema.safeParse(answerChoices);
    if (!parsed.success) return;
    choices = parsed.data;
  }
  if (!question || Buffer.byteLength(question) > 4000) return;
  const lines = [
    question,
    ...(choices?.options.flatMap(({ label, description }) =>
      description === undefined ? [label] : [label, description],
    ) ?? []),
  ];
  if (
    lines.some(
      (line) =>
        confirmationText(line) !== line ||
        channelText(line).text !== line ||
        cedarHandoffLink(line),
    )
  )
    return;

  const digest = createHash('sha256')
    .update(JSON.stringify([question, choices]))
    .digest('hex');
  return { question, choices, digest };
}
