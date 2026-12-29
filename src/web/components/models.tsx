import { useContext, useRef, useState } from 'react';
import { CaretRightIcon, DotsThreeIcon, WarningCircleIcon } from '../ui/icons';
import { connectionNeedsAttention, speechOnly } from '../../shared/model-accounts';
import { describeModelFailure } from '../../shared/model-quota';
import { ModelFailureInline } from './model-failure';
import {
  modelProviderInfo,
  modelProviderNames,
  modelProviders,
  routeModel,
  sumWorkUsage,
  usesServerAddress,
  type ModelProvider,
  type WorkUsageResponse,
} from '../../shared/models';
import {
  backupTarget,
  kept,
  laneTarget,
  modelOf,
  sameModelSelection,
  workUsagePath,
} from './model-targets';
import { schedulesPath } from '../lib/schedule-reconciliation';
import type { Schedule, Task } from '../../shared/contracts';
import { useModels } from '../hooks/use-models';
import { usePageData } from '../hooks/use-page-data';
import { SettingRow } from '../ui/setting-row';
import { openWork } from '../lib/open-work';
import { ChatBots } from '../lib/bots';
import { ActionMenu, ActionMenuItem } from '../ui/action-menu';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import type { ModelPanel } from './model-connect';
import type { ModelPicker } from './model-picker';
import { ModelProviderLogo, connectionName } from './model-provider';
import { OnDemand } from './on-demand';
import './models.css';

type PickerProps = { Picker: typeof ModelPicker };

const loadConnect = () => import('./model-connect');

function serverSetting(provider: ModelProvider) {
  if (provider === 'compatible') return 'OPENAI_COMPATIBLE_BASE_URL';
  if (provider === 'bifrost') return 'BIFROST_BASE_URL';
  return modelProviderInfo[provider].env;
}

const backupLabels = ['Backup', 'Second backup', 'Third backup'];

function ModelChoices({ Picker }: PickerProps) {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  const data = models.data;
  if (!data) return null;
  const chat = modelOf(data, data.selection);
  const backups = data.backups ?? [];
  const route = data.routes?.schedule;
  const light = route === 'light' && data.light ? modelOf(data, data.light) : undefined;
  const own = route && route !== 'light' ? kept(data, route) : null;
  const work = usage.data;
  return (
    <section className="model-choices" aria-label="Your models">
      <SettingRow
        label="Chat"
        description={
          chat?.audio
            ? `When you talk to Nod. ${chat.textModelName ? `Text support: ${chat.textModelName}` : 'Text model unavailable'}`
            : 'When you talk to Nod'
        }
      >
        <Picker usage={work?.lanes.chat} />
      </SettingRow>
      {chat &&
        backupLabels.slice(0, Math.min(backups.length + 1, 3)).map((label, index) => {
          const choice = backups[index];
          const name = choice && (modelOf(data, choice)?.name ?? 'Model unavailable');
          return (
            <SettingRow
              key={label}
              label={label}
              description={
                index
                  ? 'Takes over when the backup above can’t answer'
                  : 'Takes over when the chat model is busy or down'
              }
            >
              <Picker
                target={backupTarget(data, index)}
                value={
                  !choice
                    ? 'None'
                    : choice.connectionId === data.selection?.connectionId &&
                        choice.modelId === data.selection.modelId
                      ? `${name} (your chat model)`
                      : name
                }
              />
            </SettingRow>
          );
        })}
      <SettingRow
        label="Schedules and tasks"
        description={
          light
            ? 'Light is the smaller model from your chat model’s provider, picked by Nod. It costs much less, but reads less and flags fewer time-sensitive things.'
            : 'Schedules, checking your apps, and the tasks Nod starts from them'
        }
      >
        <Picker
          target={laneTarget(
            data,
            'schedule',
            work ? sumWorkUsage(work.lanes.schedule, work.lanes.background) : undefined,
          )}
          value={
            light
              ? `Light · ${light.name}`
              : own
                ? (modelOf(data, own)?.name ?? 'Model unavailable')
                : 'Same as chat'
          }
        />
      </SettingRow>
    </section>
  );
}

