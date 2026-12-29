import type { Editor, JSONContent } from '@tiptap/core';
import type { Message } from '../../../shared/contracts';
import { plainContent, plainDisplay, plainNodes, plainText } from '../../lib/plain-draft';
import { touchKeyboard } from '../../lib/touch-keyboard';
import { clipboardFiles, editingShortcut, formattingKey, type FormattingControls } from './input';

export { clipboardFiles };

export type ComposerActions = {
  submit(): void;
  upload(files: File[]): void;
  placeholder(): string;
};

export interface Change {
  at: number;
  before: [number, number];
  from: number;
  to: number;
  text: string;
  composition?: number;
  key?: KeyboardEvent;
  run?(editor: Editor): void;
}

type Signal = 'update' | 'selection' | 'blur' | 'rich' | 'error';

const nativeCommands: Record<
  string,
  'toggleBold' | 'toggleItalic' | 'toggleUnderline' | 'toggleStrike' | 'undo' | 'redo'
> = {
  formatBold: 'toggleBold',
  formatItalic: 'toggleItalic',
  formatUnderline: 'toggleUnderline',
  formatStrikeThrough: 'toggleStrike',
  historyUndo: 'undo',
  historyRedo: 'redo',
};

const jsonText = (content: JSONContent | string): string =>
  typeof content === 'string'
    ? content
    : (content.text ??
      content.content
        ?.map(jsonText)
        .join(content.type === 'paragraph' || content.type === 'heading' ? '' : '\n') ??
      '');

export class ChatEditor {
  readonly dom = document.createElement('div');
  readonly controls: FormattingControls = { dismissed: false };
  start: string;
  plain: boolean;
  changes: Change[] = [];
  rest = Infinity;
  selection: [number, number] = [0, 0];
  rich?: Editor;
  module?: typeof import('./rich');
  tools?: typeof import('../formatting');
  failure?: unknown;
  click?: { time: number; x: number; y: number; type: string; button: number };
  composing = false;
  destroyed = false;
  formatting = false;
  private text = '';
  private composition = 0;
  private breaks = new WeakSet<Node>();
  private held = false;
  private serialized?: { doc: unknown; markdown: string };
  private loading?: Promise<void>;
  private listeners = new Set<{ signal: Signal; listener: () => void }>();
  private released: (() => void)[] = [];

  constructor(
    name: string,
    text: string,
    readonly actions: ComposerActions,
  ) {
    const { dom } = this;
    for (const [attribute, value] of Object.entries({
      class: 'tiptap ProseMirror composer-editor message-text',
      contenteditable: 'true',
      role: 'textbox',
      'aria-label': `Message ${name}`,
      'aria-multiline': 'true',
      'aria-describedby': 'composer-keyboard-hint',
      translate: 'no',
      dir: 'auto',
      tabindex: '0',
    }))
      dom.setAttribute(attribute, value);
    this.start = this.text = text;
    this.plain = Boolean(plainContent(text));
    this.draw();
    for (const type of ['keydown', 'beforeinput', 'paste'])
      this.listen(dom, type, () => {
        this.held = false;
      });
    this.listen(dom, 'keydown', (event) => this.keydown(event as KeyboardEvent));
    this.listen(dom, 'beforeinput', (event) => this.beforeInput(event as InputEvent));
    this.listen(dom, 'input', () => this.read());
    this.listen(dom, 'compositionstart', () => {
      this.composing = true;
      this.composition++;
    });
    this.listen(dom, 'compositionend', () => this.composed());
    this.listen(dom, 'paste', (event) => this.paste(event as ClipboardEvent));
    this.listen(dom, 'copy', (event) => this.copy(event as ClipboardEvent));
    this.listen(dom, 'cut', (event) => this.copy(event as ClipboardEvent));
    this.listen(dom, 'dragenter', () => void this.load());
    this.listen(dom, 'drop', (event) => this.drop(event as DragEvent));
    this.listen(dom, 'focus', () => {
      dom.classList.add('ProseMirror-focused');
      this.place();
    });
    this.listen(dom, 'blur', () => {
      dom.classList.remove('ProseMirror-focused');
      this.controls.focusPending = false;
      this.emit('blur');
    });
    this.listen(dom, 'pointerdown', () => {
      this.held = true;
    });
    this.listen(dom, 'mousedown', (event) => this.pressed(event as MouseEvent));
    for (const type of ['pointermove', 'pointerup', 'pointercancel'])
      this.listen(document, type, (event) => {
        this.held &&= Boolean((event as PointerEvent).buttons & 1);
      });
    this.listen(document, 'selectionchange', () => this.look());
    if (!this.plain) {
      this.rest = 0;
      void this.load();
    }
  }

