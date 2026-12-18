import type { AnswerChoice, AnswerChoices } from './answer-choices';

export function choiceAnswerText(options: AnswerChoice[]) {
  return options
    .map(({ label, description }) => {
      const detail = description?.trim();
      return detail && detail.toLowerCase() !== label.trim().toLowerCase()
        ? `${label.trim()}: ${detail}`
        : label.trim();
    })
    .join('\n');
}

export function writtenAnswer(options: AnswerChoice[], text: string) {
  const chosen = `${choiceAnswerText(options)}\n`;
  return text.startsWith(chosen) ? text.slice(chosen.length).trim() : '';
}

export function questionWithChoices(question: string, choices: AnswerChoices) {
  const last =
    question
      .trimEnd()
      .split(/\n[ \t]*\n/)
      .at(-1) ?? '';
  const delimiter = /^ {0,3}\d{1,9}\.(?:[ \t]|$)/m.test(last) ? ')' : '.';
  return [
    question,
    choices.options
      .map((option, index) => `${index + 1}${delimiter} ${choiceAnswerText([option])}`)
      .join('\n'),
  ].join('\n\n');
}

export function splitQuestion(text: string) {
  const whole = text.trim();
  const question = whole
    .split(/\n[ \t]*\n/)
    .at(-1)!
    .trim();
  const lead = whole.slice(0, whole.length - question.length).trimEnd();
  return lead &&
    !question.includes('\n') &&
    /[?？؟][*_"'”’)\]]*$/.test(question) &&
    !/^(```|~~~|[-*+] |\d+[.)] |[|>#])/.test(question) &&
    (lead.match(/^[ \t]*(```|~~~)/gm)?.length ?? 0) % 2 === 0
    ? { lead, question }
    : { lead: '', question: whole };
}
