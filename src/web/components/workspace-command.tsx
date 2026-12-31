import { useRef } from 'react';
import { CaretRightIcon } from '../ui/icons';
import type { WorkspaceCommand } from '../../shared/contracts';
import type { TrustStep } from '../../shared/trust';
import { usePageData } from '../hooks/use-page-data';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import './workspace-command.css';
import { useTranslation } from 'react-i18next';

type Command = NonNullable<TrustStep['command']>;

function commandStatus(command: Command) {
  if (command.state === 'running') return 'Running';
  if (command.state === 'interrupted') return 'Interrupted';
  if (command.state === 'failed') return 'Failed';
  return command.exitCode === null ? 'Finished' : `Exit ${command.exitCode}`;
}

export function WorkspaceCommandLine({ command, onOpen }: { command: Command; onOpen(): void }) {
  return (
    <button
      type="button"
      className="workspace-command-line"
      onClick={onOpen}
      data-state={command.state}
      data-analytics-private
    >
      <code title={command.command}>{command.command}</code>
      <span className="workspace-command-status">{commandStatus(command)}</span>
      <CaretRightIcon size="xs" aria-hidden="true" />
    </button>
  );
}

function CommandOutput({ id }: { id: string }) {
  const { t } = useTranslation('common');

  const data = usePageData<{ command: WorkspaceCommand }>(`/api/trust/commands/${id}`);
  if (data.error) return <Notice>{data.error}</Notice>;
  if (!data.data) return <Loading label={t('common:workspaceCommand.loadingOutput')} />;
  const { command } = data.data;
  return (
    <>
      <p
        className="workspace-command-result"
        data-state={command.state}
        data-exit={command.exitCode ?? ''}
      >
        {commandStatus(command)}
        {command.helper && <span>{t('common:workspaceCommand.helper')}</span>}
      </p>
      <pre
        className="workspace-command-code"
        tabIndex={0}
        aria-label={t('common:workspaceCommand.commandAria')}
      >
        <code>{command.command}</code>
      </pre>
      <h3 className="workspace-command-output-title">{t('common:workspaceCommand.savedOutput')}</h3>
      {command.output ? (
        <pre className="workspace-command-output" tabIndex={0}>
          {command.output}
        </pre>
      ) : (
        <p className="workspace-command-empty">
          {command.state === 'running'
            ? t('common:workspaceCommand.outputWhenEnded')
            : t('common:workspaceCommand.noOutput')}
        </p>
      )}
    </>
  );
}

export function WorkspaceCommandDialog({ id, onClose }: { id: string; onClose(): void }) {
  const { t } = useTranslation('common');

  const opener = useRef(document.activeElement);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="workspace-command-dialog"
        data-analytics-private
        finalFocus={() =>
          opener.current instanceof HTMLElement && opener.current.isConnected
            ? opener.current
            : true
        }
      >
        <DialogTitle>{t('common:workspaceCommand.title')}</DialogTitle>
        <DialogDescription>{t('common:workspaceCommand.description')}</DialogDescription>
        <div>
          <CommandOutput id={id} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
