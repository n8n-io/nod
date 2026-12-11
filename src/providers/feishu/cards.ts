import type { TapResult } from '../../ports/messaging.ts';

export type FeishuTap =
  { nod: 'approve' } | { nod: 'decline' } | { nod: 'pick'; id: string; index: number };
export type FeishuTapText = TapResult | 'checking';
export type FeishuLocale = 'zh' | 'en';
type Card = { schema: '2.0'; config: object; body: { elements: Record<string, unknown>[] } };

const texts: Record<FeishuTapText, Record<FeishuLocale, string>> = {
  recorded: { zh: '已记录你的回答。', en: 'Answer recorded.' },
  answered: { zh: '这个问题已经回答过了。', en: 'This was already answered.' },
  expired: {
    zh: '这个请求已过期，如果仍需要，请再问 Nod。',
    en: 'This request expired. Ask Nod again if you still want it.',
  },
  unavailable: { zh: '这次点击没有记录任何回答。', en: 'No answer was recorded for this tap.' },
  retry: {
    zh: 'Nod 仍在处理这个会话，请稍后再点。',
    en: 'Nod is still processing this chat. Try tapping again.',
  },
  checking: { zh: 'Nod 正在确认你的回答…', en: 'Nod is checking your answer…' },
};
const notes = {
  chosen: { zh: '已选择：', en: 'Chosen: ' },
  answered: { zh: '已在别处回答', en: 'Answered elsewhere' },
  expired: { zh: '已过期', en: 'Expired' },
  finished: { zh: '已结束', en: 'Finished' },
};

export function feishuProgressCard(status: string) {
  return {
    schema: '2.0',
    config: { update_multi: true },
    body: {
      elements: [
        {
          tag: 'div',
          element_id: 'nod_progress',
          text: { tag: 'plain_text', content: `⏳ ${status}` },
        },
      ],
    },
  };
}

export function feishuProgressDone(locale: FeishuLocale) {
  return {
    schema: '2.0',
    config: { update_multi: true },
    body: {
      elements: [
        {
          tag: 'div',
          element_id: 'nod_progress_done',
          text: {
            tag: 'plain_text',
            content: notes.finished[locale],
            text_color: 'grey',
            text_size: 'notation',
          },
        },
      ],
    },
  };
}

export function feishuProgressOpen(card: unknown) {
  const elements = (card as Partial<Card> | undefined)?.body?.elements;
  return Array.isArray(elements) && elements.some((item) => item.element_id === 'nod_progress');
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function feishuLocale(locale: string | null | undefined): FeishuLocale {
  return /^zh(?:[-_]|$)/i.test(locale ?? '') ? 'zh' : 'en';
}

export function feishuTapText(result: FeishuTapText, locale: FeishuLocale) {
  return texts[result][locale];
}

function shorten(text: string, limit: number) {
  const graphemes = Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    ({ segment }) => segment,
  );
  return graphemes.length > limit
    ? `${graphemes
        .slice(0, limit - 1)
        .join('')
        .trimEnd()}…`
    : text;
}

function button(id: string, label: string, value: FeishuTap, primary = false) {
  return {
    tag: 'button',
    element_id: id,
    text: { tag: 'plain_text', content: label },
    type: primary ? 'primary' : 'default',
    width: 'fill',
    behaviors: [{ type: 'callback', value }],
  };
}

function card(markdown: string, actions: Record<string, unknown>[]): Card {
  return {
    schema: '2.0',
    config: { update_multi: true },
    body: { elements: [{ tag: 'markdown', content: markdown }, ...actions] },
  };
}

export function feishuApprovalCard(markdown: string, labels: { approve: string; decline: string }) {
  return card(markdown, [
    {
      tag: 'column_set',
      element_id: 'nod_actions',
      columns: [
        {
          tag: 'column',
          width: 'weighted',
          weight: 1,
          elements: [button('nod_approve', shorten(labels.approve, 60), { nod: 'approve' }, true)],
        },
        {
          tag: 'column',
          width: 'weighted',
          weight: 1,
          elements: [button('nod_decline', shorten(labels.decline, 60), { nod: 'decline' })],
        },
      ],
    },
  ]);
}

export function feishuChoiceButtons(interaction: {
  id: string;
  options: Array<{ label: string }>;
}) {
  return interaction.options.slice(0, 6).map((option, index) =>
    button(`nod_pick_${index}`, shorten(`${index + 1}. ${option.label}`, 60), {
      nod: 'pick',
      id: interaction.id,
      index,
    }),
  );
}

export function feishuChoiceCard(
  markdown: string,
  interaction: { id: string; options: Array<{ label: string }> },
) {
  return card(markdown, feishuChoiceButtons(interaction));
}

export function feishuAnsweredCard(
  original: unknown,
  result: 'recorded' | 'answered' | 'expired',
  chosen: string | undefined,
  locale: FeishuLocale,
) {
  const parsed = original as Partial<Card> | undefined;
  if (parsed?.schema !== '2.0' || !Array.isArray(parsed.body?.elements)) return undefined;
  const note =
    result === 'recorded'
      ? chosen
        ? `${notes.chosen[locale]}${chosen}`
        : feishuTapText('recorded', locale)
      : notes[result][locale];
  return {
    ...parsed,
    body: {
      ...parsed.body,
      elements: [
        ...parsed.body.elements.filter(
          (element) => !String(element.element_id ?? '').startsWith('nod_'),
        ),
        {
          tag: 'div',
          element_id: 'nod_note',
          text: { tag: 'plain_text', content: note, text_color: 'grey', text_size: 'notation' },
        },
      ],
    },
  };
}

export function feishuChosenLabel(original: unknown, tap: FeishuTap) {
  const elements = (original as Partial<Card> | undefined)?.body?.elements ?? [];
  const id =
    tap.nod === 'pick'
      ? `nod_pick_${tap.index}`
      : tap.nod === 'approve'
        ? 'nod_approve'
        : 'nod_decline';
  const find = (items: unknown[]): string | undefined => {
    for (const item of items as Record<string, any>[]) {
      if (item?.element_id === id) return item.text?.content;
      const nested = find([...(item?.columns ?? []), ...(item?.elements ?? [])]);
      if (nested) return nested;
    }
  };
  return find(elements);
}

export function feishuTap(value: unknown): FeishuTap | undefined {
  const tap = value as Record<string, unknown> | null;
  if (tap?.nod === 'approve' || tap?.nod === 'decline')
    return Object.keys(tap).length === 1 ? { nod: tap.nod } : undefined;
  if (
    tap?.nod === 'pick' &&
    Object.keys(tap).length === 3 &&
    typeof tap.id === 'string' &&
    uuid.test(tap.id) &&
    Number.isInteger(tap.index) &&
    (tap.index as number) >= 0 &&
    (tap.index as number) < 6
  )
    return { nod: 'pick', id: tap.id, index: tap.index as number };
}
