import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Toolbar, ToolbarButton, ToolbarSeparator } from '../ui/toolbar';
import type { Editor } from '@tiptap/core';
import { BubbleMenuPlugin } from '@tiptap/extension-bubble-menu';
import type { FormattingCommand, FormattingControls } from './composer/input';
import {
  TextBIcon,
  CheckIcon,
  CaretDownIcon,
  TextItalicIcon,
  LinkIcon,
  ListBulletsIcon,
  ListNumbersIcon,
  TextUnderlineIcon,
} from '../ui/common-icons';
import { formatSelectedText } from '../lib/editor-formatting';
import { EditorLink } from './editor-link';
import { Tooltip } from '../ui/tooltip';
import { Menu } from '../ui/menu';
import { isPrimaryModifier, shortcutLabel } from '../lib/navigation';
import './editor-formatting.css';

const styles = [
  ['paragraph', 'Text', 'T'],
  ['heading1', 'Heading 1', 'H₁'],
  ['heading2', 'Heading 2', 'H₂'],
  ['heading3', 'Heading 3', 'H₃'],
  ['orderedList', 'Numbered list', ListNumbersIcon],
  ['bulletList', 'Bulleted list', ListBulletsIcon],
] as const;

function activeBlock(editor: Editor) {
  if (editor.isActive('bulletList')) return 'bulletList';
  if (editor.isActive('orderedList')) return 'orderedList';
  for (const level of [1, 2, 3])
    if (editor.isActive('heading', { level })) return `heading${level}`;
  return editor.isActive('paragraph') && !editor.isActive('taskList') ? 'paragraph' : 'other';
}