function ModelOverrides() {
  const models = useModels();
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const tasks = usePageData<Task[]>('/api/tasks');
  const bots = useContext(ChatBots);
  const data = models.data;
  if (!data) return null;
  const botModel = (id?: string | null) =>
    kept(data, id ? bots.find((bot) => bot.id === id)?.model : undefined) ?? undefined;
  const rows = [
    ...(schedules.data ?? [])
      .filter(
        (schedule) =>
          kept(data, schedule.model) &&
          !sameModelSelection(
            schedule.model,
            routeModel(data, 'schedule', { task: botModel(schedule.botId) })?.selection,
          ),
      )
      .map((schedule) => ({
        id: schedule.id,
        title: schedule.title,
        kind: 'schedule' as const,
        botId: schedule.botId,
        model: schedule.model,
      })),
    ...(tasks.data ?? [])
      .filter(
        (task) =>
          Boolean(task.work && kept(data, task.model)) &&
          !task.closedAt &&
          !sameModelSelection(
            task.model,
            routeModel(data, task.work!, {
              task: task.scheduleModel ? undefined : botModel(task.botId),
              schedule: task.scheduleModel,
            })?.selection,
          ),
      )
      .map((task) => ({
        id: task.id,
        title: task.title,
        kind: 'task' as const,
        botId: task.botId,
        model: task.model,
      })),
  ];
  if (!rows.length) return null;
  return (
    <section className="model-overrides" aria-labelledby="model-overrides-heading">
      <div className="model-section-heading">
        <h3 id="model-overrides-heading">Schedule and task overrides</h3>
      </div>
      {rows.map((row) => (
        <SettingRow
          key={row.id}
          label={row.title}
          description={row.kind === 'task' ? 'Task' : 'Schedule'}
        >
          <Button
            type="button"
            variant="ghost"
            aria-label={`Open ${row.title}: ${modelOf(data, row.model)?.name ?? 'Model unavailable'}`}
            onClick={() => openWork(row.kind, row.id, row.botId)}
          >
            {modelOf(data, row.model)?.name ?? 'Model unavailable'}
            <CaretRightIcon size="sm" aria-hidden="true" />
          </Button>
        </SettingRow>
      ))}
    </section>
  );
}

