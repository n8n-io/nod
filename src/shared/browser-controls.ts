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
  'WebArea',
  'document',
  'Iframe',
  'IframePresentational',
  'application',
  'article',
  'alert',
  'alertdialog',
  'banner',
  'blockquote',
  'caption',
  'cell',
  'columnheader',
  'complementary',
  'contentinfo',
  'definition',
  'DescriptionList',
  'DescriptionListDetail',
  'DescriptionListTerm',
  'dialog',
  'directory',
  'feed',
  'figure',
  'FooterAsNonLandmark',
  'form',
  'generic',
  'GenericContainer',
  'grid',
  'gridcell',
  'group',
  'HeaderAsNonLandmark',
  'LayoutTable',
  'LayoutTableCell',
  'LayoutTableRow',
  'list',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'navigation',
  'none',
  'note',
  'paragraph',
  'presentation',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'search',
  'section',
  'Section',
  'SectionWithoutName',
  'sectionfooter',
  'sectionheader',
  'status',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'timer',
  'toolbar',
  'treegrid',
]);

export function isPassiveBrowserAncestor(targetRole: string, ancestorRole: string) {
  return (
    passiveAncestorRoles.has(ancestorRole) ||
    (targetRole === 'option' && ancestorRole === 'listbox') ||
    ((targetRole === 'textbox' || targetRole === 'searchbox') && ancestorRole === 'combobox')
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
