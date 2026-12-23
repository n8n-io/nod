const modifiers = new Set(['alt', 'control', 'ctrl', 'meta', 'cmd', 'command', 'shift']);
const textEntryKeys = new Set([
  'arrowleft',
  'arrowright',
  'arrowup',
  'arrowdown',
  'backspace',
  'delete',
  'end',
  'home',
  'pagedown',
  'pageup',
  'space',
]);

export function isEnterKey(key: string | undefined) {
  const value = (key ?? '')
    .split('+')
    .filter((part) => !modifiers.has(part.toLowerCase()))
    .join('+');
  return ['enter', 'return', 'numpadenter', '\r', '\n'].includes(value.toLowerCase());
}

export function isTextEntryKey(key: string | undefined) {
  if (!key) return false;
  const value = /^shift\+/i.test(key) ? key.slice(6) : key;
  if (!value) return false;
  if (textEntryKeys.has(value.toLowerCase())) return true;
  const code = [...value].length === 1 ? value.codePointAt(0) : undefined;
  return (
    code !== undefined &&
    code >= 0x20 &&
    (code < 0x7f || code > 0x9f) &&
    code !== 0x2028 &&
    code !== 0x2029
  );
}

export function isTabKey(key: string | undefined) {
  const parts = (key ?? '').split('+').map((part) => part.toLowerCase());
  const base = parts.at(-1);
  return (base === 'tab' || base === '\t') && parts.slice(0, -1).every((part) => part === 'shift');
}