  get isEmpty() {
    return this.rich ? this.rich.isEmpty : !this.text;
  }

  get isFocused() {
    return document.activeElement === this.dom;
  }

  get isEditable() {
    return this.dom.getAttribute('contenteditable') === 'true';
  }

  get isComposing() {
    return this.rich ? this.rich.view.composing : this.composing;
  }

  get ready() {
    return Boolean(this.rich) || (this.rest === Infinity && plainDisplay(this.text) !== undefined);
  }

  on(signal: Signal, listener: () => void) {
    const entry = { signal, listener };
    this.listeners.add(entry);
    return () => void this.listeners.delete(entry);
  }

  markdown(mentions?: Message['mentions']) {
    if (!this.rich) return this.text;
    const { doc } = this.rich.state;
    if (mentions) return this.module!.composerMarkdown(doc, mentions);
    if (this.serialized?.doc !== doc)
      this.serialized = { doc, markdown: this.module!.composerMarkdown(doc) };
    return this.serialized.markdown;
  }

  display(mentions?: Message['mentions']) {
    if (!this.rich) return plainDisplay(this.text);
    return this.module!.composerDisplayMarkdown(this.rich.state.doc, mentions ?? undefined);
  }

  content(): JSONContent {
    if (this.rich) return this.rich.getJSON();
    return { type: 'doc', content: [{ type: 'paragraph', content: plainNodes(this.text) }] };
  }

  setContent(content: JSONContent | string, emitUpdate = true, text?: string) {
    this.fill([content], { emitUpdate, text });
  }

  prepend(items: (JSONContent | string)[], emitUpdate = true) {
    this.fill(items, { emitUpdate, keep: true });
  }

  mention(length: number, bot: { id: string; name: string }) {
    if (this.rich) return this.module!.insertMention(this.rich, length, bot);
    const [, head] = this.selection;
    this.write(head - length, head, `@${bot.name} `, {
      run: (editor) => this.module!.insertMention(editor, length, bot),
    });
  }

  before() {
    if (this.rich) return this.module!.textBefore(this.rich);
    const [anchor, head] = this.selection;
    return anchor === head ? this.text.slice(Math.max(0, head - 64), head) : undefined;
  }

  caret() {
    if (this.rich) return this.rich.view.coordsAtPos(this.rich.state.selection.from);
    const [node, offset] = this.point(this.selection[1]);
    const range = document.createRange();
    range.setStart(node, Math.max(0, offset - 1));
    range.setEnd(node, offset);
    const { right: left, top } = range.getBoundingClientRect();
    return { left, top };
  }

  focus(end = false) {
    if (this.rich)
      this.rich.commands.focus(end || this.rich.isEmpty ? 'end' : undefined, {
        scrollIntoView: false,
      });
    else {
      if (end) this.selection = [this.text.length, this.text.length];
      if (touchKeyboard()) this.focusNow();
      requestAnimationFrame(() => {
        if (!this.destroyed) this.focusNow();
      });
    }
  }

  focusNow() {
    if (this.rich) this.rich.view.focus();
    else {
      this.dom.focus({ preventScroll: true });
      this.place();
    }
  }

