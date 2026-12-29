import { Fragment, useEffect, useState } from 'react';
import type { AppState, Connection } from '../../../shared/contracts';
import { integrationMetadata } from '../../../shared/integrations';
import {
  reconnectable,
  type SuggestedTask,
  type TaskSuggestions,
} from '../../../shared/onboarding';
import { moreIdeasLead, senderApps, senderOfferClose } from '../../../shared/sender-apps';
import { SignInActions, signInIssue } from '../../components/connect-row';
import { AnswerChoices } from '../../components/message';
import { ServiceLogo } from '../../components/service-logo';
import { useAppSignIn } from '../../hooks/use-app-sign-in';
import { usePageData } from '../../hooks/use-page-data';
import { navigate } from '../../lib/navigation';
import { CheckIcon } from '../../ui/common-icons';
import { Rise } from '../../ui/motion';
import { Tooltip } from '../../ui/tooltip';
import { suggestedTaskStatus } from './suggested-task-status';
import '../../components/schedule-ideas.css';
import './suggestions.css';

export function SenderOffer({ apps, standalone }: { apps: string[]; standalone?: boolean }) {
  const connections = usePageData<Connection[]>('/api/apps');
  const catalog = usePageData<Connection[]>('/api/apps/catalog');
  const signIn = useAppSignIn({
    entry: 'suggestions',
    connection: (slug) => connections.data?.find((item) => item.slug === slug),
    name: (slug) => senderApps[slug]?.name ?? slug,
    onSettled: () => void connections.refresh(),
    onSetup: (url) => navigate(url),
  });
  const offered = connections.data
    ? apps
        .filter(
          (slug) =>
            Object.hasOwn(senderApps, slug) &&
            catalog.data?.some((entry) => entry.slug === slug) &&
            !connections.data!.some(
              (entry) =>
                entry.slug === slug && entry.status === 'connected' && !entry.reconnectRequired,
            ),
        )
        .slice(0, 3)
    : [];
  if (!offered.length) return standalone ? null : <p className="task-bubble">{moreIdeasLead}</p>;
  const start = (slug: string) =>
    void signIn.connect({
      service: slug,
      connectionId: connections.data?.find((item) => item.slug === slug && reconnectable(item))
        ?.connectionId,
    });
  const issue = signInIssue(signIn) || signIn.error;
  const content = (
    <>
      <p className="task-bubble">
        {!standalone && `${moreIdeasLead} `}You also get email from{' '}
        {offered.map((slug, index) => (
          <Fragment key={slug}>
            {index > 0 && (index === offered.length - 1 ? ' and ' : ', ')}
            <button
              type="button"
              className="sender-app"
              aria-label={`Connect ${senderApps[slug]!.name}`}
              disabled={Boolean(signIn.pending)}
              onClick={() => start(slug)}
            >
              <ServiceLogo
                slug={slug}
                logoUrl={catalog.data?.find((entry) => entry.slug === slug)?.logoUrl}
                size="sm"
              />
              {senderApps[slug]!.name}
            </button>
          </Fragment>
        ))}
        . {senderOfferClose(offered.length)}
      </p>
      {signIn.pending && signIn.service && (
        <SignInActions signIn={signIn} onRestart={() => start(signIn.service!)} />
      )}
      {issue && (
        <p className="sender-offer-issue" role="alert">
          {issue}
        </p>
      )}
    </>
  );
  return standalone ? (
    <article className="message message-assistant message-grouped" aria-label="Nod">
      <div className="task-suggestions">{content}</div>
    </article>
  ) : (
    content
  );
}

const helperQuestion = 'What should I help with most?';

export function HelperChoices({
  id,
  grouped,
  speakerName = 'Nod',
  suggestions,
  answered,
  disabled,
  onPick,
}: {
  id: string;
  grouped: boolean;
  speakerName?: string;
  suggestions: TaskSuggestions;
  answered: boolean;
  disabled: boolean;
  onPick(text: string, position: number): Promise<boolean>;
}) {
  const choices = {
    multiple: false,
    options: suggestions.tasks.map((task) => ({ id: task.id, label: task.title })),
  };
  return (
    <article
      className={`message message-assistant${grouped ? ' message-grouped' : ''}`}
      aria-label={speakerName}
      data-message-id={id}
      tabIndex={-1}
    >
      <div className="task-suggestions">
        <p className="task-bubble">{suggestions.intro}</p>
        {!answered && (
          <AnswerChoices
            choices={choices}
            question={{ id, text: helperQuestion }}
            title={helperQuestion}
            disabled={disabled}
            track={false}
            onAnswer={(text, selection) =>
              onPick(
                text,
                'choiceIds' in selection
                  ? choices.options.findIndex((option) => option.id === selection.choiceIds[0])
                  : -1,
              )
            }
          />
        )}
      </div>
    </article>
  );
}

