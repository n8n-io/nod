export const browserTextEntryRoles = new Set(['textbox', 'searchbox']);

export const browserInputRoles = new Set([
  'link',
  'tab',
  'switch',
  'checkbox',
  'radio',
  'textbox',
  'searchbox',
  'combobox',
  'spinbutton',
  'listbox',
  'option',
]);

const passiveAncestorRoles = new Set([
  'RootWebArea',
  'document',
  'dialog',
  'alertdialog',
  'region',
  'group',
  'form',
  'generic',
]);

export function isPassiveBrowserAncestor(targetRole: string, ancestorRole: string) {
  return (
    passiveAncestorRoles.has(ancestorRole) ||
    (targetRole === 'option' && ancestorRole === 'listbox') ||
    (browserTextEntryRoles.has(targetRole) && ancestorRole === 'combobox')
  );
}

export function primaryBrowserControl<T extends { role: string }>(
  controls: readonly T[] | undefined,
) {
  const first = controls?.[0];
  if (!first) return undefined;
  return controls.slice(1).every((ancestor) => isPassiveBrowserAncestor(first.role, ancestor.role))
    ? first
    : undefined;
}