  setEditable(editable: boolean) {
    if (this.rich) this.rich.setEditable(editable, false);
    else this.dom.setAttribute('contenteditable', String(editable));
  }

  refresh() {
    if (this.rich) this.rich.view.dispatch(this.rich.state.tr);
    else this.draw();
  }

  send() {
    this.defer({ run: () => this.actions.submit() });
  }

  async prepare() {
    this.tools = await import('../formatting');
  }

  load() {
    return (this.loading ??= this.open().finally(() => {
      this.loading = undefined;
    }));
  }

  destroy() {
    this.destroyed = true;
    for (const release of this.released) release();
    this.listeners.clear();
    this.rich?.destroy();
    this.dom.remove();
  }

  private async open() {
    if (this.rich) return;
    try {
      const prepared = this.formatting && this.prepare();
      const [module] = await Promise.all([import('./rich'), prepared]);
      if (this.formatting && !this.tools) await this.prepare();
      while (this.composing || this.held) await new Promise((done) => setTimeout(done, 20));
      if (this.destroyed) return;
      this.read();
      this.module = module;
      module.openRichEditor(this, (editor) => {
        this.rich = editor;
        editor.on('update', () => this.emit('update'));
        editor.on('selectionUpdate', () => this.emit('selection'));
        editor.on('blur', () => this.emit('blur'));
      });
      this.failure = undefined;
      this.controls.failed = false;
      this.changes = [];
      this.emit('rich');
    } catch (cause) {
      if (this.destroyed) return;
      this.rich = undefined;
      this.failure = cause;
      this.controls.failed = true;
      this.controls.focusPending = false;
      this.controls.link = undefined;
      this.changes = this.changes.filter(({ from, to, text }) => text || from < to);
      if (this.module) {
        this.start = this.text;
        this.plain = false;
        this.changes = [];
      }
      this.settle();
      this.draw();
      this.emit('error');
    }
  }

  private fill(
    items: (JSONContent | string)[],
    options: { emitUpdate: boolean; keep?: boolean; text?: string },
  ) {
    const run = (editor: Editor) => this.module!.fillEditor(editor, items, options);
    if (this.rich) return run(this.rich);
    const { emitUpdate, keep, text } = options;
    const parts = keep && this.text ? [...items, this.text] : items;
    const [first] = parts;
    const plain =
      parts.length === 1
        ? plainText(typeof first === 'string' ? plainContent(first) : first)
        : undefined;
    const literal =
      plain !== undefined &&
      plainDisplay(plain) !== undefined &&
      (text === undefined || plain === text);
    if (literal && plain === this.text) return;
    const value = text ?? plain ?? parts.map(jsonText).join('\n\n');
    this.write(0, this.text.length, value, literal ? {} : { run }, emitUpdate);
  }

  private listen(target: EventTarget, type: string, handle: (event: Event) => void) {
    const listener = (event: Event) => {
      if (!this.rich && (this.isEditable || /^(blur|pointer)/.test(type))) handle(event);
    };
    target.addEventListener(type, listener);
    this.released.push(() => target.removeEventListener(type, listener));
  }

  private emit(signal: Signal) {
    for (const entry of [...this.listeners]) if (entry.signal === signal) entry.listener();
  }

  private selected() {
    return /\S/.test(this.text.slice(Math.min(...this.selection), Math.max(...this.selection)));
  }

  private settle() {
    if (plainDisplay(this.text) === undefined) return;
    this.start = this.text;
    this.plain = true;
    this.changes = [];
    this.rest = Infinity;
  }

  private change(from: number, to: number, text: string, more: Partial<Change> = {}) {
    this.changes.push({ at: Date.now(), before: this.selection, from, to, text, ...more });
    this.text = this.text.slice(0, from) + text + this.text.slice(to);
    this.selection = [from + text.length, from + text.length];
    if (this.failure) this.settle();
    if (this.rest !== Infinity) return;
    if (more.run || plainDisplay(this.text) === undefined) {
      this.rest = this.changes.length - 1;
      if (more.run || !this.failure) void this.load();
    } else if (this.changes.length > 5000) {
      const [first] = this.changes.splice(0, 1);
      this.start = this.start.slice(0, first.from) + first.text + this.start.slice(first.to);
    }
  }