export function FormattingMenu({
  editor,
  active,
  controls,
  underlineShortcut,
}: {
  editor: Editor;
  active: boolean;
  controls: FormattingControls;
  underlineShortcut: boolean;
}) {
  const id = useId();
  const pluginKey = `formatting-${id}`;
  const [panel, setPanel] = useState<'styles' | 'link' | null>(null);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [toolbar] = useState(() => {
    const element = document.createElement('div');
    element.className = 'editor-formatting';
    return { current: element };
  });
  const bar = useRef<HTMLDivElement>(null);
  const actions = useRef({
    open: (_command: FormattingCommand) => {},
    escape: () => {},
    keydown: (_event: KeyboardEvent) => {},
    shown: (): boolean => false,
  });
  const [block, ...marks] = useSyncExternalStore(
    useCallback(
      (changed) => {
        editor.on('transaction', changed);
        return () => void editor.off('transaction', changed);
      },
      [editor],
    ),
    () =>
      [
        activeBlock(editor),
        ...['bold', 'italic', 'underline', 'link'].filter((mark) => editor.isActive(mark)),
      ].join(),
  ).split(',');
  const appendTo = useCallback(
    () =>
      editor.view.dom.closest<HTMLElement>('[role="dialog"],[role="alertdialog"]') ?? document.body,
    [editor],
  );
  actions.current.shown = () => {
    const { doc, selection } = editor.state;
    return (
      active &&
      editor.isEditable &&
      !controls.dismissed &&
      !selection.empty &&
      !!doc.textBetween(selection.from, selection.to).trim() &&
      (editor.isFocused || toolbar.current.contains(document.activeElement))
    );
  };

  function reveal() {
    editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'show'));
    editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'updatePosition'));
  }
  function menuVisible() {
    return toolbar.current.isConnected && toolbar.current.style.visibility === 'visible';
  }
  function closePanel() {
    setPanel(null);
    editor.view.focus();
  }
  function dismiss() {
    controls.dismissed = true;
    setPanel(null);
    editor.view.focus();
    editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'hide'));
  }
  function openLink() {
    controls.dismissed = false;
    reveal();
    setPanel('link');
  }
  function applyStyle(value: (typeof styles)[number][0]) {
    if (block !== value) {
      let chain = editor.chain().focus();
      if (value === 'bulletList') chain.toggleBulletList().run();
      else if (value === 'orderedList') chain.toggleOrderedList().run();
      else {
        if (editor.isActive('bulletList')) chain = chain.toggleBulletList();
        else if (editor.isActive('orderedList')) chain = chain.toggleOrderedList();
        else if (editor.isActive('taskList')) chain = chain.toggleTaskList();
        chain
          .command(
            value === 'paragraph'
              ? formatSelectedText('paragraph')
              : formatSelectedText('heading', { level: Number(value.at(-1)) }),
          )
          .run();
      }
    }
    closePanel();
  }
  actions.current.open = (command) => {
    if (command === 'link') openLink();
    else {
      reveal();
      toolbar.current.querySelector('button')?.focus();
    }
  };
  actions.current.escape = () => {
    panel ? closePanel() : dismiss();
  };

  useEffect(() => {
    if (editor.isDestroyed) return;
    const { current: element } = toolbar;
    const press = (event: KeyboardEvent) => actions.current.keydown(event);
    element.style.visibility = 'hidden';
    element.style.position = 'absolute';
    element.addEventListener('keydown', press);
    editor.registerPlugin(
      BubbleMenuPlugin({
        editor,
        element,
        pluginKey,
        appendTo,
        shouldShow: () => actions.current.shown(),
        updateDelay: 300,
        options: {
          placement: 'top',
          strategy: 'fixed',
          offset: 9,
          flip: { padding: 12 },
          shift: { padding: 12 },
          scrollTarget: editor.view.dom,
          onHide: () => setPanel(null),
        },
      }),
    );
    return () => {
      element.removeEventListener('keydown', press);
      editor.unregisterPlugin(pluginKey);
      requestAnimationFrame(() => element.remove());
    };
  }, [appendTo, editor, pluginKey, toolbar]);
  useEffect(() => {
    controls.open = (command) => actions.current.open(command);
    if (controls.focusPending && editor.isFocused && !editor.state.selection.empty)
      controls.open('focus');
    controls.focusPending = false;
    const reposition = (event: Event) => {
      if (event.target !== editor.view.dom && menuVisible())
        editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'updatePosition'));
    };
    const outside = (event: Event) => {
      if (
        menuVisible() &&
        event.target instanceof Node &&
        !editor.view.dom.contains(event.target) &&
        !toolbar.current.contains(event.target)
      )
        editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'hide'));
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        menuVisible() &&
        event.target instanceof Node &&
        (editor.view.dom.contains(event.target) || toolbar.current.contains(event.target))
      ) {
        event.preventDefault();
        event.stopPropagation();
        actions.current.escape();
      }
    };
    window.addEventListener('keydown', escape, true);
    document.addEventListener('scroll', reposition, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      controls.open = undefined;
      window.removeEventListener('keydown', escape, true);
      document.removeEventListener('scroll', reposition, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [controls, editor, pluginKey]);
  useEffect(() => {
    if (!active) editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'hide'));
  }, [active, editor, pluginKey]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      const element = toolbar.current;
      if (!element.isConnected && element.style.visibility === 'visible' && actions.current.shown())
        appendTo().appendChild(element);
      editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'updatePosition'));
    });
    return () => cancelAnimationFrame(frame);
  }, [panel, editor, pluginKey, appendTo, toolbar]);

  actions.current.keydown = (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (
      !(event.target instanceof HTMLInputElement) &&
      isPrimaryModifier(event) &&
      !event.altKey &&
      !event.shiftKey
    ) {
      const command = { b: 'toggleBold', i: 'toggleItalic', u: 'toggleUnderline' }[
        event.key.toLowerCase()
      ] as 'toggleBold' | 'toggleItalic' | 'toggleUnderline' | undefined;
      if (command) {
        event.preventDefault();
        event.stopPropagation();
        editor.chain().focus()[command]().run();
        return;
      }
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Tab') {
      const controls = [
        ...toolbar.current.querySelectorAll<HTMLElement>('button:not(:disabled), input'),
      ];
      if (
        panel !== 'link' ||
        document.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))
      ) {
        event.preventDefault();
        closePanel();
      }
    } else if (panel === 'styles' && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key))
      setKeyboardFocus(true);
  };
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  return createPortal(
    panel === 'link' ? (
      <EditorLink editor={editor} closePanel={closePanel} />
    ) : (
      <Toolbar ref={bar} className="editor-format-bar" aria-label="Text formatting">
        <Tooltip content="Link" shortcut={shortcutLabel('k', mac)}>
          <ToolbarButton
            className="editor-format-tool"
            aria-label="Link"
            aria-pressed={marks.includes('link')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={openLink}
          >
            <LinkIcon />
          </ToolbarButton>
        </Tooltip>
        {(
          [
            ['bold', 'Bold', 'B', TextBIcon, 'toggleBold'],
            ['italic', 'Italic', 'I', TextItalicIcon, 'toggleItalic'],
            ['underline', 'Underline', 'U', TextUnderlineIcon, 'toggleUnderline'],
          ] as const
        ).map(([mark, label, key, Icon, command]) => (
          <Tooltip
            key={mark}
            content={label}
            shortcut={
              mark === 'underline' && !underlineShortcut ? undefined : shortcutLabel(key, mac)
            }
          >
            <ToolbarButton
              className="editor-format-tool"
              aria-label={label}
              aria-pressed={marks.includes(mark)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => editor.chain().focus()[command]().run()}
            >
              <Icon />
            </ToolbarButton>
          </Tooltip>
        ))}
        <ToolbarSeparator className="editor-format-separator" />
        <Menu.Root
          open={panel === 'styles'}
          modal={false}
          onOpenChange={(next, details) => {
            if (next) {
              setKeyboardFocus(
                details.event instanceof KeyboardEvent ||
                  (details.event instanceof MouseEvent && details.event.detail === 0),
              );
              setPanel('styles');
            } else if (details.reason === 'outside-press' || details.reason === 'focus-out')
              setPanel(null);
            else closePanel();
          }}
          onOpenChangeComplete={(next) => {
            if (next)
              toolbar.current
                ?.querySelector<HTMLElement>('.editor-style-menu [aria-checked="true"]')
                ?.focus();
          }}
        >
          <ToolbarButton
            render={<Menu.Trigger />}
            className="editor-style-trigger"
            aria-label="Text style"
            onMouseDown={(event) => event.preventDefault()}
          >
            {styles.find(([value]) => value === block)?.[1] ?? 'Text'}
            <CaretDownIcon size="sm" />
          </ToolbarButton>
          <Menu.Portal container={toolbar}>
            <Menu.Positioner anchor={bar} side="top" align="end" sideOffset={6}>
              <Menu.Popup
                aria-label="Text style"
                className="editor-style-menu"
                data-keyboard-focus={keyboardFocus}
                finalFocus={false}
                onPointerMove={() => setKeyboardFocus(false)}
              >
                <Menu.RadioGroup value={block}>
                  {styles.map(([value, label, Icon]) => (
                    <Menu.RadioItem
                      key={value}
                      value={value}
                      nativeButton
                      render={<button type="button" />}
                      onClick={() => applyStyle(value)}
                    >
                      <span className="editor-style-icon">
                        {typeof Icon === 'string' ? Icon : <Icon />}
                      </span>
                      <span>{label}</span>
                      {block === value && <CheckIcon size="sm" />}
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </Toolbar>
    ),
    toolbar.current,
  );
}