export function ModelSettings({ Picker }: PickerProps) {
  const models = useModels();
  const [panel, setPanel] = useState<ModelPanel | null>(null);
  const [opened, setOpened] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const busy = models.busy;
  function openPanel(next: ModelPanel) {
    models.setWorkspaces([]);
    models.setError('');
    setOpened(opened + 1);
    setPanel(next);
  }
  if (!models.data) return models.loading ? <Loading /> : <Notice>{models.error}</Notice>;
  const data = models.data;
  const connections = data.connections.filter((connection) => !speechOnly(connection.provider));
  const providers = modelProviders.filter((provider) =>
    connections.some((connection) => connection.provider === provider),
  );
  const available = connections.some(
    (connection) => connection.status === 'connected' && connection.models.length > 0,
  );
  const refreshShown =
    !panel &&
    connections.some(
      (connection) =>
        models.errorPath === `/api/models/connections/${connection.id}/refresh` &&
        connection.issue?.reason === models.error,
    );
  return (
    <div className="model-settings">
      {available && <ModelChoices Picker={Picker} />}
      {available && <ModelOverrides />}
      <div className="model-section-heading">
        <h3>Providers</h3>
        <Button
          ref={addButton}
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            openPanel({ type: 'providers' });
          }}
        >
          Add
        </Button>
      </div>
      <div className="model-services">
        {providers.map((provider) => {
          const accounts = connections.filter((connection) => connection.provider === provider);
          const attention = accounts.some(connectionNeedsAttention);
          const reasons = accounts.flatMap((connection) =>
            connection.issue?.reason
              ? [
                  {
                    id: connection.id,
                    account: accounts.length > 1 ? connectionName(connection) : undefined,
                    reason: connection.issue.reason,
                  },
                ]
              : [],
          );
          return (
            <div className="model-service" key={provider}>
              <ModelProviderLogo provider={provider} size="lg" />
              <div className="model-service-identity">
                <strong>{modelProviderNames[provider]}</strong>
                <span>
                  {accounts.length === 1
                    ? connectionName(accounts[0]!, true)
                    : `${accounts.length} connections`}
                </span>
                {reasons.map(({ id, account, reason }) => {
                  const failure = describeModelFailure(reason);
                  return (
                    <div className="model-connection-meta reconnect" key={id}>
                      {account && <strong>{account}: </strong>}
                      {failure ? <ModelFailureInline failure={failure} /> : reason}
                    </div>
                  );
                })}
              </div>
              <span className="model-service-status" data-attention={attention || undefined}>
                {attention ? (
                  <WarningCircleIcon size="sm" aria-hidden="true" />
                ) : (
                  <span className="model-service-dot" aria-hidden="true" />
                )}
                {attention ? 'Needs attention' : 'Connected'}
              </span>
              <ActionMenu
                label={`Manage ${modelProviderNames[provider]}`}
                trigger={
                  <Button
                    type="button"
                    variant="ghost"
                    square
                    title="Manage"
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      models.setError('');
                    }}
                  >
                    <DotsThreeIcon aria-hidden="true" />
                  </Button>
                }
              >
                {accounts.flatMap((connection) => {
                  const account = accounts.length > 1 ? connectionName(connection) : undefined;
                  const actions: Array<{
                    label: string;
                    note?: string;
                    destructive?: boolean;
                    disabled?: boolean;
                    run?(): void;
                  }> = [];
                  if (connection.status === 'reconnect' && !connection.managed)
                    actions.push({
                      label:
                        connection.method !== 'api_key'
                          ? 'Reconnect'
                          : usesServerAddress(connection.provider)
                            ? 'Add server'
                            : 'Add key',
                      run: () =>
                        openPanel({
                          type: 'connect',
                          provider: connection.provider,
                          connectionId: connection.method !== 'api_key' ? connection.id : undefined,
                        }),
                    });
                  if (
                    connection.status === 'connected' ||
                    connection.status === 'loading' ||
                    (connection.managed && connection.status === 'reconnect')
                  )
                    actions.push({
                      label:
                        connection.status === 'connected'
                          ? 'Reload models'
                          : connection.status === 'loading'
                            ? 'Load models'
                            : 'Try again',
                      run: () =>
                        void models.change(
                          `/api/models/connections/${connection.id}/refresh`,
                          'POST',
                        ),
                    });
                  if (
                    connection.provider === 'compatible' &&
                    connection.status === 'connected' &&
                    connection.models.length > 0
                  )
                    actions.push({
                      label: 'Pricing',
                      run: () => {
                        const selected =
                          data.selection?.connectionId === connection.id
                            ? connection.models.find((item) => item.id === data.selection?.modelId)
                            : undefined;
                        openPanel({
                          type: 'pricing',
                          provider: 'compatible',
                          connection,
                          model: selected ?? connection.models[0]!,
                          dirty: false,
                        });
                      },
                    });
                  actions.push(
                    connection.managed
                      ? {
                          label: 'Remove',
                          note: `Delete ${serverSetting(connection.provider)} in server settings`,
                          disabled: true,
                        }
                      : {
                          label: 'Remove',
                          destructive: true,
                          run: () =>
                            void models
                              .change(`/api/models/connections/${connection.id}`, 'DELETE')
                              .then((removed) => {
                                if (removed) addButton.current?.focus();
                              }),
                        },
                  );
                  return actions.map((action) => (
                    <ActionMenuItem
                      key={`${connection.id}-${action.label}`}
                      destructive={action.destructive}
                      disabled={action.disabled || busy}
                      label={action.label}
                      onClick={action.run}
                    >
                      <span>
                        {action.label}
                        {(action.note ?? account) && <small>{action.note ?? account}</small>}
                      </span>
                    </ActionMenuItem>
                  ));
                })}
              </ActionMenu>
            </div>
          );
        })}
      </div>
      {!connections.length && (
        <p className="model-empty-state">
          No providers yet. Use your plan, an API key or your own model server.
        </p>
      )}
      {!panel && models.error && !refreshShown && <Notice>{models.error}</Notice>}
      <OnDemand load={loadConnect} open={!!panel} onDismiss={() => setPanel(null)}>
        {({ ModelConnect }) => (
          <ModelConnect
            key={opened}
            panel={panel}
            setPanel={setPanel}
            models={models}
            trigger={trigger}
          />
        )}
      </OnDemand>
    </div>
  );
}

export function ModelSettingsDialog({
  open,
  onOpenChange,
  finalFocus,
  Picker,
}: PickerProps & {
  open: boolean;
  onOpenChange(open: boolean): void;
  finalFocus(): HTMLElement | false;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="model-settings-dialog" finalFocus={finalFocus}>
        <DialogTitle>Models</DialogTitle>
        <ModelSettings Picker={Picker} />
      </DialogContent>
    </Dialog>
  );
}
