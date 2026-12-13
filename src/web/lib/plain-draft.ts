import type { JSONContent } from '@tiptap/core';

export function isPlainParagraph(text: string) {
  return /^\p{L}[\p{L}\p{M}\p{N} ,.!?;:'"’“”()…—-]*$/u.test(text) && !/www\./i.test(text);
}

export function plainDraft(value: string) {
  return !value.endsWith(' ') && !/[.:]/.test(value) && isPlainParagraph(value);
}

export function plainContent(value: string): JSONContent | undefined {
  if (!value) return { type: 'doc', content: [] };
  if (plainDraft(value))
    return {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
    };
}
