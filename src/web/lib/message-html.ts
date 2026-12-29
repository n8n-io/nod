import type { ElementContent, Properties, Root, RootContent } from 'hast';
import { h } from 'hastscript';

const aside = /<!--(?:-?>|[^]*?--!?>)|<(?:!(?!--)|\?|\/[^a-z>])[^>]*>/iy;
const tag =
  /<(\/?)([a-z][^\t\n\f\r />]*)(?=[\t\n\f\r />])(?=((?:[\t\n\f\r /]+|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"?|'[^']*'?|[^\t\n\f\r "'>][^\t\n\f\r >]*)?)?)*))\3>/iy;
const begun = /<(?:[a-z!?]|\/[^>])/iy;
const textOnly = /^(?:iframe|noembed|noframes|plaintext|script|style|textarea|title|xmp)$/;
const empty = /^(?:br|hr|img|input)$/;

const hidden = '\uFDD0\uFDD1';
const hide = (text: string) => text.replace(/[&<]/g, (mark) => hidden['&<'.indexOf(mark)]);
const reveal = (text: string) =>
  text.replace(/[\uFDD0\uFDD1]/g, (mark) => '&<'[hidden.indexOf(mark)]);

function finish(source: string, open: string): [html: string, open: string] {
  const at = (pattern: RegExp, index: number) => {
    pattern.lastIndex = index;
    return pattern.exec(source);
  };
  for (let index = 0; open !== 'plaintext';) {
    const next = open
      ? at(new RegExp(`</${open}[\\t\\n\\f\\r />]`, 'gi'), index)?.index
      : source.indexOf('<', index);
    if (next === undefined || next < 0) break;
    const found = at(aside, next) ?? at(tag, next);
    if (!found && at(begun, next)) return [source.slice(0, next), open];
    index = next + (found?.[0].length ?? 1);
    const name = found?.[2]?.toLowerCase();
    if (name) open = !found![1] && textOnly.test(name) ? name : '';
  }
  return [source.replace(/<\/?$/, hide), open];
}

export function rehypeMessageHtml() {
  return (tree: Root): Root => {
    const kept = `data-${Math.random().toString(36).slice(2)}`;
    const saved: Properties[] = [];
    const places = new Map<string, number>();
    let html = '';
    let raw = '';
    let open = '';
    const flush = () => {
      const [finished, state] = finish(raw, open);
      html += finished;
      open = state;
      raw = '';
    };
    const write = (nodes: RootContent[]) => {
      for (const node of nodes) {
        if (node.type === 'raw') raw += node.value;
        else if (raw) flush();
        if (node.type === 'text') html += hide(node.value);
        if (node.type !== 'element') continue;
        const { tagName, properties } = node;
        if (!open) {
          const key = JSON.stringify(properties);
          const place = places.get(key) ?? saved.push(properties) - 1;
          places.set(key, place);
          html += `<${tagName} ${kept}=${place}>`;
        }
        write(node.children);
        if (raw) flush();
        if (empty.test(tagName) || open === 'plaintext') continue;
        html += `</${open || tagName}>`;
        open = '';
      }
    };
    write(tree.children);
    flush();
    const template = new DOMParser().parseFromString('', 'text/html').createElement('template');
    template.innerHTML = html;
    const read = (parent: Node): ElementContent[] =>
      Array.from(parent.childNodes).flatMap((node): ElementContent[] => {
        if (node.nodeType === 3) return [{ type: 'text', value: reveal(node.nodeValue!) }];
        if (node.nodeType !== 1) return [];
        const { localName, attributes } = node as Element;
        const known = saved[Number(attributes.getNamedItem(kept)?.value || -1)];
        const given = Array.from(attributes, ({ name, value }) => [name, value]);
        return [h(localName, known ?? Object.fromEntries(given), read(node))];
      });
    return { type: 'root', children: read(template.content) };
  };
}