  private defer(more: Partial<Change>) {
    const at = Math.min(...this.selection);
    this.rest = Math.min(this.rest, this.changes.length);
    this.changes.push({
      at: Date.now(),
      before: this.selection,
      from: at,
      to: at,
      text: '',
      ...more,
    });
    void this.load();
  }

  private type(text: string, more?: Partial<Change>) {
    this.write(Math.min(...this.selection), Math.max(...this.selection), text, more);
    if (!this.isFocused) this.focusNow();
    this.reveal();
  }

  private write(from: number, to: number, text: string, more?: Partial<Change>, update = true) {
    this.composing = false;
    this.change(from, to, text, more);
    this.draw();
    if (update) this.emit('update');
  }

  private reveal() {
    const [node, offset] = this.point(this.selection[1]);
    const range = document.createRange();
    if (node.nodeType === 3) {
      range.setStart(node, Math.max(0, offset - 1));
      range.setEnd(node, Math.max(1, offset));
    }
    const line = (node.childNodes[offset] as Element | undefined) ?? range;
    const { top, bottom } = line.getBoundingClientRect();
    const box = this.dom.getBoundingClientRect();
    if (bottom > box.bottom) this.dom.scrollTop += bottom - box.bottom + 5;
    else if (top < box.top) this.dom.scrollTop -= box.top - top + 5;
  }

  private scan() {
    const selection = document.getSelection();
    const places: [number, number] = [-1, -1];
    let text = '';
    let foreign = false;
    const visit = (node: Node) => {
      const mark = (offset: number, length = 0) => {
        if (selection?.anchorNode === node && selection.anchorOffset === offset)
          places[0] = text.length + length;
        if (selection?.focusNode === node && selection.focusOffset === offset)
          places[1] = text.length + length;
      };
      if (node.nodeType === 3) {
        for (const offset of [selection?.anchorOffset ?? 0, selection?.focusOffset ?? 0])
          mark(offset, offset);
        text += (node as Text).data.replace(/\r/g, '\n');
      } else if (node.nodeName === 'BR') {
        if (this.breaks.has(node) || node.nextSibling) text += '\n';
      } else {
        foreign ||= !/^(P|DIV)$/.test(node.nodeName);
        if (text && (node.parentNode === this.dom || node.nodeName === 'LI')) text += '\n';
        node.childNodes.forEach((child, index) => {
          mark(index);
          visit(child);
        });
        mark(node.childNodes.length);
      }
    };
    visit(this.dom);
    if (this.dom.lastChild?.lastChild?.nodeValue?.endsWith('\n')) text = text.slice(0, -1);
    return { text, foreign, selection: places.includes(-1) ? undefined : places };
  }

  private look() {
    const { selection } = this.scan();
    if (!selection || selection.every((place, index) => place === this.selection[index])) return;
    this.selection = selection;
    this.controls.dismissed = false;
    if (this.selected() && !this.failure) {
      if (this.formatting) void import('../editor-formatting').catch(() => {});
      void this.load();
    }
    this.emit('selection');
  }

