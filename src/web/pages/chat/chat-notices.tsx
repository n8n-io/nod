import { appPages } from '../../../shared/app-links';
import type { AppState } from '../../../shared/contracts';
import { describeModelFailure } from '../../../shared/model-quota';
import type { ModelSelection } from '../../../shared/models';
import { BrandMark } from '../../components/brand';
import { money } from '../../lib/money';
import { Button, ButtonLink } from '../../ui/button';
import { CircleNotchIcon } from '../../ui/common-icons';
import { Notice } from '../../ui/notice';
import './chat-notices.css';

type Configuration = AppState['configuration'];

export function ModelSetup({ reconnect }: { reconnect?: boolean }) {
  return (
    <div className="welcome model-setup">
      <BrandMark />
      <h2>
        {reconnect ? 'Reconnect your model to keep chatting' : 'Choose a model to start chatting'}
      </h2>
      <ButtonLink variant="secondary" href="/settings/models">
        Open {appPages['/settings/models']}
      </ButtonLink>
    </div>
  );
}

export function RecoveryNotice({
  busy,
  recovering,
  onRestart,
}: {
  busy: boolean;
  recovering: boolean;
  onRestart(): Promise<void>;
}) {
  return (
    <Notice kind="info">
      <div className="chat-recovery">
        <span>This chat needs a restart. Your messages, files and tasks stay.</span>
        <Button variant="secondary" disabled={busy} onClick={onRestart}>
          {recovering ? 'Restarting…' : 'Restart chat'}
        </Button>
      </div>
    </Notice>
  );
}

export function ModelCheck() {
  return (
    <div className="chat-model-check" role="status">
      <CircleNotchIcon size="sm" className="spin" aria-hidden="true" />
      Checking your model connection…
    </div>
  );
}

export function ModelNotice({
  issue,
  advice,
  alternative,
  canRetry,
  disabled,
  onRecover,
}: {
  issue: Configuration['modelIssue'];
  advice: boolean;
  alternative: Configuration['modelAlternative'];
  canRetry: boolean;
  disabled: boolean;
  onRecover(selection?: ModelSelection): void;
}) {
  const summary = issue ? describeModelFailure(issue.reason) : undefined;
  return (
    <Notice kind="info">
      {issue
        ? summary
          ? `Your model connection needs attention: ${summary.title}.`
          : `Your model connection needs attention: ${issue.reason.replace(/(?<![.!?])$/, '.')}`
        : 'Your model’s last request failed.'}
      <span className="notice-actions">
        {advice && alternative && (
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => onRecover(alternative)}
          >
            Use {alternative.label}
          </Button>
        )}
        {canRetry && (
          <Button type="button" variant="ghost" disabled={disabled} onClick={() => onRecover()}>
            Try again
          </Button>
        )}
        {advice && <a href="/settings/models">{appPages['/settings/models']}</a>}
      </span>
    </Notice>
  );
}

export function SpendingNotice({ limit }: { limit: number }) {
  return (
    <Notice kind="info">
      You reached your {money(limit)} monthly spending limit. Raise or remove it in{' '}
      <a href="/usage">Usage</a>, or ask Nod here.
    </Notice>
  );
}
