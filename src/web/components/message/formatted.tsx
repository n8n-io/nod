import { Suspense, use, useDeferredValue, useMemo, useReducer, type ReactNode } from 'react';
import { errorMessage } from '../../lib/api';
import { rehypeLocalLinks, rehypeMessageBreaks, rehypeTextDirection } from '../../lib/markdown';
import { markdownElements, type MarkdownElements } from '../../lib/markdown-elements';
import { messageSetupLinks } from '../../lib/message-links';
import { readMarkdown } from '../../lib/message-markdown';
import { Notice } from '../../ui/notice';

export interface Reading {
  links(origin: string): ReturnType<typeof messageSetupLinks>;
  elements(options: MarkdownElements): ReactNode;
}

type Parser = typeof import('../../lib/markdown-parser');
let parser: Parser | undefined;
let loading: Promise<Parser | { failure: unknown }> | undefined;

function loadParser() {
  return (loading ??= import('../../lib/markdown-parser')
    .then((loaded) => (parser = loaded))
    .catch((failure: unknown) => ({ failure })));
}

function readQuickly(text: string): Reading | undefined {
  const tree = readMarkdown(text);
  if (!tree) return;
  rehypeMessageBreaks()(tree);
  rehypeLocalLinks()(tree);
  rehypeTextDirection()(tree);
  return {
    links: (origin) => messageSetupLinks(text, origin, () => readMarkdown(text)!),
    elements: (options) => markdownElements(tree, options),
  };
}

function readFully(text: string, read: Awaited<typeof loading>, retry: () => void): Reading {
  return 'failure' in read!
    ? {
        links: () => [],
        elements: ({ allowedElements }) =>
          allowedElements ? (
            text
          ) : (
            <>
              <p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>
              <Notice>
                Nod could not format this message. {errorMessage(read.failure)}{' '}
                <button type="button" className="text-link" onClick={retry}>
                  Try again
                </button>
              </Notice>
            </>
          ),
      }
    : {
        links: (origin) => messageSetupLinks(text, origin, read!.parseMarkdown),
        elements: (options) => read!.formatMarkdown(text, options),
      };
}

interface Props {
  text: string;
  children(reading: Reading): ReactNode;
}

function Read({ text, quick, children }: Props & { quick?: Reading }) {
  const [, refresh] = useReducer((tries: number) => tries + 1, 0);
  const retry = () => {
    loading = undefined;
    refresh();
  };
  return children(quick ?? readFully(text, parser ?? use(loadParser()), retry));
}

export function Formatted({ text, children }: Props) {
  const quick = useMemo(() => readQuickly(text), [text]);
  const earlier = useDeferredValue(text);
  const shown = quick || parser ? text : earlier;
  const reading = useMemo(
    () => (shown === text ? quick : readQuickly(shown)),
    [shown, shown === text && quick],
  );
  return (
    <Suspense fallback={<span aria-busy="true">…</span>}>
      <Read text={shown} quick={reading}>
        {children}
      </Read>
    </Suspense>
  );
}
