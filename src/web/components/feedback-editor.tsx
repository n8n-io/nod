import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Editor, Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { feedbackLimits } from '../../shared/feedback';
import { createComposerExtensions } from './composer/rich-editor';
import { composerMarkdown, parseComposerMarkdown } from './composer/markdown';
import { EditorFormatting } from './formatting';
import './message/markdown.css';
import './composer/editor.css';

export interface FeedbackEditorHandle {
  focus(options?: FocusOptions): void;
}

interface FeedbackEditorProps {
  value: string;
  onChange(value: string): void;
  placeholder: string;
  disabled: boolean;
  onSubmit(): void;
  onUpload(files: File[]): void;
}

export const FeedbackEditor = forwardRef<FeedbackEditorHandle, FeedbackEditorProps>(
  function FeedbackEditor({ value, onChange, placeholder, disabled, onSubmit, onUpload }, ref) {
    const [limitReached, setLimitReached] = useState(false);
    const lastValue = useRef(value);
    const actions = useRef({ onChange, onSubmit, onUpload, placeholder, disabled });
    actions.current = { onChange, onSubmit, onUpload, placeholder, disabled };
    const host = useRef<HTMLDivElement>(null);
    const [editor, setEditor] = useState<Editor | null>(null);
    useEffect(() => {
      const instance = new Editor({
        element: host.current,
        extensions: [
          ...createComposerExtensions({
            mode: 'feedback',
            placeholder: () => actions.current.placeholder,
            submit: () => {
              if (!actions.current.disabled) actions.current.onSubmit();
            },
            upload: (files) => {
              if (!actions.current.disabled) actions.current.onUpload(files);
            },
          }),
          Extension.create({
            name: 'feedbackLength',
            addProseMirrorPlugins() {
              const editor = this.editor;
              return [
                new Plugin({
                  filterTransaction(transaction) {
                    if (!transaction.docChanged || transaction.getMeta('preventUpdate'))
                      return true;
                    const length = composerMarkdown(transaction.doc).length;
                    const tooLong = length > feedbackLimits.text;
                    setLimitReached(tooLong);
                    return !tooLong || length < composerMarkdown(editor.state.doc).length;
                  },
                }),
              ];
            },
          }),
        ],
        content: parseComposerMarkdown(value),
        editable: !disabled,
        editorProps: {
          attributes: {
            role: 'textbox',
            'aria-label': 'Your feedback',
            'aria-multiline': 'true',
            'aria-required': 'true',
            class: 'composer-editor feedback-editor message-text',
          },
          handleDOMEvents: {
            drop(_view, event) {
              if (!event.dataTransfer?.types.includes('Files')) return false;
              event.preventDefault();
              return true;
            },
          },
        },
        onUpdate: ({ editor: current }) => {
          const text = current.isEmpty ? '' : composerMarkdown(current.state.doc);
          lastValue.current = text;
          actions.current.onChange(text);
        },
      });
      setEditor(instance);
      return () => instance.destroy();
    }, []);
    useImperativeHandle(
      ref,
      () => ({
        focus(options) {
          if (editor && !editor.isDestroyed)
            editor.view.dom.focus(options ?? { preventScroll: true });
        },
      }),
      [editor],
    );
    useEffect(() => {
      if (!editor) return;
      if (value !== lastValue.current) {
        lastValue.current = value;
        editor.commands.setContent(parseComposerMarkdown(value), { emitUpdate: false });
      }
      if (editor.isEmpty && value) {
        lastValue.current = '';
        actions.current.onChange('');
      }
      setLimitReached(composerMarkdown(editor.state.doc).length > feedbackLimits.text);
    }, [editor, value]);
    useEffect(() => {
      if (!editor) return;
      editor.setEditable(!disabled, false);
      editor.view.dom.setAttribute('aria-disabled', String(disabled));
      editor.view.dispatch(editor.state.tr);
    }, [editor, disabled, placeholder]);
    return (
      <>
        <div ref={host} />
        <EditorFormatting editor={editor} active={!disabled} />
        {limitReached && (
          <p className="feedback-length-error" role="alert">
            Feedback can contain up to 12,000 characters, including formatting. Shorten it before
            adding more.
          </p>
        )}
      </>
    );
  },
);