  private read() {
    const { text, foreign, selection } = this.scan();
    const before = this.text;
    if (foreign && !this.composing) {
      const html = this.dom.innerHTML;
      this.write(0, before.length, text, {
        run: (editor) => this.module!.readHtml(editor, html),
      });
      if (selection) this.selection = selection;
      return this.place();
    }
    if (text !== before) {
      let from = Math.min(...this.selection);
      let to = Math.max(...this.selection);
      if (
        text.length < before.length - to + from ||
        !text.startsWith(before.slice(0, from)) ||
        !text.endsWith(before.slice(to))
      ) {
        const end = Math.min(text.length, before.length);
        const limit = Math.min(end, selection?.[1] ?? end);
        for (from = 0; from < limit && text[from] === before[from];) from++;
        if (/[\ud800-\udbff]/.test(before[from - 1] ?? '')) from--;
        let same = 0;
        while (same < end - from && text.at(-1 - same) === before.at(-1 - same)) same++;
        if (/[\udc00-\udfff]/.test(before.at(-same) ?? '') && same) same--;
        to = before.length - same;
      }
      this.change(from, to, text.slice(from, text.length - before.length + to), {
        composition: this.composing ? -1 - this.composition : undefined,
      });
    }
    if (selection) this.selection = selection;
    this.draw();
    if (text === before) return;
    if (!this.composing) this.reveal();
    this.emit('update');
  }

  private draw() {
    const { dom, text, breaks } = this;
    const parts = plainNodes(text).map((node) => node.text ?? '\n');
    if (!text || text.endsWith('\n')) parts.push('');
    let paragraph = dom.firstChild as HTMLElement | null;
    const nodes = paragraph?.childNodes;
    if (
      !this.composing &&
      (dom.childNodes.length !== 1 ||
        paragraph?.nodeName !== 'P' ||
        nodes?.length !== parts.length ||
        parts.some((part, index) =>
          part === '\n'
            ? !breaks.has(nodes[index])
            : part
              ? nodes[index].nodeValue !== part
              : (nodes[index] as Element).className !== 'ProseMirror-trailingBreak',
        ))
    ) {
      if (dom.childNodes.length !== 1 || paragraph?.nodeName !== 'P') {
        paragraph = document.createElement('p');
        paragraph.dir = 'auto';
        dom.replaceChildren(paragraph);
      }
      const lines = parts.map((part) => {
        if (part && part !== '\n') return part;
        const line = document.createElement('br');
        if (part) breaks.add(line);
        else line.className = 'ProseMirror-trailingBreak';
        return line;
      });
      paragraph!.replaceChildren(...lines);
    }
    if (paragraph?.nodeName === 'P') {
      if (text) {
        paragraph.removeAttribute('class');
        paragraph.removeAttribute('data-placeholder');
      } else {
        paragraph.className = 'is-empty is-editor-empty';
        paragraph.dataset.placeholder = this.actions.placeholder();
      }
    }
    if (!this.composing) this.place();
  }

  private point(index: number): [Node, number] {
    const paragraph = this.dom.firstChild!;
    let left = index;
    for (const [at, node] of [...paragraph.childNodes].entries()) {
      if (node.nodeType === 3) {
        const { length } = node as Text;
        if (left <= length) return [node, left];
        left -= length;
      } else {
        if (!left) return [paragraph, at];
        left--;
      }
    }
    return [paragraph, paragraph.childNodes.length];
  }

  private place() {
    const { text, selection } = this.scan();
    if (!this.isFocused || text !== this.text.replace(/\r/g, '\n')) return;
    const current = document.getSelection()!;
    const inside = [current.anchorNode, current.focusNode].every((node) => node !== this.dom);
    if (inside && selection?.every((place, index) => place === this.selection[index])) return;
    const [anchor, head] = this.selection;
    current.setBaseAndExtent(...this.point(anchor), ...this.point(head));
  }

  private pressed(event: MouseEvent) {
    const { button, clientX: x, clientY: y, detail } = event;
    const type = ['', 'singleClick', 'doubleClick', 'tripleClick'][detail] ?? '';
    this.click = { time: Date.now(), x, y, type, button };
    if (button || detail !== 3) return;
    event.preventDefault();
    document.getSelection()?.setBaseAndExtent(...this.point(0), ...this.point(this.text.length));
  }

