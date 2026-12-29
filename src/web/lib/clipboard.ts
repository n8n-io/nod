export function selectedText(element: HTMLElement | null) {
  const selection = window.getSelection();
  return element &&
    selection &&
    !selection.isCollapsed &&
    element.contains(selection.anchorNode) &&
    element.contains(selection.focusNode)
    ? selection.toString()
    : '';
}

export async function copyContent(text: string, element?: HTMLElement | null) {
  const table = element?.matches('table') ? element : null;
  if (table)
    text = Array.from(table.querySelectorAll('tr'))
      .map((row) =>
        Array.from(row.querySelectorAll('th,td'))
          .map((cell) => (cell.textContent ?? '').replace(/[\t\n]+/g, ' '))
          .join('\t'),
      )
      .join('\n');
  if (element && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    const clone = element.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll('button,time,.copy-block,.browser-handoff,.setup-actions')
      .forEach((node) => node.remove());
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([clone.outerHTML], { type: 'text/html' }),
      }),
    ]);
  } else await navigator.clipboard.writeText(text);
}
