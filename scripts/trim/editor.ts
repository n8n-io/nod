import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync, type Plugin } from 'vite';

const version = '3.34.0';
const unused = new Set(
  `markdownOptions markdownTokenizer markdownTokenName parseMarkdown renderMarkdown insertTable addColumnBefore
  addColumnAfter deleteColumn addRowBefore deleteRow mergeCells splitCell mergeOrSplit toggleHeaderColumn
  toggleHeaderRow toggleHeaderCell setCellAttribute setCellSelection fixTables`.split(/\s+/),
);
const parts: Record<string, number> = {
  blockquote: 2,
  bold: 4,
  code: 3,
  'code-block': 3,
  document: 1,
  'hard-break': 3,
  heading: 2,
  'horizontal-rule': 3,
  italic: 4,
  link: 3,
  list: 18,
  paragraph: 2,
  strike: 3,
  table: 18,
  text: 2,
  underline: 3,
};

export const editorParts = Object.keys(parts).map((name) => ({
  name: `@tiptap/extension-${name}`,
  version,
}));

export function trimEditor(): Plugin {
  return {
    name: 'nod-trim-editor',
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      for (const name of Object.keys(parts)) {
        const installed = JSON.parse(
          readFileSync(
            join(import.meta.dirname, `../../node_modules/@tiptap/extension-${name}/package.json`),
            'utf8',
          ),
        );
        if (installed.version !== version)
          this.error(
            `scripts/trim/editor.ts matches @tiptap/extension-${name} ${version}, but ${installed.version} is installed. Check which of its parts Nod uses, then update the file.`,
          );
      }
    },
    transform(code, id) {
      const name = /[\\/]@tiptap[\\/]extension-([\w-]+)[\\/]dist[\\/]index\.js$/.exec(id)?.[1];
      const expected = name && parts[name];
      if (!expected) return null;
      const ranges: [number, number][] = [];
      const visit = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'Property' && unused.has(node.key.name))
          return void ranges.push([node.start, node.end]);
        for (const key in node) if (key !== 'type') visit(node[key]);
      };
      visit(parseSync(id, code).program);
      if (ranges.length !== expected)
        this.error(
          `scripts/trim/editor.ts found ${ranges.length} of ${expected} unused parts in ${id}.`,
        );
      let kept = '';
      let from = 0;
      for (const [start, end] of ranges) {
        kept += code.slice(from, start);
        from = end + (/^\s*,/.exec(code.slice(end, end + 9))?.[0].length ?? 0);
      }
      return { code: kept + code.slice(from), map: null };
    },
  };
}