export function TaskCards({
  id,
  grouped,
  suggestions,
  connections,
  chat,
  persistedIds,
  disabled,
  onStart,
}: {
  id: string;
  grouped: boolean;
  suggestions: TaskSuggestions;
  connections: Connection[];
  chat: Pick<AppState, 'messages' | 'tasks' | 'turns'>;
  persistedIds: ReadonlySet<string>;
  disabled: boolean;
  onStart(task: SuggestedTask, position: number): void;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const after = chat.messages.findIndex((item) => item.id === id);
  const card = (task: SuggestedTask, index: number) => {
    const state = suggestedTaskStatus(chat, task.title, after, persistedIds);
    const connection = connections.find((entry) => entry.slug === task.source);
    const label =
      state === 'working'
        ? 'On it…'
        : state === 'needs_you'
          ? 'Waiting for you'
          : state === 'waiting'
            ? 'Waiting'
            : state === 'sent'
              ? 'Request sent'
              : task.kind === 'ongoing'
                ? 'Set up'
                : 'Done';
    return (
      <Rise key={task.id} show={shown} index={index} className="task-card-rise">
        <button
          type="button"
          className="task-card"
          data-state={state}
          disabled={disabled || state !== 'idle'}
          onClick={() => onStart(task, suggestions.tasks.indexOf(task))}
        >
          <span className="task-title">{task.title}</span>
          {(task.source !== 'web' || task.kind === 'ongoing' || state !== 'idle') && (
            <span className="task-meta">
              {task.source !== 'web' && (
                <Tooltip
                  content={
                    task.source === 'telegram'
                      ? 'Telegram'
                      : integrationMetadata(task.source, connection).name
                  }
                >
                  <span className="task-card-logo">
                    <ServiceLogo
                      slug={task.source}
                      logoUrl={
                        task.source === 'telegram' ? '/logos/telegram.svg' : connection?.logoUrl
                      }
                      connectionId={connection?.connectionId}
                      size="md"
                    />
                    <span className="sr-only">
                      {task.source === 'telegram'
                        ? 'Telegram'
                        : integrationMetadata(task.source, connection).name}
                    </span>
                  </span>
                </Tooltip>
              )}
              {task.source !== 'web' && task.kind === 'ongoing' && (
                <span className="task-dot" aria-hidden="true" />
              )}
              {task.kind === 'ongoing' && 'Repeats'}
              {state !== 'idle' && (
                <>
                  {(task.source !== 'web' || task.kind === 'ongoing') && (
                    <span className="task-dot" aria-hidden="true" />
                  )}
                  <span className="task-state">
                    {(state === 'done' || state === 'sent') && (
                      <CheckIcon size="xs" aria-hidden="true" />
                    )}
                    {label}
                  </span>
                </>
              )}
            </span>
          )}
        </button>
        <span className="sr-only" aria-live="polite">
          {state === 'idle' ? '' : `${task.title}: ${label}`}
        </span>
      </Rise>
    );
  };
  return (
    <article
      className={`message message-assistant${grouped ? ' message-grouped' : ''}`}
      aria-label="Nod"
      data-message-id={id}
      tabIndex={-1}
    >
      <div className="task-suggestions">
        <p className="task-bubble">{suggestions.intro}</p>
        <div className="task-cards">{suggestions.tasks.map(card)}</div>
        <Rise show={shown} index={suggestions.tasks.length} className="task-follow-up">
          {suggestions.apps?.length ? (
            <SenderOffer apps={suggestions.apps} />
          ) : (
            <p className="task-bubble">{moreIdeasLead}</p>
          )}
        </Rise>
      </div>
    </article>
  );
}
