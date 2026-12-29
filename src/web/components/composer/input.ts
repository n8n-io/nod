const touchKeyboardQuery = '(hover: none) and (pointer: coarse)';

export function touchKeyboard() {
  return typeof window !== 'undefined' && window.matchMedia?.(touchKeyboardQuery).matches === true;
}

export function subscribeTouchKeyboard(change: () => void) {
  const query = typeof window === 'undefined' ? undefined : window.matchMedia?.(touchKeyboardQuery);
  query?.addEventListener('change', change);
  return () => query?.removeEventListener('change', change);
}

export function clipboardFiles(clipboard: DataTransfer): File[] {
  const files = Array.from(clipboard.files ?? []);
  if (files.length) return files;
  return Array.from(clipboard.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}

export type FormattingCommand = 'link' | 'focus';

export interface FormattingControls {
  dismissed: boolean;
  focusPending?: boolean;
  failed?: boolean;
  link?: { url: string; apply?: boolean };
  open?(command: FormattingCommand): void;
}

const mac = () => /Mac|iPhone|iPad/.test(navigator.platform);

export function primaryKey(event: KeyboardEvent) {
  return mac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

export function editingShortcut(event: KeyboardEvent) {
  return (
    primaryKey(event) &&
    !(event.ctrlKey && event.altKey && !/^\w$/.test(event.key)) &&
    (event.altKey ? /[C0-6]/ : event.shiftKey ? /[SB789Z]/ : /[ABEIUYZ]/).test(
      String.fromCharCode(event.keyCode),
    )
  );
}

export function formattingKey(
  event: KeyboardEvent,
  controls: FormattingControls,
  selected: () => boolean,
  openLink: () => void,
) {
  if (event.key === 'Escape' && !controls.open) {
    const handled = Boolean(controls.focusPending);
    controls.focusPending = false;
    controls.dismissed = true;
    if (handled) event.stopPropagation();
    return handled;
  }
  if (event.altKey || event.shiftKey) return false;
  const link =
    (primaryKey(event) && event.key.toLowerCase() === 'k') ||
    (controls.focusPending && (event.key === 'Enter' || event.key === ' '));
  const focus =
    event.key === 'Tab' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !controls.dismissed &&
    !controls.failed;
  if ((!link && !focus) || !selected()) return false;
  event.preventDefault();
  if (controls.open) controls.open(link ? 'link' : 'focus');
  else {
    controls.focusPending = !link;
    if (link) openLink();
  }
  return true;
}
