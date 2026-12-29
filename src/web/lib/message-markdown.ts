import type { Element, ElementContent, Properties, Root, Text } from 'hast';

interface Block {
  tag: string;
  parent?: Block;
  children: Block[];
  lines: string[];
  start: number;
  end: number;
  depth: number;
  indent: number;
  marker: string;
  info: string;
  closed?: boolean;
}
interface Reader {
  gfm: boolean;
  last: number;
}
interface Item {
  node: ElementContent;
  mark?: string;
  opens?: boolean;
  closes?: boolean;
}

const beyond = Symbol('Markdown for the full parser');
const punctuation = /[!-/:-@[-`{-~]/;
const reference = /&(?:#\d|#x[\da-f]|[a-z][a-z\d]*;)/iy;
const markup = /<(?:[a-z!?/]|[^\s<>@]+@)/iy;
const safeLink = /^(?:(?:https?|ircs?|mailto|xmpp):|[^:]*(?:[/?#]|$))/;
const safeImage = /^(?:https?:|[^:]*(?:[/?#]|$))/;
const address = /https?:\/\/[-.\w]|www\.|[-.\w+]@[-\w]+\.[-\w]/i;
const email = /[-.\w+]+@(?:[-\w]|\.(?=[a-z\d]))+/iy;
const urlEnd = /(?:[!"')*,.:;?_~]|&[a-z]+;|\](?![([\s]|$))*(?:\](?=[([\s]|$)|(?=[<\s]|$))/iy;
const delimiterRow = /^\|? *:?-+:? *(?:\| *:?-+:? *)*(?:\| *)?$/;

function stop(): never {
  throw beyond;
}
function matchAt(pattern: RegExp, source: string, at: number) {
  pattern.lastIndex = at;
  return pattern.exec(source)?.[0];
}
const text = (value: string): Text => ({ type: 'text', value });
const element = (
  tagName: string,
  children: ElementContent[] = [],
  properties: Properties = {},
): Element => ({ type: 'element', tagName, properties, children });
const isList = ({ tag }: Block) => tag === 'ul' || tag === 'ol';
const spaces = (line: string) => line.search(/[^ ]|$/);
function trim(line: string, start = true) {
  let end = line.length;
  while (line[end - 1] === ' ') end--;
  return line.slice(start ? Math.min(spaces(line), end) : 0, end);
}

function readBlocks(source: string, gfm: boolean) {
  const root: Block = {
    tag: 'root',
    children: [],
    lines: [],
    start: 0,
    end: 0,
    depth: 0,
    indent: 0,
    marker: '',
    info: '',
  };
  source.split('\n').forEach((line, row) => {
    let rest = line;
    let at = root;
    let child: Block | undefined;
    let quoted = false;
    const touch = (block?: Block) => {
      for (let each = block; each; each = each.parent) each.end = row;
    };
    const add = (tag: string, extra?: Partial<Block>) => {
      while (tag !== 'li' && isList(at)) at = at.parent!;
      const previous = at.children.at(-1);
      if (
        quoted &&
        previous &&
        isList(previous) &&
        row > previous.end + 1 &&
        (at.tag === 'li' || /^(blockquote|[ou]l)$/.test(tag))
      )
        stop();
      const depth = at.depth + 1;
      if (depth > 100) stop();
      const block = {
        ...root,
        tag,
        depth,
        parent: at,
        children: [],
        lines: [],
        start: row,
        ...extra,
      };
      at.children.push(block);
      touch(block);
      return block;
    };
    while ((child = at.children.at(-1)) && !child.closed) {
      const indent = spaces(rest);
      if (child.tag === 'blockquote') {
        quoted = true;
        if (indent > 3 || rest[indent] !== '>') break;
        rest = rest.slice(indent + (rest[indent + 1] === ' ' ? 2 : 1));
        touch(child);
      } else if (child.tag === 'li') {
        if (indent === rest.length ? !child.children.length : indent < child.indent) break;
        rest = rest.slice(child.indent);
      } else if (!isList(child)) break;
      at = child;
    }
    if (child?.closed) child = undefined;
    if (line.includes('\t') && (child?.tag !== 'pre' || at !== root || child.indent)) stop();
    if (child?.tag === 'pre') {
      if (/^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rest)?.[1].startsWith(child.marker))
        child.closed = true;
      else child.lines.push(rest.slice(Math.min(child.indent, spaces(rest))));
      return touch(child);
    }
    let tip = child;
    for (let last; (last = tip?.children.at(-1)) && !last.closed;) tip = last;
    if (quoted && tip?.tag === 'li' && !isList(child!)) stop();
    let paragraph = tip?.tag === 'p' ? tip : undefined;
    const interrupts = !!paragraph && child === paragraph;
    for (;;) {
      const direct = paragraph && child === paragraph;
      const indent = spaces(rest);
      const content = rest.slice(indent);
      if (!content) {
        if (child) child.closed = true;
        else if (at.tag === 'li' && quoted) stop();
        return;
      }
      if (indent > 3) {
        if (!paragraph) stop();
        break;
      }
      if (content[0] === '>') {
        at = add('blockquote');
        rest = content.slice(content[1] === ' ' ? 2 : 1);
        child = paragraph = undefined;
        continue;
      }
      if (matchAt(markup, content, 0) !== undefined && content[0] === '<') stop();
      if (content.startsWith('[^') && content.includes(']:')) stop();
      const heading = /^(#{1,6})(?: +(.*))?$/s.exec(content);
      if (heading) {
        const words = trim(heading[2] ?? '');
        let end = words.length;
        while (words[end - 1] === '#') end--;
        const ended = !end || words[end - 1] === ' ';
        add(`h${heading[1].length}`, {
          lines: [ended ? words.slice(0, end) : words],
          closed: true,
        });
        return;
      }
      const fence = /^(`{3,}(?=[^`]*$)|~{3,}) *(.*)$/s.exec(content);
      if (fence) {
        if (/[\\&]/.test(fence[2])) stop();
        add('pre', { marker: fence[1], indent, info: fence[2].split(/\s/)[0] });
        return;
      }
      if (gfm && direct && delimiterRow.test(content) && /^(?!- +[^ ]).*[|:]/s.test(content)) {
        const header = paragraph!.lines.at(-1)!;
        if (/^ *\| *$/.test(header)) stop();
        if (cells(header).length === cells(content).length) {
          if (paragraph!.marker || spaces(header) > 3) stop();
          paragraph!.lines.pop();
          if (!paragraph!.lines.length) at.children.pop();
          add('table', { lines: [header], info: content, start: row - 1 });
          return;
        }
      }
      if (direct && /^(?:=+|-+) *$/.test(content)) {
        paragraph!.tag = content[0] === '=' ? 'h1' : 'h2';
        paragraph!.closed = true;
        return touch(paragraph);
      }
      if (/^(?:(?:\* *){3,}|(?:_ *){3,}|(?:- *){3,})$/.test(content)) {
        add('hr', { closed: true });
        return;
      }
      const item = /^(?:([-+*])|(\d{1,9})([.)]))( +|$)/.exec(content);
      const empty = item && item[0].length === content.length;
      if (item && !(interrupts && (empty || (item[2] && item[2] !== '1')))) {
        const marker = item[1] ?? item[3];
        if (!isList(at) || at.marker !== marker)
          at = add(item[1] ? 'ul' : 'ol', { marker, info: item[2] ?? '' });
        const width = item[0].length - item[4].length;
        const inside = empty || item[4].length > 4 ? width + 1 : item[0].length;
        at = add('li', { indent: indent + inside });
        rest = content.slice(inside);
        child = paragraph = undefined;
        continue;
      }
      break;
    }
    if (child?.tag === 'table') {
      child.lines.push(rest);
      return touch(child);
    }
    if (tip?.tag === 'table') stop();
    if (!paragraph) paragraph = add('p');
    else if (child !== paragraph) paragraph.marker = 'lazy';
    paragraph.lines.push(rest);
    touch(paragraph);
  });
  return root;
}

function cells(row: string) {
  if (row.includes('\\|')) stop();
  return trim(row)
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => trim(cell));
}

const kind = (character = '') =>
  !character || /\s/.test(character) ? 1 : /[\p{P}\p{S}]/u.test(character) ? 2 : 0;

function findAddress(source: string, at: number) {
  const before = source[at - 1] ?? '';
  if (!/[-+.\w/]/.test(before)) {
    const found = matchAt(email, source, at);
    if (found?.includes('.', found.indexOf('@')) && /[a-z]$/i.test(found))
      return { label: found, href: `mailto:${found}` };
  }
  const protocol = !/[a-z]/i.test(before) && matchAt(/https?:\/\//iy, source, at);
  if (!protocol && !(/^[ \n*_[\]~(]?$/.test(before) && matchAt(/www\.(?!$)/iy, source, at))) return;
  let end = at + (protocol || '').length;
  if (protocol && kind(source[end])) return;
  let inside = 0;
  const endsAt = (index: number) => {
    if (index < inside) return false;
    if (matchAt(urlEnd, source, index) !== undefined) return true;
    inside = index + matchAt(/[!"')*,.:;?_~]*/y, source, index)!.length;
    return false;
  };
  const segments = [''];
  for (; end < source.length; end++) {
    const character = source[end];
    if (character === '.' || character === '_') {
      if (endsAt(end)) break;
      if (character === '.') segments.push('');
      else segments[segments.length - 1] += '_';
    } else if (character !== '-' && kind(character)) break;
    else segments[segments.length - 1] += character;
  }
  if (segments.slice(-2).join('').includes('_') || !segments.join('')) return;
  let depth = 0;
  for (; end < source.length; end++) {
    const character = source[end];
    if (/\s/.test(character)) break;
    if (character === '(') depth++;
    else if (character === ')' && depth > 0) depth--;
    else if (/[!"&'),.:;<?\]_~*]/.test(character) && endsAt(end)) break;
    else if (character === ')') depth--;
  }
  const label = source.slice(at, end);
  return { label, href: protocol ? label : `http://${label}` };
}

function readDestination(source: string, open: number) {
  let at = open + 1;
  const skip = () => {
    const from = at;
    while (source[at] === ' ' || source[at] === '\n') at++;
    return at > from;
  };
  skip();
  if (source[at] === '<') stop();
  const from = at;
  let depth = 0;
  for (; at < source.length; at++) {
    const character = source[at];
    if (character === '\\' && /[()\\]/.test(source[at + 1] ?? '')) at++;
    else if (character <= ' ' || character === '\x7f' || (character === ')' && !depth)) break;
    else if (character === '(' && depth++ > 31) return;
    else if (character === ')') depth--;
  }
  if (depth || at === source.length) return;
  const url = source.slice(from, at);
  if (skip() && at > from) {
    if (source[at] === '(') stop();
    const title = matchAt(/"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/y, source, at);
    if (title) at += title.length;
    skip();
  }
  if (source[at] !== ')') return;
  if (/&[#\w]+;/.test(url)) stop();
  return { url: url.replace(/\\([!-/:-@[-`{-~])/g, '$1'), end: at + 1 };
}

function join(nodes: ElementContent[]) {
  const joined: ElementContent[] = [];
  for (const node of nodes) {
    const last = joined.at(-1);
    if (node.type !== 'text') {
      const head = (node as Element).children[0];
      const starts = last?.type === 'text' && last.value === '\n';
      if (starts && head?.type === 'text' && head.value[0] === ' ') stop();
      joined.push(node);
    } else if (last?.type === 'text') last.value += node.value;
    else if (node.value) joined.push(node);
  }
  return joined;
}

function pair(items: Item[]) {
  for (let close = 0; close < items.length; close++) {
    const end = items[close];
    if (!end.closes) continue;
    for (let open = close - 1; open >= 0; open--) {
      const start = items[open];
      if (!start.opens || start.mark !== end.mark) continue;
      const left = start.node as Text;
      const right = end.node as Text;
      const sum = left.value.length + right.value.length;
      if ((start.closes || end.opens) && right.value.length % 3 && !(sum % 3)) continue;
      const used = left.value.length > 1 && right.value.length > 1 ? 2 : 1;
      left.value = left.value.slice(used);
      right.value = right.value.slice(used);
      if (!left.value) start.opens = false;
      if (!right.value) end.closes = end.opens = false;
      const inside = join(items.slice(open + 1, close).map(({ node }) => node));
      items.splice(open + 1, close - open - 1, {
        node: element(used > 1 ? 'strong' : 'em', inside),
      });
      close = open + 1;
      break;
    }
  }
  return join(items.map(({ node }) => node));
}

const wordsOf = (nodes: ElementContent[]): string =>
  nodes
    .map((node) =>
      node.type === 'text'
        ? node.value
        : node.type !== 'element'
          ? ''
          : node.tagName === 'img'
            ? String(node.properties.alt)
            : node.tagName === 'br'
              ? stop()
              : wordsOf(node.children),
    )
    .join('');

function hasAddress(nodes: ElementContent[]): boolean {
  return nodes.some((node) =>
    node.type === 'text'
      ? address.test(node.value)
      : node.type === 'element' &&
        node.tagName !== 'a' &&
        node.tagName !== 'code' &&
        hasAddress(node.children),
  );
}

function readInline(source: string, gfm: boolean) {
  const items: Item[] = [];
  const brackets: Item[] = [];
  let plain = '';
  let at = 0;
  const push = (item: Item) => {
    if (plain) items.push({ node: text(plain) });
    plain = '';
    items.push(item);
  };
  while (at < source.length) {
    const character = source[at];
    if (gfm && !brackets.length && /[-+.\w]/.test(character)) {
      const found = findAddress(source, at);
      if (found) {
        push({
          node: element(
            'a',
            [text(found.label)],
            safeLink.test(found.href) ? { href: found.href } : {},
          ),
        });
        at += found.label.length;
        continue;
      }
    }
    if (character === '\\') {
      const next = source[at + 1];
      if (next === '\n') {
        push({ node: element('br') });
        plain = '\n';
        at += 2 + spaces(source.slice(at + 2));
      } else if (next && punctuation.test(next)) {
        plain += next;
        at += 2;
      } else {
        plain += character;
        at++;
      }
    } else if (character === '\n') {
      const kept = trim(plain, false);
      const hard = plain.length - kept.length > 1;
      plain = kept;
      if (hard) push({ node: element('br') });
      plain += '\n';
      at += 1 + spaces(source.slice(at + 1));
    } else if (character === '`') {
      const run = matchAt(/`+/y, source, at)!;
      const from = at + run.length;
      let closing: RegExpExecArray | undefined;
      for (const ticks of source.slice(from).matchAll(/`+/g))
        if (ticks[0] === run) {
          closing = ticks;
          break;
        }
      at = from;
      if (closing) {
        const code = source.slice(from, from + closing.index).replace(/\n/g, ' ');
        const padded = code[0] === ' ' && code.at(-1) === ' ' && /[^ ]/.test(code);
        if (code.length && brackets.some(({ mark }) => mark === '![')) stop();
        push({ node: element('code', [text(padded ? code.slice(1, -1) : code)]) });
        at += closing.index + run.length;
      } else plain += run;
    } else if (character === '*' || character === '_' || (gfm && character === '~')) {
      const run = matchAt(
        character === '*' ? /\*+/y : character === '_' ? /_+/y : /~+/y,
        source,
        at,
      )!;
      const previous = source[at - 1];
      const next = source[(at += run.length)];
      const before = kind(previous);
      const after = kind(next);
      const near = (neighbour?: string) =>
        character !== '~' && !!neighbour && (gfm ? '*_~' : '*_').includes(neighbour);
      const left = !after || (after === 2 && !!before) || near(next);
      const right = !before || (before === 2 && !!after) || near(previous);
      if (character === '~') {
        const same = ({ mark, opens }: Item) => mark === run && opens;
        if (run.length > 2) plain += run;
        else if (right && items.some(same)) stop();
        else push({ node: text(run), mark: run, opens: left });
      } else
        push({
          node: text(run),
          mark: character,
          opens: character === '*' ? left : left && (!!before || !right),
          closes: character === '*' ? right : right && (!!after || !left),
        });
    } else if (character === '[' || (character === '!' && source[at + 1] === '[')) {
      const mark = character === '[' ? '[' : '![';
      push({ node: text(mark), mark });
      brackets.push(items.at(-1)!);
      at += mark.length;
    } else if (character === ']') {
      const start = brackets.pop();
      const target =
        start && start.mark !== '-' && source[at + 1] === '(' && readDestination(source, at + 1);
      if (target) {
        push({ node: text('') });
        const inside = pair(items.splice(items.lastIndexOf(start) + 1));
        const { url } = target;
        items.pop();
        if (start.mark === '![')
          push({
            node: element('img', [], {
              ...(safeImage.test(url) && { src: url }),
              alt: wordsOf(inside),
            }),
          });
        else {
          push({ node: element('a', inside, safeLink.test(url) ? { href: url } : {}) });
          for (const bracket of brackets) if (bracket.mark === '[') bracket.mark = '-';
        }
        at = target.end;
      } else {
        if (start) start.mark = undefined;
        plain += character;
        at++;
      }
    } else {
      if (matchAt(reference, source, at) !== undefined || matchAt(markup, source, at) !== undefined)
        stop();
      const word = matchAt(/\d+|[a-z]+/iy, source, at) ?? character;
      plain += word;
      at += word.length;
    }
  }
  push({ node: text('') });
  const nodes = pair(items);
  if (gfm && hasAddress(nodes)) stop();
  return nodes;
}

const wrap = (nodes: ElementContent[], edges = true) => [
  ...(edges ? [text('\n')] : []),
  ...nodes.flatMap((node, index) => (index ? [text('\n'), node] : [node])),
  ...(edges && nodes.length ? [text('\n')] : []),
];

function build(block: Block, reader: Reader): Element {
  const { tag, children, lines } = block;
  if (tag === 'pre') {
    if (!block.closed && !lines.at(-1)) {
      if (block.end < reader.last || (block.parent!.parent && lines.length > 1 && !lines.at(-2)))
        stop();
      lines.pop();
    }
    const code = lines.join('\n');
    return element('pre', [
      element(
        'code',
        [text(code && `${code}\n`)],
        block.info ? { className: [`language-${block.info}`] } : {},
      ),
    ]);
  }
  if (tag === 'table') {
    const align = cells(block.info).map((cell) =>
      cell.endsWith(':') ? (cell[0] === ':' ? 'center' : 'right') : cell[0] === ':' ? 'left' : '',
    );
    const [head, ...rows] = lines.map((line, index) => {
      const row = cells(line);
      if (row.length > align.length) stop();
      return element(
        'tr',
        wrap(
          align.map((side, column) =>
            element(
              index ? 'td' : 'th',
              readInline(row[column] ?? '', reader.gfm),
              side ? { align: side } : {},
            ),
          ),
        ),
      );
    });
    return element(
      'table',
      wrap([
        element('thead', wrap([head])),
        ...(rows.length ? [element('tbody', wrap(rows))] : []),
      ]),
    );
  }
  if (isList(block)) {
    const gap = (each: Block, index: number, all: Block[]) =>
      index > 0 && each.start > all[index - 1].end + 1;
    const loose = children.some(gap) || children.some((item) => item.children.some(gap));
    const items = children.map((item) => listItem(item, loose, reader));
    return element(tag, wrap(items), {
      ...(tag === 'ol' && Number(block.info) !== 1 && { start: Number(block.info) }),
      ...(items.some(({ properties }) => properties.className) && {
        className: ['contains-task-list'],
      }),
    });
  }
  if (children.length || tag === 'blockquote')
    return element(tag, wrap(children.map((child) => build(child, reader))));
  const words = trim(lines.join('\n'));
  if (words[0] === '[' && words.includes(']:')) stop();
  return element(tag, readInline(words, reader.gfm));
}

function listItem(item: Block, loose: boolean, reader: Reader) {
  const [first] = item.children;
  const task =
    reader.gfm &&
    first?.tag === 'p' &&
    first.start === item.start &&
    /^ *\[([ xX])\](?:$| +[^ ]| *$)/.exec(first.lines[0]);
  const checked =
    task && (first.lines.length > 1 || /\] +[^ ]/.test(first.lines[0]))
      ? task[1] !== ' '
      : undefined;
  if (checked !== undefined) {
    const rest = first.lines[0].replace(/^ *\[.\] ?/, '');
    if (rest[0] === ' ') stop();
    first.lines.splice(0, 1, ...(rest ? [rest] : []));
  }
  const blocks = item.children.map((child) => build(child, reader));
  if (checked !== undefined)
    blocks[0].children.unshift(
      element('input', [], { type: 'checkbox', checked, disabled: true }),
      text(' '),
    );
  const nodes = blocks.flatMap((node, index): ElementContent[] => {
    const words = node.tagName === 'p';
    return [
      ...(loose || index || !words ? [text('\n')] : []),
      ...(words && !loose ? node.children : [node]),
    ];
  });
  if (blocks.length && (loose || blocks.at(-1)!.tagName !== 'p')) nodes.push(text('\n'));
  return element('li', nodes, checked === undefined ? {} : { className: ['task-list-item'] });
}

export function readMarkdown(source: string, gfm = true): Root | undefined {
  try {
    if (/[\0\r\ufeff]/.test(source)) stop();
    const reader = { gfm, last: source.split('\n').length - 1 };
    const blocks = readBlocks(source, gfm);
    return {
      type: 'root',
      children: wrap(
        blocks.children
          .filter(({ tag, lines }) => tag !== 'p' || lines.length)
          .map((child) => build(child, reader)),
        false,
      ),
    };
  } catch (cause) {
    if (cause !== beyond && !(cause instanceof RangeError)) throw cause;
    return undefined;
  }
}