  private keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || this.composing || event.keyCode === 229)
      return;
    this.look();
    const { controls } = this;
    if (controls.link) {
      if (event.key === 'Enter') controls.link.apply = true;
      else if (event.key === 'Backspace') controls.link.url = controls.link.url.slice(0, -1);
      else if (event.key === 'Escape') {
        controls.link = undefined;
        controls.dismissed = true;
      } else return;
      return event.preventDefault();
    }
    const openLink = () => {
      controls.link = { url: '' };
    };
    if (this.formatting && formattingKey(event, controls, () => this.selected(), openLink))
      return void this.load();
    const primary = event.metaKey || event.ctrlKey;
    if (event.key === 'Escape') event.preventDefault();
    else if (event.key === 'Enter') {
      if (!primary && !event.shiftKey && !event.altKey && touchKeyboard()) return;
      event.preventDefault();
      if (!event.shiftKey && !event.altKey) this.actions.submit();
      else if (!primary) this.type('\n', { key: event });
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      const [anchor, head] = this.selection;
      const at = event.key === 'Delete' ? head : head - 1;
      if (anchor !== head || this.text[at] !== '\n') return;
      event.preventDefault();
      this.write(at, at + 1, '');
      this.reveal();
    } else if (editingShortcut(event)) {
      if (event.key.toLowerCase() === 'a') {
        if (!/\S/.test(this.text)) return;
        this.selection = [0, this.text.length];
        this.place();
      }
      event.preventDefault();
      this.defer({ key: event });
    }
  }

  private beforeInput(event: InputEvent) {
    this.look();
    const { link } = this.controls;
    if (link) {
      link.url += event.data ?? '';
      event.preventDefault();
    } else if (/^insert(Paragraph|LineBreak)$/.test(event.inputType)) {
      event.preventDefault();
      this.type('\n', {
        key: new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, shiftKey: true }),
      });
    } else if (/^(format|history)/.test(event.inputType)) {
      event.preventDefault();
      const command = nativeCommands[event.inputType];
      if (command) this.defer({ run: (editor) => editor.commands[command]() });
    }
  }

  private composed() {
    this.composing = false;
    this.read();
    if (this.rest === Infinity) return;
    const [, head] = this.selection;
    this.changes.push({ at: Date.now(), before: this.selection, from: head, to: head, text: '' });
  }

  private paste(event: ClipboardEvent) {
    const { clipboardData } = event;
    if (!clipboardData || this.composing) return;
    const files = clipboardFiles(clipboardData);
    const text = clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const html = clipboardData.getData('text/html');
    if (!files.length && !text && !html) return;
    event.preventDefault();
    if (this.controls.link) {
      this.controls.link.url += text.trim();
      return;
    }
    this.look();
    if (files.length) this.actions.upload(files);
    if (text)
      this.type(text, {
        run: (editor) => this.module!.pasteText(editor, text, !files.length),
      });
    else if (!files.length) this.defer({ run: (editor) => editor.view.pasteHTML(html) });
  }

  private copy(event: ClipboardEvent) {
    this.look();
    const text = this.text.slice(Math.min(...this.selection), Math.max(...this.selection));
    if (!text || !event.clipboardData) return;
    event.preventDefault();
    const paragraph = document.createElement('p');
    paragraph.dir = 'auto';
    paragraph.dataset.pmSlice = '1 1 []';
    for (const node of plainNodes(text))
      paragraph.append(node.text ?? document.createElement('br'));
    event.clipboardData.clearData();
    event.clipboardData.setData('text/html', paragraph.outerHTML);
    event.clipboardData.setData('text/plain', text);
    if (event.type === 'cut') this.type('');
  }

  private drop(event: DragEvent) {
    const { dataTransfer, clientX, clientY } = event;
    if (!dataTransfer || dataTransfer.files.length) return;
    event.preventDefault();
    const copy = new DataTransfer();
    for (const type of dataTransfer.types) copy.setData(type, dataTransfer.getData(type));
    const options = { dataTransfer: copy, clientX, clientY, cancelable: true };
    this.defer({ run: () => this.dom.dispatchEvent(new DragEvent('drop', options)) });
  }
}
