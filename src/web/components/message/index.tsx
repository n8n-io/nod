import {
  lazy,
  memo,
  Suspense,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ChatBot, botIdOf, focusMessage } from '../../lib/bots';
import { ArrowBendUpLeftIcon, CheckIcon, CopyIcon } from '../../ui/common-icons';
import type { Message } from '../../../shared/contracts';
import { messageLinkText, safeMessageLink, setupLink } from '../../lib/message-links';
import { isPlainParagraph, textDirection } from '../../lib/markdown';
import type { AnswerChoicesProps } from '../answer-choices';
import { lazyPart } from '../lazy-part';
import { Formatted, type Reading } from './formatted';
import { MessageExternalLink, MessageLinkCard } from './message-link-tooltip';
import { Tooltip } from '../../ui/tooltip';
import { copyContent } from '../../lib/clipboard';
import './message-layout.css';
import './markdown.css';
import './message-text.css';
import './message-quote.css';

const SetupActions = lazy(() => import('./setup-link').then((m) => ({ default: m.SetupActions })));
const BrowserHandoff = lazy(() =>
  import('./browser-handoff').then((m) => ({ default: m.BrowserHandoff })),
);

export const titled = ({ title }: { title: ReactNode }, failed: boolean) => (
  <div aria-busy={!failed}>{title}</div>
);
export const AnswerChoices = lazyPart<AnswerChoicesProps>(
  'the choices',
  () => import('../answer-choices').then((m) => m.AnswerChoices),
  titled,
);
const ScheduleActions = lazyPart('the schedule button', () =>
  import('./schedule-actions').then((m) => m.ScheduleActions),
);
const TelegramLink = lazy(() =>
  import('../telegram-chat-link')
    .then((m) => ({ default: m.TelegramLink }))
    .catch(() => ({ default: ({ children }: { href: string; children: ReactNode }) => children })),
);

function CopyBlock({ children, table = false }: { children: React.ReactNode; table?: boolean }) {
  const content = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(''), 3000);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <div className="message-copy-block" ref={content}>
      {children}
      <Tooltip content={status === 'Copied' ? 'Copied' : table ? 'Copy table' : 'Copy code'}>
        <button
          type="button"
          className="copy-block"
          onClick={() => {
            const element = content.current?.querySelector<HTMLElement>(table ? 'table' : 'pre');
            void copyContent(element?.textContent ?? '', table ? element : undefined)
              .then(() => setStatus('Copied'))
              .catch(() => setStatus('Could not copy. Select the text and copy it.'));
          }}
          aria-label={status === 'Copied' ? 'Copied' : table ? 'Copy table' : 'Copy code'}
        >
          {status === 'Copied' ? (
            <CheckIcon size="sm" aria-hidden="true" />
          ) : (
            <CopyIcon size="sm" aria-hidden="true" />
          )}
          {status && (
            <span className={status === 'Copied' ? 'sr-only' : undefined} role="status">
              {status}
            </span>
          )}
        </button>
      </Tooltip>
    </div>
  );
}

function QuoteBlock({ children }: { children?: React.ReactNode }) {
  return <span> {children} </span>;
}

const quoteAllowedElements = [
  'p',
  'div',
  'blockquote',
  'pre',
  'li',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  'del',
  'code',
  'u',
  'br',
  'img',
];
const QuoteImage = ({ alt }: { alt?: string }) => <span>{alt || 'Image'}</span>;
const quoteComponents = {
  p: QuoteBlock,
  div: QuoteBlock,
  blockquote: QuoteBlock,
  pre: QuoteBlock,
  li: QuoteBlock,
  td: QuoteBlock,
  th: QuoteBlock,
  h1: QuoteBlock,
  h2: QuoteBlock,
  h3: QuoteBlock,
  h4: QuoteBlock,
  h5: QuoteBlock,
  h6: QuoteBlock,
  img: QuoteImage,
};
const quoteOptions = { allowedElements: quoteAllowedElements, components: quoteComponents };

export const MessageQuote = memo(function MessageQuote({
  message,
  composing = false,
}: {
  message: NonNullable<Message['replyTo']> & { from?: string };
  composing?: boolean;
}) {
  const botId = useContext(ChatBot);
  return (
    <Tooltip content="Go to original message">
      <button
        type="button"
        className="message-reply-quote"
        data-composing={composing || undefined}
        onClick={() => focusMessage(message.id, botId)}
      >
        {!composing && <ArrowBendUpLeftIcon className="message-reply-icon" size="sm" />}
        <strong>
          {composing ? 'Replying to ' : ''}
          {message.role === 'assistant' ? (message.from ?? 'Nod') : composing ? 'yourself' : 'You'}
        </strong>
        <span
          className="message-excerpt"
          style={{ whiteSpace: message.isQuote ? 'pre-wrap' : 'normal' }}
        >
          {message.isQuote ? (
            message.text
          ) : (
            <Formatted text={message.text || 'Attachment'}>
              {(reading) => reading.elements(quoteOptions)}
            </Formatted>
          )}
        </span>
      </button>
    </Tooltip>
  );
});

