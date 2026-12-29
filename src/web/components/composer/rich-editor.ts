import { Extension, InputRule, Mark, Editor, Node, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Placeholder from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Fragment, Slice } from '@tiptap/pm/model';
import { AllSelection, Plugin, TextSelection, type EditorState } from '@tiptap/pm/state';
import { plainNodes } from '../../lib/plain-draft';
import { safeMessageLink } from '../../lib/safe-link';
import { touchKeyboard } from '../../lib/touch-keyboard';
import type { ChatEditor } from './editor';
import { clipboardFiles } from './input';
import { composerMarkdown, parseComposerMarkdown } from './markdown';

function plainTextPasteSlice(editor: Editor, value: string) {
  const { schema } = editor;
  const raw = schema.marks.rawPaste.create();
  const content = value
    .split('\n')
    .flatMap((line, index) => [
      ...(index ? [schema.nodes.hardBreak.create(null, null, [raw])] : []),
      ...(line ? [schema.text(line, [raw])] : []),
    ]);
  return new Slice(Fragment.from(schema.nodes.paragraph.create(null, content)), 1, 1);
}

function linkPastedUrl(editor: Editor, value: string) {
  const url = value.trim();
  if (!/^https?:\/\//i.test(url) || /\p{White_Space}/u.test(url)) return false;
  const { selection: current, doc, schema } = editor.state;
  const selection =
    current instanceof AllSelection ? TextSelection.between(current.$from, current.$to) : current;
  if (
    !(selection instanceof TextSelection) ||
    selection.empty ||
    !selection.$from.sameParent(selection.$to) ||
    selection.$from.parent.type.spec.code ||
    !doc.textBetween(selection.from, selection.to).trim() ||
    doc.rangeHasMark(selection.from, selection.to, schema.marks.code)
  )
    return false;
  const link = safeMessageLink(url, window.location.origin);
  if (!link) return false;
  const chain = editor.chain();
  if (selection !== current) chain.setTextSelection({ from: selection.from, to: selection.to });
  return chain.unsetMark('rawPaste').setLink({ href: link.href }).run();
}

export function pasteText(editor: Editor, value: string, link: boolean) {
  if (link && linkPastedUrl(editor, value)) return;
  const { view } = editor;
  const { tr, selection } = view.state;
  const code = Boolean(selection.$from.parent.type.spec.code);
  if (code) tr.insertText(value);
  else tr.replaceSelection(plainTextPasteSlice(editor, value));
  tr.scrollIntoView().setMeta('paste', true);
  if (code) tr.setMeta('uiEvent', 'paste');
  view.dispatch(tr);
}

export function readHtml({ view }: Editor, html: string) {
  view.dom.innerHTML = html;
  document.getSelection()?.selectAllChildren(view.dom);
  document.getSelection()?.collapseToEnd();
  (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
}

export function createComposerExtensions(callbacks: {
  submit(): void;
  upload(files: File[]): void;
  mode?: 'chat' | 'feedback';
  placeholder?: string | (() => string);
}) {
  return [
    Node.create({
      name: 'botMention',
      group: 'inline',
      inline: true,
      atom: true,
      selectable: false,
      addAttributes() {
        return { botId: { default: null }, name: { default: '' } };
      },
      renderHTML({ node }) {
        return ['span', { class: 'bot-mention' }, `@${node.attrs.name}`];
      },
      renderText({ node }) {
        return `@${node.attrs.name}`;
      },
    }),
    StarterKit.configure({
      underline: false,
      link: {
        openOnClick: false,
        isAllowedUri: (url) => Boolean(safeMessageLink(url, window.location.origin)),
      },
    }),
    Mark.create({
      name: 'rawPaste',
      inclusive: false,
      excludes: 'link',
      parseHTML() {
        return [{ tag: 'span[data-raw-paste]' }];
      },
      renderHTML() {
        return ['span', { 'data-raw-paste': '' }, 0];
      },
    }),
    Underline,
    TableKit.configure({ table: { resizable: false } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder: callbacks.placeholder ?? 'Message Nod…' }),
    Extension.create({
      name: 'chatInput',
      priority: 1000,
      addInputRules() {
        return [
          new InputRule({
            find: /(?<=\n)[\t ]*(?:[-+*]|(\d+)\.)\s$/,
            handler: ({ state, range, match, chain }) => {
              const $start = state.doc.resolve(range.from);
              if (
                $start.parent.type.name !== 'paragraph' ||
                $start.nodeBefore?.type.name !== 'hardBreak'
              )
                return null;
              const marks = state.storedMarks || state.selection.$from.marks();
              return chain()
                .deleteRange({ from: range.from - 1, to: range.to })
                .setTextSelection(range.from - 1)
                .splitBlock()
                .wrapInList(
                  match[1] ? 'orderedList' : 'bulletList',
                  match[1] ? { start: Number(match[1]) } : undefined,
                )
                .command(({ tr }) => {
                  tr.ensureMarks(marks);
                  return true;
                })
                .run()
                ? undefined
                : null;
            },
          }),
        ];
      },
      addProseMirrorPlugins() {
        const editor = this.editor;
        return [
          new Plugin({
            props: {
              handleKeyDown(view, event) {
                if (
                  event.key !== 'Enter' ||
                  event.isComposing ||
                  view.composing ||
                  event.keyCode === 229
                )
                  return false;
                if (
                  event.shiftKey ||
                  event.altKey ||
                  (callbacks.mode !== 'feedback' &&
                    touchKeyboard() &&
                    !event.metaKey &&
                    !event.ctrlKey)
                ) {
                  if (event.metaKey || event.ctrlKey) return false;
                  const { $from, empty } = view.state.selection;
                  const item = $from.depth > 0 ? $from.node(-1).type.name : undefined;
                  if (item === 'listItem' || item === 'taskItem')
                    return (
                      editor.commands.splitListItem(item) ||
                      (empty &&
                        $from.parent.content.size === 0 &&
                        editor.commands.liftListItem(item))
                    );
                  if ($from.parent.type.name === 'heading')
                    return editor.chain().splitBlock().setParagraph().run();
                  return editor.commands.setHardBreak();
                }
                if (callbacks.mode === 'feedback' && !event.metaKey && !event.ctrlKey) return false;
                event.preventDefault();
                callbacks.submit();
                return true;
              },
              handlePaste(view, event) {
                const clipboard = event.clipboardData;
                if (!clipboard) return false;
                const files = clipboardFiles(clipboard);
                const text = clipboard.getData('text/plain');
                if (!files.length && !text) return false;
                event.preventDefault();
                if (files.length) callbacks.upload(files);
                if (text)
                  pasteText(
                    editor,
                    text.replace(/\r\n?/g, '\n'),
                    callbacks.mode !== 'feedback' && !files.length,
                  );
                return true;
              },
            },
          }),
        ];
      },
    }),
  ];
}

export function fillEditor(
  editor: Editor,
  items: (JSONContent | string)[],
  { emitUpdate, keep, text }: { emitUpdate: boolean; keep?: boolean; text?: string },
) {
  const parse = (item: JSONContent | string) => {
    if (typeof item === 'string') return parseComposerMarkdown(item);
    if (text === undefined) return item;
    try {
      if (composerMarkdown(editor.schema.nodeFromJSON(item)) === text) return item;
    } catch {}
    return parseComposerMarkdown(text);
  };
  const { doc } = editor.state;
  const kept = keep && composerMarkdown(doc) ? (doc.toJSON().content ?? []) : [];
  const content = [...items.flatMap((item) => parse(item).content ?? []), ...kept];
  editor.commands.setContent({ type: 'doc', content }, { emitUpdate });
}

export function textBefore(editor: Editor) {
  const { $from, empty } = editor.state.selection;
  if (!empty || editor.isActive('codeBlock') || editor.isActive('code')) return;
  const { parent, parentOffset } = $from;
  return parent.textBetween(Math.max(0, parentOffset - 64), parentOffset, '\n', '\ufffc');
}

export function insertMention(
  editor: Editor,
  length: number,
  { id, name }: { id: string; name: string },
) {
  const to = editor.state.selection.from;
  editor
    .chain()
    .focus()
    .insertContentAt({ from: to - length, to }, [
      { type: 'botMention', attrs: { name, botId: id } },
      { type: 'text', text: ' ' },
    ])
    .run();
}

const select = ({ doc, tr }: EditorState, anchor: number, head: number) =>
  tr.setSelection(TextSelection.between(doc.resolve(anchor), doc.resolve(head)));

export function openRichEditor(chat: ChatEditor, opened: (editor: Editor) => void) {
  const { dom, actions, changes, start, plain } = chat;
  const typed = plain ? Math.min(chat.rest, changes.length) : 0;
  const focused = chat.isFocused;
  const { scrollTop } = dom;
  let clock: number | undefined;
  dom.className = 'composer-editor message-text';
  const editor = new Editor({
    element: { mount: dom },
    extensions: [
      ...createComposerExtensions({
        submit: () => actions.submit(),
        upload: (files) => actions.upload(files),
        placeholder: () => actions.placeholder(),
      }),
      Extension.create({
        name: 'replay',
        addProseMirrorPlugins: () => [
          new Plugin({
            filterTransaction(tr) {
              if (clock) tr.setTime(clock);
              return true;
            },
          }),
        ],
      }),
    ],
    content: plain
      ? { type: 'doc', content: [{ type: 'paragraph', content: plainNodes(start) }] }
      : parseComposerMarkdown(start),
    textDirection: 'auto',
    editable: chat.isEditable,
  });
  try {
    const { view } = editor;
    const { input } = view as unknown as {
      input: { lastFocus: number; lastClick?: ChatEditor['click'] };
    };
    if (chat.click) input.lastClick = chat.click;
    const nodes = (text: string) => Fragment.fromJSON(editor.schema, plainNodes(text));
    let { state } = view;
    let caret = [0, 0];
    for (const { at, before, composition, from, to, text } of changes.slice(0, typed)) {
      if (String(before) !== String(caret))
        state = state.apply(select(state, before[0] + 1, before[1] + 1).setTime(at));
      const tr = state.tr.replaceWith(from + 1, to + 1, nodes(text)).setTime(at);
      if (composition) tr.setMeta('composition', composition);
      caret = [from + text.length, from + text.length];
      state = state.apply(tr.setSelection(TextSelection.create(tr.doc, caret[0] + 1)));
    }
    view.updateState(state);
    dom.scrollTop = scrollTop;
    let { size } = state.doc.content;
    let places = Array.from({ length: plain ? size - 1 : start.length + 1 }, (_, index) =>
      Math.min(index + 1, size - 1),
    );
    editor.on('transaction', ({ transaction, appendedTransactions }) => {
      for (const { mapping } of [transaction, ...appendedTransactions])
        places = places.map((place) => mapping.map(place));
    });
    const move = (selection: number[]) => {
      if (String(selection) === String(caret)) return;
      caret = selection;
      view.dispatch(select(view.state, places[caret[0]], places[caret[1]]));
    };
    opened(editor);
    if (focused) {
      dom.dispatchEvent(new Event('focus'));
      input.lastFocus = 0;
      view.focus();
    }
    for (const { at, before, composition, from, to, text, key, run } of changes.slice(typed)) {
      clock = at;
      move(before);
      const { selection } = view.state;
      const { $from } = selection;
      const end = to === Math.max(...before) ? selection.to : places[to];
      const start =
        from === Math.min(...before)
          ? selection.from
          : to - from === 1 && to === before[0]
            ? Math.max($from.start(), end - 1)
            : places[from];
      const press = (event: KeyboardEvent) =>
        view.someProp('handleKeyDown', (handle) => handle(view, event));
      const insert = () => {
        const { tr, doc } = view.state;
        if (text.includes('\n')) return tr.replaceWith(start, end, nodes(text));
        if (text) return tr.insertText(text, start, end);
        const marks = doc.resolve(start).marksAcross(doc.resolve(end));
        tr.delete(start, end);
        return marks ? tr.ensureMarks(marks) : tr;
      };
      if (run) run(editor);
      else if (composition) view.dispatch(insert().setMeta('composition', composition));
      else if (
        !(key && press(key)) &&
        !(
          !text &&
          from < to &&
          press(new KeyboardEvent('keydown', { key: 'Backspace', keyCode: 8 }))
        ) &&
        (key || !view.someProp('handleTextInput', (f) => f(view, start, end, text, insert))) &&
        (text || start < end)
      )
        view.dispatch(insert());
      if (!text && from === to) continue;
      const { head } = view.state.selection;
      places.splice(
        from,
        to - from + 1,
        ...Array.from({ length: text.length + 1 }, (_, index) =>
          Math.max(1, head - text.length + index),
        ),
      );
      caret = [from + text.length, from + text.length];
    }
    clock = undefined;
    move(chat.selection);
  } catch (cause) {
    editor.destroy();
    throw cause;
  }
}
