import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { errorMessage } from '../lib/api';
import { Popover } from '@base-ui/react/popover';
import { Notice } from '../ui/notice';
import { formattingKey, type FormattingControls } from './composer/input';
import { EditorLink } from './editor-link';

export function EditorFormatting({
  editor,
  active = true,
  underlineShortcut = true,
  controls: heldControls,
}: {
  editor: Editor | null;
  active?: boolean;
  underlineShortcut?: boolean;
  controls?: FormattingControls;
}) {
  const controls = useRef<FormattingControls>(heldControls ?? { dismissed: false }).current;
  const [Menu, setMenu] = useState<typeof import('./editor-formatting').FormattingMenu>();
  const [failure, setFailure] = useState('');
  const [link, setLink] = useState(controls.link);
  useEffect(() => {
    controls.link = undefined;
  }, [controls]);
  useEffect(() => {
    if (!editor || !active || editor.isDestroyed) return;
    let mounted = true;
    let loading = false;
    const cancel = () => {
      controls.focusPending = false;
    };
    const selected = () => {
      const { doc, selection } = editor.state;
      return !selection.empty && Boolean(doc.textBetween(selection.from, selection.to).trim());
    };
    const load = () => {
      if (controls.open || loading || controls.failed || !selected()) return;
      loading = true;
      void import('./editor-formatting').then(
        (module) => {
          if (mounted) setMenu(() => module.FormattingMenu);
        },
        (cause) => {
          if (!mounted) return;
          cancel();
          controls.failed = true;
          setFailure(errorMessage(cause));
        },
      );
    };
    const select = () => {
      cancel();
      controls.dismissed = false;
      load();
    };
    const key = new PluginKey('formatting-keys');
    editor.registerPlugin(
      new Plugin({
        key,
        props: {
          handleKeyDown(view, event) {
            if (
              !editor.isEditable ||
              event.defaultPrevented ||
              event.isComposing ||
              view.composing ||
              event.keyCode === 229
            )
              return false;
            return formattingKey(event, controls, selected, () => setLink({ url: '' }));
          },
        },
      }),
      (plugin, plugins) => [plugin, ...plugins],
    );
    editor.on('selectionUpdate', select);
    editor.on('blur', cancel);
    load();
    return () => {
      mounted = false;
      cancel();
      editor.off('selectionUpdate', select);
      editor.off('blur', cancel);
      if (!editor.isDestroyed) editor.unregisterPlugin(key);
    };
  }, [active, controls, editor]);
  if (link && editor && active)
    return (
      <Popover.Root
        open
        onOpenChange={(open, details) => {
          if (open) return;
          setLink(undefined);
          if (details.reason === 'escape-key') {
            controls.dismissed = true;
            editor.view.focus();
          }
        }}
      >
        <Popover.Portal>
          <Popover.Positioner
            anchor={editor.view.dom}
            side="top"
            sideOffset={9}
            collisionPadding={12}
          >
            <Popover.Popup
              className="editor-formatting"
              initialFocus={false}
              finalFocus={false}
              aria-label="Link"
            >
              <EditorLink
                editor={editor}
                held={link}
                closePanel={() => {
                  setLink(undefined);
                  editor.view.focus();
                }}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    );
  if (failure)
    return (
      <Notice onDismiss={() => setFailure('')}>
        Could not load the formatting controls. {failure}
      </Notice>
    );
  return Menu && editor ? (
    <Menu
      editor={editor}
      active={active}
      controls={controls}
      underlineShortcut={underlineShortcut}
    />
  ) : null;
}