function mentionsSchedules(text: string, origin: string) {
  return /\]\(\s*\/tasks\s*\)/.test(text) || text.includes(`${origin}/tasks)`);
}

export const MessageText = memo(function MessageText({
  text,
  connectedAppIds,
  handoff,
  handoffPaused,
  handoffTurnId,
  scheduleId,
}: {
  text: string;
  connectedAppIds?: ReadonlySet<string>;
  handoff?: boolean;
  handoffPaused?: boolean;
  handoffTurnId?: string;
  scheduleId?: string;
}) {
  const [kept, setKept] = useState(false);
  const origin = typeof window === 'undefined' ? 'http://localhost:4310' : window.location.origin;
  const controls = (
    <>
      {(scheduleId || mentionsSchedules(text, origin)) && (
        <ScheduleActions scheduleId={scheduleId} />
      )}
      {(handoff || kept) && handoffTurnId && (
        <Suspense fallback={null}>
          <BrowserHandoff
            key={handoffTurnId}
            turnId={handoffTurnId}
            paused={handoffPaused}
            onKeep={setKept}
          />
        </Suspense>
      )}
    </>
  );
  if (isPlainParagraph(text))
    return (
      <div className="message-text">
        <p dir={textDirection(text)}>{text.trimEnd()}</p>
        {controls}
      </div>
    );
  return (
    <FormattedMessage
      text={text}
      connectedAppIds={connectedAppIds}
      origin={origin}
      scheduleId={scheduleId}
    >
      {controls}
    </FormattedMessage>
  );
});

function FormattedMessage({
  text,
  connectedAppIds,
  origin,
  scheduleId,
  children,
}: {
  text: string;
  connectedAppIds?: ReadonlySet<string>;
  origin: string;
  scheduleId?: string;
  children: ReactNode;
}) {
  const preview = useId();
  const format = (reading: Reading) => {
    const actions = reading.links(origin);
    const connected = (href: string) =>
      href.startsWith('/apps?connect=') &&
      Boolean(connectedAppIds?.has(href.slice('/apps?connect='.length)));
    return (
      <MessageLinkCard id={preview}>
        <div className="message-text">
          {reading.elements({
            components: {
              table: ({ node, ...props }) => (
                <CopyBlock table>
                  <table {...props} tabIndex={0} />
                </CopyBlock>
              ),
              pre: ({ node, ...props }) => (
                <CopyBlock>
                  <pre {...props} />
                </CopyBlock>
              ),
              a: ({ href, children, node }) => {
                if (href?.startsWith('#mention-'))
                  return <span className="bot-mention">{children}</span>;
                if (href && botIdOf(href))
                  return (
                    <a className="bot-mention" href={href}>
                      {children}
                    </a>
                  );
                const link = safeMessageLink(href ?? '', origin);
                if (!link) return <span>{children}</span>;
                const linkText = messageLinkText(node?.children ?? []);
                const setup = setupLink(link, linkText);
                if (setup && actions.some((action) => action.href === setup.href)) {
                  const phrase = linkText.trim().replace(/\s+/g, ' ');
                  const bare = !phrase || phrase.includes(setup.href);
                  if (!connected(setup.href) && (bare || phrase === setup.label)) return null;
                  return <strong className="setup-phrase">{bare ? setup.label : children}</strong>;
                }
                if (link.kind === 'navigation' && link.href === '/tasks')
                  return scheduleId ? null : <span>{children}</span>;
                const anchor = {
                  target:
                    link.kind === 'navigation' ||
                    setup?.href.startsWith('/apps?connect=') ||
                    link.href.startsWith('/e2e/connect/')
                      ? undefined
                      : '_blank',
                  rel:
                    setup?.setup === 'vault' && link.href.startsWith('/payments/')
                      ? 'opener'
                      : 'noopener noreferrer',
                  referrerPolicy: 'no-referrer',
                } as const;
                const label = setup ? setup.label : children;
                if (link.kind !== 'external' || !href)
                  return (
                    <a href={link.href} {...anchor}>
                      {label}
                    </a>
                  );
                const external = (
                  <MessageExternalLink preview={preview} href={href} {...anchor}>
                    {label}
                  </MessageExternalLink>
                );
                return href.startsWith('https://t.me/') ? (
                  <Suspense fallback={external}>
                    <TelegramLink href={href}>{external}</TelegramLink>
                  </Suspense>
                ) : (
                  external
                );
              },
              img: ({ src, alt }) =>
                typeof src === 'string' && /^\/api\/artifacts\/[a-f0-9-]+$/.test(src) ? (
                  <img src={src} alt={alt ?? ''} loading="lazy" />
                ) : (
                  <span>{alt || 'Image'}</span>
                ),
              input: ({ checked }) => (
                <input
                  type="checkbox"
                  className="message-task-checkbox"
                  checked={checked ?? false}
                  readOnly
                  disabled
                />
              ),
            },
          })}
          {actions.length > 0 && (
            <Suspense fallback={<span aria-busy="true">…</span>}>
              <SetupActions actions={actions.filter((action) => !connected(action.href))} />
            </Suspense>
          )}
          {children}
        </div>
      </MessageLinkCard>
    );
  };
  return <Formatted text={text}>{format}</Formatted>;
}
