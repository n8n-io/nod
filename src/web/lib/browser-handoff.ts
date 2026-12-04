import type { BrowserHandoffField, BrowserHandoffInput } from '../../shared/browser-handoff';

type Kind = BrowserHandoffField['kind'];
export type KeyboardKind = Exclude<Kind, 'select' | 'date'>;
export type MovedFrom = { label: string; value: string; row: boolean };
type Named = Pick<BrowserHandoffField, 'kind' | 'label'>;

export const keyboards: Record<
  KeyboardKind,
  {
    type: 'text' | 'password';
    inputMode?: 'email' | 'tel' | 'numeric' | 'url';
    autoComplete: string;
  }
> = {
  text: { type: 'password', autoComplete: 'off' },
  password: { type: 'password', autoComplete: 'off' },
  code: { type: 'text', inputMode: 'numeric', autoComplete: 'one-time-code' },
  email: { type: 'text', inputMode: 'email', autoComplete: 'off' },
  tel: { type: 'text', inputMode: 'tel', autoComplete: 'off' },
  numeric: { type: 'text', inputMode: 'numeric', autoComplete: 'off' },
  url: { type: 'text', inputMode: 'url', autoComplete: 'off' },
};
export const keyboardKinds = Object.keys(keyboards) as KeyboardKind[];
export const sentinel = ' ';

export const keyboardFor = (kind: Kind): KeyboardKind =>
  kind === 'select' || kind === 'date' ? 'text' : kind;

export function picked(field: BrowserHandoffField) {
  return field.kind === 'select' || field.kind === 'date';
}

export function controlFor(field: BrowserHandoffField) {
  if (field.kind === 'select') return 'select';
  if (field.kind === 'date') return `date:${field.inputType ?? 'date'}`;
  if (field.kind === 'code')
    return field.masked ? 'code:masked' : field.digits ? 'code' : 'code:letters';
  return field.multiline ? 'multiline' : field.kind;
}

export function keystrokes(text: string): BrowserHandoffInput[] {
  return text
    .split('\n')
    .flatMap((line, index) => [
      ...(index ? [{ type: 'key', key: 'Enter' } as const] : []),
      ...(line.match(/[\s\S]{1,2000}/gu) ?? []).map(
        (piece) => ({ type: 'text', text: piece }) as const,
      ),
    ]);
}

export function typed(value: string): BrowserHandoffInput[] {
  if (value.length < sentinel.length) return [{ type: 'key', key: 'Backspace' }];
  if (value.length === sentinel.length) return [];
  return keystrokes(value.startsWith(sentinel) ? value.slice(sentinel.length) : value);
}

const whole = (value: string): BrowserHandoffInput[] => [
  { type: 'key', key: 'Control+a' },
  ...(value ? keystrokes(value) : [{ type: 'key', key: 'Backspace' } as const]),
];

export function shadowEdit(
  before: string,
  after: string,
  fresh = false,
  replace = true,
): BrowserHandoffInput[] {
  if (after === before) return [];
  const old = Array.from(before);
  const now = Array.from(after);
  let same = 0;
  while (same < old.length && same < now.length && old[same] === now[same]) same++;
  const gone = old.length - same;
  if (replace && ((fresh && before) || gone > 64 || (gone && same < now.length)))
    return whole(after);
  return [
    ...Array.from({ length: gone }, () => ({ type: 'key', key: 'Backspace' }) as const),
    ...keystrokes(now.slice(same).join('')),
  ];
}

export function sameRow(a: Named, b: Named) {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'code') return true;
  return /\d/.test(a.label) && a.label.replace(/\d+/g, '#') === b.label.replace(/\d+/g, '#');
}

export function movedOn(
  before: MovedFrom | undefined,
  left: Named,
  next: Named,
  value: string,
): MovedFrom {
  const shown = left.kind === 'password' ? '•'.repeat(Math.min(value.length, 12)) : value;
  if (!sameRow(left, next))
    return { label: left.label || 'Previous field', value: shown, row: false };
  return {
    label: left.kind === 'password' ? 'Password' : 'Code',
    value: (before?.row ? before.value + shown : shown).slice(-64),
    row: true,
  };
}

export function codeInput(value: string, length = 12) {
  return {
    type: 'code',
    text: value.replace(/[^0-9A-Za-z]/g, '').slice(0, Math.min(length, 12)),
  } as const;
}

export function backFromEmpty(
  field: BrowserHandoffField | undefined,
): BrowserHandoffInput | undefined {
  if (!field || field.kind === 'password' || field.row) return undefined;
  return { type: 'key', key: 'Backspace' };
}

export function pageFormatted(value: string, page: string) {
  const plain = (text: string) => text.replace(/[\s/\-.()]/g, '');
  return page !== value && plain(page) === plain(value);
}

export function onField(
  fields: readonly (readonly number[])[] | undefined,
  at: { x: number; y: number },
  slop: { x: number; y: number },
) {
  if (!fields) return true;
  return fields.some(
    ([left, top, width, height]) =>
      at.x >= left - slop.x &&
      at.x <= left + width + slop.x &&
      at.y >= top - slop.y &&
      at.y <= top + height + slop.y,
  );
}

export function aimed(input: BrowserHandoffInput, id: string | undefined): BrowserHandoffInput {
  return id &&
    (input.type === 'text' ||
      input.type === 'key' ||
      input.type === 'choose' ||
      input.type === 'code')
    ? { ...input, field: id }
    : input;
}
