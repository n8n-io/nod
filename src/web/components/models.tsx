import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { Popover } from '@base-ui/react/popover';
import {
  BrainIcon,
  CheckIcon,
  CaretDownIcon,
  CaretRightIcon,
  WarningCircleIcon,
  DotsThreeIcon,
  ArrowSquareOutIcon,
  EyeIcon,
  MicrophoneIcon,
  KeyIcon,
  PlusIcon,
} from '../ui/icons';
import { iconSizes, type IconSize } from '../ui/core-icons';
import type {
  ModelChoice,
  ModelConnection,
  ModelProvider,
  ModelRoute,
  ModelSelection,
  ModelWorkspace,
  SignInModelProvider,
  WorkUsage,
  WorkUsageResponse,
} from '../../shared/models';
import { describeModelFailure } from '../../shared/model-quota';
import { modelKeyError } from '../../shared/model-keys';
import { ModelFailureInline } from './model-failure';
import {
  connectionNeedsAttention,
  modelProviderInfo,
  modelProviderNames,
  modelProviders,
  modelSource,
  openAIRegions,
  usesServerAddress,
  canReuseWorkCost,
  sumWorkUsage,
  repriceUsd,
} from '../../shared/models';
import { analyticsForCurrentSession } from '../lib/analytics';
import { money } from '../lib/money';
import {
  backupTarget,
  kept,
  laneTarget,
  modelOf,
  sameModelSelection,
  workUsagePath,
} from './model-targets';
import { routeModel } from '../../shared/models';
import { schedulesPath } from '../lib/schedule-reconciliation';
import type { Schedule, Task } from '../../shared/contracts';
import {
  keyConnection,
  keySettingsReady,
  localServerAddress,
  modelSelection,
  noKeySettings,
  recommendedModel,
  useModelSignIn,
  useModels,
  type KeySettings,
} from '../hooks/use-models';
import { usePageData } from '../hooks/use-page-data';
import { SettingRow } from '../ui/setting-row';
import { openWork } from '../lib/open-work';
import { ChatBots } from '../lib/bots';
import { ActionMenu, ActionMenuItem } from '../ui/action-menu';
import { Tooltip } from '../ui/tooltip';
import { useSettingsDraft } from './settings-drafts';
import { desktopRuntimeAvailable } from '../lib/desktop';
import { Button } from '../ui/button';
import { AlertDialog, Dialog, DialogActions, DialogContent, DialogTitle } from '../ui/dialog';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { SearchField } from '../ui/search-field';
import Select from '../ui/select';
import './models.css';
import { Trans, useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

const listsPrices = (provider: ModelProvider) =>
  provider === 'openrouter' || provider === 'hostinger' || provider === 'bifrost';

const modelProviderLogos: Partial<Record<ModelProvider, string>> = {
  openai: 'models/openai',
  anthropic: 'models/anthropic',
  google: 'models/google',
  openrouter: 'models/openrouter',
  hostinger: 'models/hostinger',
  'amazon-bedrock': 'models/amazon-bedrock',
  'google-vertex': 'models/google-vertex',
  azure: 'models/azure',
  'ant-ling': 'models/ant-ling',
  baseten: 'models/baseten',
  cerebras: 'models/cerebras',
  'cloudflare-workers-ai': 'models/cloudflare',
  'cloudflare-ai-gateway': 'models/cloudflare',
  deepseek: 'models/deepseek',
  fireworks: 'models/fireworks',
  groq: 'models/groq',
  huggingface: 'models/huggingface',
  'kimi-coding': 'models/kimi',
  meta: 'models/meta',
  minimax: 'models/minimax',
  'minimax-cn': 'models/minimax',
  mistral: 'models/mistral',
  moonshotai: 'models/moonshot',
  'moonshotai-cn': 'models/moonshot',
  nvidia: 'models/nvidia',
  opencode: 'models/opencode',
  'opencode-go': 'models/opencode-go',
  'qwen-token-plan': 'models/qwen',
  'qwen-token-plan-cn': 'models/qwen',
  'qwen-token-plan-individual': 'models/qwen',
  radius: 'models/radius',
  together: 'models/together',
  'vercel-ai-gateway': 'models/vercel',
  xai: 'models/xai',
  xiaomi: 'models/xiaomi',
  'xiaomi-token-plan-ams': 'models/xiaomi',
  'xiaomi-token-plan-cn': 'models/xiaomi',
  'xiaomi-token-plan-sgp': 'models/xiaomi',
  zai: 'models/zai',
  'zai-coding-cn': 'models/zai',
  bifrost: 'models/bifrost',
  compatible: 'server',
};

const modelPrice = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumSignificantDigits: 4,
});

function serverSetting(provider: ModelProvider) {
  if (provider === 'compatible') return 'OPENAI_COMPATIBLE_BASE_URL';
  if (provider === 'bifrost') return 'BIFROST_BASE_URL';
  return modelProviderInfo[provider].env;
}

function offersSignIn(provider: ModelProvider) {
  return (
    provider === 'openai' ||
    provider === 'openrouter' ||
    (provider === 'anthropic' && desktopRuntimeAvailable())
  );
}

export function ModelProviderLogo({
  provider,
  size = 'md',
}: {
  provider: ModelProvider;
  size?: IconSize;
}) {
  return (
    <span
      className="model-provider-logo"
      style={{
        width: iconSizes[size],
        height: iconSizes[size],
        maskImage: `url('/logos/${modelProviderLogos[provider] ?? 'server'}.svg')`,
      }}
      aria-hidden="true"
    />
  );
}

export function ModelKeyHelp({
  provider,
  className = 'model-key-note',
}: {
  provider: ModelProvider;
  className?: string;
}) {
  const { t } = useTranslation('common');

  const info = modelProviderInfo[provider];
  return (
    <>
      <p className={className}>
        <a href={`https://${info.keyUrl}`} target="_blank" rel="noreferrer">
          {t('settings:models.getApiKey')}
        </a>
        {info.catalog === 'bundled' && t('settings:models.accessChecked')}
      </p>
      {provider === 'google' && (
        <p className={className}>
          <Trans
            i18nKey="settings:models.googlePricing"
            components={{
              0: (
                <a
                  href="https://ai.google.dev/gemini-api/docs/pricing"
                  target="_blank"
                  rel="noreferrer"
                >
                  {' '}
                </a>
              ),
              1: (
                <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">
                  {' '}
                </a>
              ),
            }}
          />
        </p>
      )}
      {provider === 'cloudflare-workers-ai' && (
        <p className={className}>
          <Trans
            i18nKey="settings:models.workersToken"
            components={{
              0: (
                <a
                  href="https://developers.cloudflare.com/workers-ai/get-started/rest-api/"
                  target="_blank"
                  rel="noreferrer"
                >
                  {' '}
                </a>
              ),
            }}
          />
        </p>
      )}
      {provider === 'cloudflare-ai-gateway' && (
        <p className={className}>
          <Trans
            i18nKey="settings:models.gatewayToken"
            components={{
              0: (
                <a
                  href="https://developers.cloudflare.com/ai-gateway/configuration/authentication/"
                  target="_blank"
                  rel="noreferrer"
                >
                  {' '}
                </a>
              ),
            }}
          />
        </p>
      )}
    </>
  );
}

function providerDescription(provider: ModelProvider) {
  switch (provider) {
    case 'openai':
      return i18n.t('settings:models.descOpenai');
    case 'anthropic':
      return offersSignIn('anthropic')
        ? i18n.t('settings:models.descAnthropicSignedIn')
        : i18n.t('settings:models.descAnthropic');
    case 'google':
      return i18n.t('settings:models.descGemini');
    case 'openrouter':
      return i18n.t('settings:models.descOpenrouter');
    case 'amazon-bedrock':
      return i18n.t('settings:models.descBedrock');
    case 'google-vertex':
      return i18n.t('settings:models.descVertex');
    case 'azure':
      return i18n.t('settings:models.descAzure');
    case 'cloudflare-workers-ai':
      return i18n.t('settings:models.descCloudflareWorkers');
    case 'cloudflare-ai-gateway':
      return i18n.t('settings:models.descCloudflareGateway');
    case 'compatible':
      return i18n.t('settings:models.descCompatible');
    case 'bifrost':
      return i18n.t('settings:models.descBifrost');
    default:
      return i18n.t('settings:models.descByKey', { provider: modelProviderNames[provider] });
  }
}

function connectionName(connection: ModelConnection, short = false) {
  if (!connection.keyEnding) return connection.label;
  const key = i18n.t('common:voiceConnections.keyEnding', { ending: connection.keyEnding });
  return short && connection.label === modelSource(connection)
    ? key
    : `${connection.label} · ${key}`;
}

export function CloudKeyFields({
  provider,
  value,
  onChange,
  disabled,
  workspaces = [],
  showWorkspace = false,
}: {
  provider: ModelProvider;
  value: KeySettings;
  onChange(value: KeySettings): void;
  disabled?: boolean;
  workspaces?: ModelWorkspace[];
  showWorkspace?: boolean;
}) {
  const { t } = useTranslation('common');

  const [workspaceFallback, setWorkspaceFallback] = useState(false);
  useEffect(() => setWorkspaceFallback(false), [provider]);
  useEffect(() => {
    if (showWorkspace) setWorkspaceFallback(true);
  }, [showWorkspace, provider]);
  if (provider === 'openai')
    return (
      <Field label={t('settings:models.apiRegionLabel')} hint={t('settings:models.apiRegionHint')}>
        <Select
          filter="regions"
          options={Object.entries(openAIRegions).map(([region, label]) => ({
            value: region,
            label,
          }))}
          value={value.region || 'global'}
          disabled={disabled}
          onValueChange={(region) => onChange({ ...value, region })}
        />
      </Field>
    );
  if (provider === 'anthropic')
    return showWorkspace || workspaceFallback || workspaces.length > 0 ? (
      <>
        {workspaces.length > 0 && (
          <Field
            label={t('settings:models.workspaceLabel')}
            hint={t('settings:models.workspaceHint')}
          >
            <Select
              filter="workspaces"
              options={workspaces.map((workspace) => ({
                value: workspace.id,
                label: workspace.name,
              }))}
              value={
                workspaces.some((item) => item.id === value.workspaceId) ? value.workspaceId : ''
              }
              placeholder={t('settings:models.workspacePlaceholder')}
              disabled={disabled}
              onValueChange={(workspaceId) => onChange({ ...value, workspaceId })}
            />
          </Field>
        )}
        <details className="model-details">
          <summary>{t('settings:models.manualWorkspace')}</summary>
          <Field
            label={t('settings:models.workspaceIdLabel')}
            hint={t('settings:models.workspaceIdHint')}
          >
            <Input
              value={value.workspaceId}
              maxLength={100}
              placeholder="wrkspc_…"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, workspaceId: event.target.value })}
            />
          </Field>
        </details>
      </>
    ) : null;
  if (provider === 'amazon-bedrock')
    return (
      <Field label={t('settings:models.regionLabel')}>
        <Input
          value={value.region}
          required
          maxLength={100}
          placeholder="us-east-1"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          disabled={disabled}
          onChange={(event) => onChange({ ...value, region: event.target.value })}
        />
      </Field>
    );
  if (provider === 'azure') return <AzureKeyFields {...{ value, onChange, disabled }} />;
  if (provider === 'cloudflare-workers-ai' || provider === 'cloudflare-ai-gateway')
    return (
      <>
        <Field label={t('settings:models.accountIdLabel')}>
          <Input
            value={value.accountId}
            required
            maxLength={32}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            disabled={disabled}
            onChange={(event) => onChange({ ...value, accountId: event.target.value })}
          />
        </Field>
        {provider === 'cloudflare-ai-gateway' && (
          <Field label={t('settings:models.gatewayIdLabel')}>
            <Input
              value={value.gatewayId}
              required
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, gatewayId: event.target.value })}
            />
          </Field>
        )}
      </>
    );
  return null;
}

function AzureKeyFields({
  value,
  onChange,
  disabled,
}: {
  value: KeySettings;
  onChange(value: KeySettings): void;
  disabled?: boolean;
}) {
  const { t } = useTranslation('common');

  const catalog = usePageData<{ models: { id: string; name: string }[] }>('/api/models/azure');
  const models = catalog.data?.models ?? [];
  return (
    <>
      <Field label={t('settings:models.endpointLabel')}>
        <Input
          inputMode="url"
          value={value.url}
          required
          maxLength={2000}
          placeholder="https://your-resource.openai.azure.com"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          disabled={disabled}
          onChange={(event) => onChange({ ...value, url: event.target.value })}
        />
      </Field>
      <Field label={t('settings:models.deploymentLabel')}>
        <Input
          value={value.deployment}
          required
          maxLength={64}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(event) => {
            const deployment = event.target.value;
            const named = models.find((model) => model.id === deployment.trim());
            onChange({ ...value, deployment, model: named?.id ?? value.model });
          }}
        />
      </Field>
      <Field label={t('settings:models.modelLabel')}>
        <Select
          filter="models"
          options={models.map((model) => ({ value: model.id, label: model.name }))}
          value={value.model}
          placeholder={
            catalog.error
              ? t('settings:models.modelsCouldNotLoad')
              : t('settings:models.chooseModelRuns')
          }
          required
          disabled={disabled || !models.length}
          onValueChange={(model) => onChange({ ...value, model })}
        />
      </Field>
    </>
  );
}

type ModelPanel =
  | { type: 'providers' }
  | {
      type: 'pricing';
      provider: 'compatible';
      connection: ModelConnection;
      model: ModelChoice;
      dirty: boolean;
    }
  | { type: 'connect'; provider: ModelProvider; connectionId?: string };

const priceFields = [
  ['input', 'settings:models.priceInput'],
  ['output', 'settings:models.priceOutput'],
  ['cacheRead', 'settings:models.priceCacheRead'],
  ['cacheWrite', 'settings:models.priceCacheWrite'],
] as const;

function ModelPricingForm({
  panel,
  setPanel,
  models,
}: {
  panel: Extract<ModelPanel, { type: 'pricing' }>;
  setPanel(panel: ModelPanel | null): void;
  models: ReturnType<typeof useModels>;
}) {
  const { t } = useTranslation('common');

  const { connection, model } = panel;
  const saved = model.ownerPricing;
  const rates = typeof saved === 'object' ? saved : undefined;
  const [mode, setMode] = useState<'automatic' | 'free' | 'custom'>(
    rates ? 'custom' : saved === 'free' ? 'free' : 'automatic',
  );
  function back() {
    models.setError('');
    setPanel(null);
  }
  return (
    <form
      className="model-key-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const input = Number(fields.get('input'));
        const pricing =
          mode === 'custom'
            ? {
                input,
                output: Number(fields.get('output')),
                cacheRead: Number(fields.get('cacheRead') || input),
                cacheWrite: Number(fields.get('cacheWrite') || input),
              }
            : mode === 'free'
              ? 'free'
              : null;
        if (
          await models.change(`/api/models/connections/${connection.id}/pricing`, 'PUT', {
            modelId: model.id,
            pricing,
          })
        )
          back();
      }}
    >
      <Field label={t('settings:models.modelLabel')} hint={connectionName(connection)}>
        <Select
          filter="models"
          options={connection.models.map(({ id, name }) => ({ value: id, label: name }))}
          value={model.id}
          disabled={models.busy || panel.dirty}
          onValueChange={(id) => {
            const next = connection.models.find((item) => item.id === id);
            if (next) setPanel({ ...panel, model: next });
          }}
        />
      </Field>
      <Field label={t('settings:models.pricing')}>
        <Select
          options={[
            { value: 'automatic', label: t('settings:models.pricingAutomatic') },
            { value: 'free', label: t('settings:models.pricingFree') },
            { value: 'custom', label: t('settings:models.pricingCustom') },
          ]}
          value={mode}
          disabled={models.busy}
          onValueChange={(value) => {
            setMode(value);
            setPanel({ ...panel, dirty: true });
          }}
        />
      </Field>
      {mode === 'automatic' ? (
        <p className="model-key-note">
          {saved ? t('settings:models.removeOverrideNote') : tokenPrice(model.pricing)}
        </p>
      ) : mode === 'free' ? (
        <Notice kind="info">{t('settings:models.freePricingNotice')}</Notice>
      ) : (
        <>
          <p className="model-key-note">{t('settings:models.priceCustomNote')}</p>
          <div className="model-price-fields">
            {priceFields.map(([name, label]) => {
              const required = name === 'input' || name === 'output';
              return (
                <Field key={name} label={t(label)}>
                  <Input
                    type="number"
                    name={name}
                    min="0"
                    step="any"
                    required={required}
                    defaultValue={rates?.[name]}
                    disabled={models.busy}
                    onChange={() => setPanel({ ...panel, dirty: true })}
                  />
                </Field>
              );
            })}
          </div>
        </>
      )}
      <DialogActions>
        <Button type="button" variant="secondary" disabled={models.busy} onClick={back}>
          {t('settings:models.cancel')}
        </Button>
        <Button type="submit" disabled={models.busy || !panel.dirty}>
          {t('settings:models.savePricing')}
        </Button>
      </DialogActions>
    </form>
  );
}

const backupLabels = [
  'settings:models.backup',
  'settings:models.secondBackup',
  'settings:models.thirdBackup',
];

function ModelChoices() {
  const { t } = useTranslation('common');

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
    <section className="model-choices" aria-label={t('settings:models.yourModels')}>
      <SettingRow
        label={t('common:chat.title')}
        description={
          chat?.audio
            ? chat.textModelName
              ? t('settings:models.chatWithText', { name: chat.textModelName })
              : t('settings:models.chatNoText')
            : t('settings:models.chat')
        }
      >
        <ModelPicker usage={work?.lanes.chat} />
      </SettingRow>
      {chat &&
        backupLabels.slice(0, Math.min(backups.length + 1, 3)).map((label, index) => {
          const choice = backups[index];
          const name =
            choice && (modelOf(data, choice)?.name ?? i18n.t('settings:models.modelUnavailable'));
          return (
            <SettingRow
              key={label}
              label={t(label)}
              description={
                index
                  ? i18n.t('settings:models.backupTakesOver')
                  : i18n.t('settings:models.chatTakesOver')
              }
            >
              <ModelPicker
                target={backupTarget(data, index)}
                value={
                  !choice
                    ? i18n.t('common:feedback.none')
                    : choice.connectionId === data.selection?.connectionId &&
                        choice.modelId === data.selection.modelId
                      ? t('settings:models.yourChatModel', { name })
                      : name
                }
              />
            </SettingRow>
          );
        })}
      <SettingRow
        label={t('settings:models.schedulesAndTasks')}
        description={
          light ? t('settings:models.lightDescription') : t('settings:models.scheduleDescription')
        }
      >
        <ModelPicker
          target={laneTarget(
            data,
            'schedule',
            work ? sumWorkUsage(work.lanes.schedule, work.lanes.background) : undefined,
          )}
          value={
            light
              ? t('settings:models.lightName', { name: light.name })
              : own
                ? (modelOf(data, own)?.name ?? t('settings:models.modelUnavailable'))
                : t('settings:models.sameAsChat')
          }
        />
      </SettingRow>
    </section>
  );
}

function ModelOverrides() {
  const { t } = useTranslation('common');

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
        <h3 id="model-overrides-heading">{t('settings:models.overridesTitle')}</h3>
      </div>
      {rows.map((row) => (
        <SettingRow
          key={row.id}
          label={row.title}
          description={
            row.kind === 'task'
              ? t('settings:tasks.taskWord')
              : t('settings:schedules.scheduleWord')
          }
        >
          <Button
            type="button"
            variant="ghost"
            aria-label={t('settings:models.openOverride', {
              title: row.title,
              model: modelOf(data, row.model)?.name ?? t('settings:models.modelUnavailable'),
            })}
            onClick={() => openWork(row.kind, row.id, row.botId)}
          >
            {modelOf(data, row.model)?.name ?? t('settings:models.modelUnavailable')}
            <CaretRightIcon size="sm" aria-hidden="true" />
          </Button>
        </SettingRow>
      ))}
    </section>
  );
}

export function ModelSettings() {
  const { t } = useTranslation('common');

  const models = useModels();
  const keyErrorId = useId();
  const [panel, setPanel] = useState<ModelPanel | null>(null);
  const [key, setKey] = useState('');
  const [url, setUrl] = useState('');
  const [settings, setSettings] = useState<KeySettings>(noKeySettings);
  const [providerSearch, setProviderSearch] = useState('');
  const [keyForm, setKeyForm] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [callback, setCallback] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const flow = useModelSignIn(models, () => {
    resetForm(false);
    setPanel(null);
  });
  const keyProvider = panel?.type === 'connect' ? panel.provider : null;
  const busy = models.busy || flow.pending || !!flow.signIn;
  const formDirty = Boolean(
    (panel?.type === 'pricing' && panel.dirty) ||
    key.trim() ||
    (url.trim() && url.trim() !== localServerAddress) ||
    Object.values(settings).some((value) => value.trim()),
  );
  const keyFormatError = keyProvider && key ? modelKeyError(keyProvider, key) : undefined;
  const keySubmissionError = ['/api/models/keys', '/api/models/endpoints'].includes(
    models.errorPath ?? '',
  )
    ? models.error
    : '';
  const keyError = keySubmissionError || keyFormatError;
  const canSaveKey = Boolean(
    keyProvider &&
    !keyFormatError &&
    (!models.workspaces.length || settings.workspaceId.trim()) &&
    (usesServerAddress(keyProvider)
      ? url.trim()
      : key.trim() && keySettingsReady(keyProvider, settings)),
  );
  function resetForm(clearError = true) {
    setKey('');
    setUrl('');
    setSettings(noKeySettings);
    setCallback('');
    models.setWorkspaces([]);
    if (clearError) models.setError('');
  }
  function closePanel() {
    if (busy) return;
    resetForm();
    setPanel(null);
    setDiscard(false);
  }
  async function saveKey() {
    if (!keyProvider || busy) return false;
    if (!canSaveKey) {
      models.setError(keyFormatError || i18n.t('settings:models.completeDetails'));
      return false;
    }
    const saved = await models.change(
      usesServerAddress(keyProvider) ? '/api/models/endpoints' : '/api/models/keys',
      'POST',
      usesServerAddress(keyProvider)
        ? { url: url.trim(), key, provider: keyProvider }
        : keyConnection(keyProvider, key, settings),
    );
    if (saved) {
      resetForm();
      setPanel(null);
    }
    return saved;
  }
  useSettingsDraft('models-connection', {
    changes:
      formDirty && keyProvider
        ? [
            {
              label: t('settings:models.connectionDraftLabel', {
                provider: modelProviderNames[keyProvider],
              }),
              before: t('settings:models.draftNotSaved'),
              after: t('settings:models.draftEntered'),
            },
          ]
        : [],
    busy,
    save: saveKey,
    discard: closePanel,
  });
  useEffect(() => {
    if (!panel) return;
    const frame = requestAnimationFrame(() => {
      const dialog = document.getElementById(`${keyErrorId}-dialog`);
      const target =
        dialog?.querySelector<HTMLElement>('input:not([disabled])') ??
        dialog?.querySelector<HTMLElement>('h2');
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [panel?.type, panel && 'provider' in panel ? panel.provider : null, keyForm, !!flow.signIn]);
  if (!models.data) return models.loading ? <Loading /> : <Notice>{models.error}</Notice>;
  const data = models.data;
  const connections = data.connections.filter(
    (connection) => !modelProviderInfo[connection.provider].speechOnly,
  );
  const providers = modelProviders.filter((provider) =>
    connections.some((connection) => connection.provider === provider),
  );
  const available = connections.some(
    (connection) => connection.status === 'connected' && connection.models.length > 0,
  );
  const listedProviders = modelProviders.filter((provider) =>
    `${modelProviderNames[provider]} ${providerDescription(provider)} ${provider}`
      .toLowerCase()
      .includes(providerSearch.trim().toLowerCase()),
  );
  function startConnection(provider: ModelProvider, connectionId?: string) {
    resetForm();
    setUrl(provider === 'compatible' ? localServerAddress : '');
    setKeyForm(!offersSignIn(provider));
    setPanel({ type: 'connect', provider, connectionId });
  }
  const panelProvider = panel && 'provider' in panel ? panel.provider : null;
  const refreshShown =
    !panel &&
    connections.some(
      (connection) =>
        models.errorPath === `/api/models/connections/${connection.id}/refresh` &&
        connection.issue?.reason === models.error,
    );
  return (
    <div className="model-settings">
      {available && <ModelChoices />}
      {available && <ModelOverrides />}
      <div className="model-section-heading">
        <h3>{t('settings:models.providers')}</h3>
        <Button
          ref={addButton}
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            setProviderSearch('');
            setPanel({ type: 'providers' });
            models.setError('');
          }}
        >
          {t('settings:models.add')}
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
                    : t('settings:models.nConnections', { count: accounts.length })}
                </span>
                {reasons.map(({ id, account, reason }) => {
                  const failure = describeModelFailure(reason, (key, params) =>
                    t(key, params ?? {}),
                  );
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
                {attention ? t('settings:models.needsAttention') : t('settings:models.connected')}
              </span>
              <ActionMenu
                label={t('settings:models.manageProvider', {
                  provider: modelProviderNames[provider],
                })}
                trigger={
                  <Button
                    type="button"
                    variant="ghost"
                    square
                    title={i18n.t('settings:models.manage')}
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
                          ? i18n.t('common:failure.reconnect')
                          : usesServerAddress(connection.provider)
                            ? i18n.t('settings:models.addServer')
                            : i18n.t('settings:models.addKey'),
                      run: () =>
                        startConnection(
                          connection.provider,
                          connection.method !== 'api_key' ? connection.id : undefined,
                        ),
                    });
                  if (
                    connection.status === 'connected' ||
                    connection.status === 'loading' ||
                    (connection.managed && connection.status === 'reconnect')
                  )
                    actions.push({
                      label:
                        connection.status === 'connected'
                          ? i18n.t('settings:models.reloadModels')
                          : connection.status === 'loading'
                            ? i18n.t('settings:models.loadModels')
                            : i18n.t('common:tryAgain'),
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
                      label: i18n.t('settings:models.pricing'),
                      run: () => {
                        const selected =
                          data.selection?.connectionId === connection.id
                            ? connection.models.find((item) => item.id === data.selection?.modelId)
                            : undefined;
                        setPanel({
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
                          label: i18n.t('common:remove'),
                          note: t('settings:models.deleteServerSetting', {
                            setting: serverSetting(connection.provider),
                          }),
                          disabled: true,
                        }
                      : {
                          label: i18n.t('common:remove'),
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
        <p className="model-empty-state">{t('settings:models.noProviders')}</p>
      )}
      {!panel && models.error && !refreshShown && <Notice>{models.error}</Notice>}
      <Dialog
        open={!!panel}
        onOpenChange={(open) => {
          if (open || busy) return;
          if (formDirty) setDiscard(true);
          else closePanel();
        }}
      >
        <DialogContent
          id={`${keyErrorId}-dialog`}
          className={`model-connection-dialog${panel?.type === 'providers' ? ' model-provider-dialog' : ''}`}
          finalFocus={() => (trigger.current?.isConnected ? trigger.current : false)}
        >
          <DialogTitle tabIndex={-1} className="model-dialog-title">
            {panelProvider && <ModelProviderLogo provider={panelProvider} size="lg" />}
            {panel?.type === 'providers'
              ? t('settings:models.addProvider')
              : panel?.type === 'connect'
                ? t('settings:models.connectProvider', {
                    provider: modelProviderNames[panel.provider],
                  })
                : panel?.type === 'pricing'
                  ? t('settings:models.modelPricing')
                  : panelProvider
                    ? modelProviderNames[panelProvider]
                    : t('settings:models.providers')}
          </DialogTitle>
          {panel?.type === 'providers' && (
            <>
              <SearchField
                placeholder={t('settings:models.searchProviders')}
                aria-label={t('settings:models.searchProviders')}
                value={providerSearch}
                onChange={(event) => setProviderSearch(event.target.value)}
                onClear={() => setProviderSearch('')}
              />
              <div
                className="model-provider-options"
                aria-label={t('settings:models.modelProviders')}
              >
                {listedProviders.map((provider) => (
                  <button
                    type="button"
                    className="model-provider-option"
                    key={provider}
                    onClick={() => startConnection(provider)}
                  >
                    <ModelProviderLogo provider={provider} size="md" />
                    <span>
                      <strong>{modelProviderNames[provider]}</strong>
                      <span>{providerDescription(provider)}</span>
                    </span>
                    <PlusIcon />
                  </button>
                ))}
                {!listedProviders.length && (
                  <p className="model-empty" role="status">
                    {t('settings:models.noMatchingProviders')}
                  </p>
                )}
              </div>
            </>
          )}
          {panel?.type === 'pricing' && (
            <ModelPricingForm
              key={panel.model.id}
              panel={panel}
              setPanel={setPanel}
              models={models}
            />
          )}
          {panel?.type === 'connect' && !flow.signIn && (
            <>
              {!keyForm && offersSignIn(panel.provider) ? (
                <div className="model-connect-methods">
                  <p>{providerDescription(panel.provider)}</p>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void flow.connect(panel.provider as SignInModelProvider, panel.connectionId)
                    }
                  >
                    {panel.connectionId
                      ? t('common:failure.reconnect')
                      : panel.provider === 'openai'
                        ? t('common:onboarding.brain.signInChatgpt')
                        : panel.provider === 'anthropic'
                          ? t('common:onboarding.brain.signInClaude')
                          : t('common:voiceConnections.signInOpenrouter')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setKeyForm(true)}
                  >
                    <KeyIcon />
                    {t('settings:models.useApiKey')}
                  </Button>
                </div>
              ) : (
                <form
                  className="model-key-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveKey();
                  }}
                >
                  {usesServerAddress(panel.provider) && (
                    <Field label={t('common:onboarding.brain.serverAddress')}>
                      <Input
                        inputMode="url"
                        value={url}
                        required
                        maxLength={2000}
                        placeholder={
                          panel.provider === 'bifrost'
                            ? 'http://localhost:8080'
                            : localServerAddress
                        }
                        autoComplete="off"
                        spellCheck={false}
                        autoFocus
                        disabled={busy}
                        onChange={(event) => setUrl(event.target.value)}
                      />
                    </Field>
                  )}
                  <CloudKeyFields
                    provider={panel.provider}
                    value={settings}
                    workspaces={models.workspaces}
                    showWorkspace={Boolean(keySubmissionError)}
                    onChange={(next) => {
                      setSettings(next);
                      models.setError('');
                    }}
                    disabled={busy}
                  />
                  <Field
                    label={
                      usesServerAddress(panel.provider)
                        ? t('settings:models.apiKeyOptional')
                        : t('settings:models.apiKey')
                    }
                  >
                    <Input
                      type="password"
                      value={key}
                      required={!usesServerAddress(panel.provider)}
                      minLength={usesServerAddress(panel.provider) ? undefined : 8}
                      maxLength={32000}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={busy}
                      aria-invalid={!!keyError}
                      aria-describedby={keyError ? keyErrorId : undefined}
                      onChange={(event) => {
                        setKey(event.target.value);
                        setSettings((current) => ({ ...current, workspaceId: '' }));
                        models.setWorkspaces([]);
                        models.setError('');
                      }}
                    />
                  </Field>
                  {keyError && (
                    <div id={keyErrorId}>
                      <Notice>{keyError}</Notice>
                    </div>
                  )}
                  {!usesServerAddress(panel.provider) && <ModelKeyHelp provider={panel.provider} />}
                  {usesServerAddress(panel.provider) && (
                    <p className="model-key-note">{t('settings:models.trustModelNote')}</p>
                  )}
                  <DialogActions>
                    <Button type="button" variant="ghost" disabled={busy} onClick={closePanel}>
                      {t('settings:models.cancel')}
                    </Button>
                    <Button type="submit" disabled={busy || !canSaveKey}>
                      {models.busy
                        ? t('common:saving')
                        : modelProviderInfo[panel.provider].catalog === 'bundled'
                          ? t('common:onboarding.brain.saveKey')
                          : t('common:voiceConnections.connect')}
                    </Button>
                  </DialogActions>
                </form>
              )}
            </>
          )}
          {flow.signIn && (
            <div className="model-sign-in">
              <p>
                {flow.signIn.url
                  ? t('settings:models.finishSignInBrowser')
                  : t('common:onboarding.brain.waitingClaudeCode')}
              </p>
              <div className="model-service-actions">
                {flow.signIn.url && (
                  <Button type="button" variant="secondary" onClick={flow.reopen}>
                    {t('settings:models.openSignIn')}
                    <ArrowSquareOutIcon />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  disabled={flow.pending || models.busy}
                  onClick={() =>
                    void flow.cancel().then((done) => {
                      if (done) setCallback('');
                    })
                  }
                >
                  {t('common:voiceConnections.cancelSignIn')}
                </Button>
              </div>
              {flow.signIn.url && flow.signIn.provider !== 'anthropic' && (
                <details className="model-details">
                  <summary>{t('settings:models.browserNotReturned')}</summary>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void flow.complete(callback);
                    }}
                  >
                    <Field label={t('common:voiceConnections.callbackLabel')}>
                      <Input
                        value={callback}
                        autoComplete="off"
                        disabled={models.busy}
                        onChange={(event) => setCallback(event.target.value)}
                        required
                        type="url"
                      />
                    </Field>
                    <Button type="submit" disabled={models.busy || !callback.trim()}>
                      {t('settings:models.completeSignIn')}
                    </Button>
                  </form>
                </details>
              )}
            </div>
          )}
          {models.error && !(panel?.type === 'connect' && keyForm && !flow.signIn && keyError) && (
            <Notice>{models.error}</Notice>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <DialogContent aria-describedby={`${keyErrorId}-discard`} className="model-discard-dialog">
          <DialogTitle>
            {panel?.type === 'pricing'
              ? t('settings:models.discardPricing')
              : t('settings:models.discardDetails')}
          </DialogTitle>
          <p id={`${keyErrorId}-discard`} className="model-intro">
            {t('settings:models.unsavedDetails')}
          </p>
          <DialogActions>
            <Button type="button" variant="secondary" onClick={() => setDiscard(false)}>
              {t('settings:dialog.keepEditing')}
            </Button>
            <Button type="button" onClick={closePanel}>
              {t('settings:dialog.discard')}
            </Button>
          </DialogActions>
        </DialogContent>
      </AlertDialog>
    </div>
  );
}

export interface ModelTarget {
  title: string;
  value: ModelRoute | null;
  defaults: Array<{ value: 'light' | null; label: string; model: ModelSelection | null }>;
  usage?: WorkUsage;
  save(value: ModelRoute | null): Promise<true | string>;
}

function tokenPrice(pricing: ModelChoice['pricing']) {
  return pricing === 'variable'
    ? i18n.t('settings:models.priceVaries')
    : !pricing
      ? i18n.t('settings:models.priceUnavailable')
      : pricing.input === 0 && pricing.output === 0 && !pricing.cacheRead && !pricing.cacheWrite
        ? i18n.t('settings:models.freeTokens')
        : i18n.t('settings:models.pricePerMillion', {
            input: modelPrice.format(pricing.input),
            output: modelPrice.format(pricing.output),
          });
}

export function workPrice(usage: WorkUsage | undefined, model: ModelChoice | undefined) {
  const spent = usage ? usage.agentUsd + usage.otherUsd : 0;
  if (!usage || spent <= 0 || !model) return null;
  if (canReuseWorkCost(usage, model.id, model.pricing)) return money(spent);
  const value = repriceUsd(usage, model.pricing, model.audio);
  return value === null
    ? i18n.t('settings:models.noPrice')
    : i18n.t('settings:models.approxPrice', { amount: money(value) });
}

type ModelInfo = {
  price?: string | null;
  priceNote?: string;
  capabilities: string[];
  notes: string[];
};

const narrowPicker = '(max-width: 720px), (hover: none)';
const pickerWidth = 320;
const detailsRoom = 252;

function useNarrowPicker() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(narrowPicker).matches);
  useEffect(() => {
    const query = window.matchMedia(narrowPicker);
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

function modelNotes(source: ModelConnection, item: ModelChoice) {
  return [
    source.provider === 'google' &&
      (item.id === 'gemini-4-carbon' || item.id === 'gemini-4-neon') &&
      i18n.t('settings:models.requiresPaidApi'),
    source.provider === 'google' &&
      item.id === 'gemini-4-hydrogen' &&
      i18n.t('settings:models.limitedFreeAvailable'),
    source.provider === 'google' &&
      item.id === 'gemini-3.8-flash' &&
      i18n.t('settings:models.lowerCostLimited'),
    item.audio &&
      (item.textModelName
        ? i18n.t('settings:models.textSupport', { name: item.textModelName })
        : i18n.t('settings:models.textModelUnavailable')),
  ].filter((note): note is string => Boolean(note));
}

function modelCapabilities(item: ModelChoice) {
  return [
    item.images && { label: i18n.t('settings:models.readsImages'), icon: <EyeIcon size="sm" /> },
    item.audio && {
      label: i18n.t('settings:models.audioInput'),
      icon: <MicrophoneIcon size="sm" />,
    },
    item.efforts.some((effort) => effort !== 'off') && {
      label: i18n.t('settings:models.extraThinking'),
      icon: <BrainIcon size="sm" />,
    },
  ].filter((capability) => !!capability);
}

export function ModelPicker({
  surface = 'settings',
  label,
  target,
  usage: chatUsage,
  appearance = 'button',
  value,
}: {
  surface?: 'settings' | 'onboarding';
  label?: string;
  target?: ModelTarget;
  usage?: WorkUsage;
  appearance?: 'button' | 'quiet';
  value?: string;
}) {
  const { t } = useTranslation('common');

  const models = useModels();
  const narrowScreen = useNarrowPicker();
  const [cramped, setCramped] = useState(false);
  const narrow = narrowScreen || cramped;
  const [saving, setSaving] = useState(false);
  const [targetError, setTargetError] = useState('');
  const busy = models.busy || saving;
  const usage = target ? target.usage : chatUsage;
  const pricedUsage = Boolean(usage && usage.agentUsd + usage.otherUsd > 0);
  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const [search, setSearch] = useState('');
  const [highlighted, setHighlighted] = useState<string>();
  const [panel, setPanel] = useState<{ top: number; side: 'left' | 'right' } | null>(null);
  const [scrolled, setScrolled] = useState(0);
  const [height, setHeight] = useState(300);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const selected = target
    ? target.value && target.value !== 'light'
      ? target.value
      : (target.defaults.find((item) => item.value === target.value)?.model ?? undefined)
    : models.data?.selection;
  const connection = models.data?.connections.find((item) => item.id === selected?.connectionId);
  const model = connection?.models.find((item) => item.id === selected?.modelId);
  const sourceDescription = connection
    ? [...new Set([modelProviderNames[connection.provider], connectionName(connection)])].join(
        ' · ',
      )
    : '';
  const connections = (models.data?.connections ?? []).filter(
    (source) => source.status === 'connected',
  );
  const available = connections.flatMap((source) =>
    source.models
      .filter((item) => !target || !item.audio)
      .map((item) => ({
        source,
        item,
        recommended: item.id === recommendedModel(source)?.id,
        key: `${source.id}:${item.id}`,
      })),
  );
  const current = useRef(available);
  current.current = available;
  const canChoose = available.length > 0;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const choices = available
    .filter(({ source, item }) =>
      words.every((word) =>
        `${item.name} ${item.id} ${source.label} ${source.keyEnding ?? ''} ${modelProviderNames[source.provider]} ${modelSource(source)}`
          .toLowerCase()
          .includes(word),
      ),
    )
    .sort(
      (a, b) =>
        Number(b.recommended) - Number(a.recommended) || a.item.name.localeCompare(b.item.name),
    );
  const groups = connections
    .map((source) => ({
      source,
      choices: choices.filter((choice) => choice.source.id === source.id),
    }))
    .filter((group) => group.choices.length);
  const enabled = groups
    .flatMap((group) => group.choices)
    .filter(({ item }) => !item.audio || item.textModelName);
  const leading =
    target && !words.length
      ? target.defaults.map((item) => ({ ...item, key: item.value ?? 'same' }))
      : [];
  const enabledKeys = [...leading.map(({ key }) => key), ...enabled.map(({ key }) => key)];
  const selectedKey = target
    ? target.value === 'light'
      ? 'light'
      : target.value
        ? `${target.value.connectionId}:${target.value.modelId}`
        : 'same'
    : selected
      ? `${selected.connectionId}:${selected.modelId}`
      : '';
  const describe = (choice: ModelSelection | null) => {
    const source = models.data?.connections.find((item) => item.id === choice?.connectionId);
    return {
      source,
      model: source?.models.find((item) => item.id === choice?.modelId),
    };
  };
  const info = new Map<string, ModelInfo>();
  for (const item of leading) {
    const { model: chosen } = describe(item.model);
    info.set(item.key, {
      price: workPrice(usage, chosen),
      priceNote: t('settings:models.priceWorkLast30'),
      capabilities: chosen ? modelCapabilities(chosen).map((capability) => capability.label) : [],
      notes: [],
    });
  }
  for (const { source, item, key } of choices)
    info.set(key, {
      price: pricedUsage
        ? workPrice(usage, item)
        : target || item.ownerPricing || listsPrices(source.provider)
          ? tokenPrice(item.pricing)
          : null,
      priceNote: pricedUsage
        ? t('settings:models.priceWorkLast30')
        : item.ownerPricing
          ? t('settings:models.priceOwnUsd')
          : listsPrices(source.provider)
            ? t('settings:models.priceRouterUsd')
            : t('settings:models.pricePerMillionUsd'),
      capabilities: modelCapabilities(item).map((capability) => capability.label),
      notes: modelNotes(source, item),
    });
  const shownKey = highlighted ?? '';
  const found = !narrow && open ? info.get(shownKey) : undefined;
  const shownInfo =
    found && (found.price || found.capabilities.length || found.notes.length) ? found : undefined;
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [search, open]);
  const hasInfo = Boolean(shownInfo);
  useLayoutEffect(() => {
    const place = () => {
      if (!hasInfo || !popup.current || !results.current) return null;
      const row = popup.current.querySelector(`[data-model-key="${CSS.escape(shownKey)}"]`);
      if (!row) return null;
      const box = popup.current.getBoundingClientRect();
      const rowBox = row.getBoundingClientRect();
      const list = results.current.getBoundingClientRect();
      if (rowBox.bottom <= list.top || rowBox.top >= list.bottom) return null;
      const panelHeight = panelRef.current?.offsetHeight ?? 0;
      const width = (panelRef.current?.offsetWidth ?? 248) + 20;
      return {
        top: Math.round(
          Math.max(
            0,
            Math.min(rowBox.top - box.top - 8, window.innerHeight - box.top - panelHeight - 12),
          ),
        ),
        side:
          box.left >= width || window.innerWidth - box.right < width
            ? ('left' as const)
            : ('right' as const),
      };
    };
    const next = place();
    setPanel((last) => (last?.top === next?.top && last?.side === next?.side ? last : next));
  }, [hasInfo, shownKey, scrolled, search, open]);
  async function choose(key: string) {
    if (busy) return;
    if (target) {
      const fixed = target.defaults.find((item) => (item.value ?? 'same') === key);
      const choice = current.current.find((value) => value.key === key);
      if (!fixed && !choice) return;
      setSaving(true);
      setTargetError('');
      const saved = await target
        .save(fixed ? fixed.value : modelSelection(choice!.source, choice!.item.id))
        .finally(() => setSaving(false));
      if (saved === true) setOpen(false);
      else setTargetError(saved);
      return;
    }
    const choice = current.current.find((value) => value.key === key);
    if (!choice || (choice.item.audio && !choice.item.textModelName)) return;
    const capture = analyticsForCurrentSession();
    if (
      await models.change(
        '/api/models/selection',
        'PUT',
        modelSelection(choice.source, choice.item.id),
      )
    ) {
      capture('model_selected', {
        provider: choice.source.provider in modelProviderNames ? choice.source.provider : 'other',
        entry: surface,
        recommended: choice.recommended,
        source: 'picker',
      });
      setOpen(false);
    } else capture('ui_error', { area: 'models', action: 'save' });
  }
  let optionIndex = 0;
  const changeOpen = (value: boolean) => {
    if (!busy) setOpen(value);
  };
  const openPicker = () => {
    if (open) return changeOpen(false);
    const anchor = trigger.current?.getBoundingClientRect();
    const right = Math.min(window.innerWidth - 12, Math.max(anchor?.right ?? 0, pickerWidth + 12));
    setCramped(right - pickerWidth < detailsRoom && window.innerWidth - right < detailsRoom);
    setTargetError('');
    setSearch('');
    setHighlighted(undefined);
    models.setError('');
    setHeight(
      Math.min(
        420,
        Math.max(
          156,
          (available.length + (target?.defaults.length ?? 0)) * 38 + connections.length * 38 + 12,
        ),
      ),
    );
    canChoose ? setOpen(true) : setManage(true);
  };
  const shown = value ?? model?.name;
  const modelLabel = shown
    ? [shown, model && shown !== model.name ? model.name : undefined, sourceDescription]
        .filter(Boolean)
        .join(', ')
    : t('settings:models.notAvailable');
  const title = target?.title ?? t('settings:models.chooseAModel');
  const hint = target
    ? t('settings:models.appliesNextRun')
    : t('settings:models.appliesNextMessage');
  const triggerLabel = [
    label && label !== model?.name ? label : undefined,
    target || shown
      ? `${target?.title ?? t('settings:models.chooseModelTitle')}: ${modelLabel}`
      : canChoose
        ? t('settings:models.chooseAModel')
        : t('settings:models.connectAModel'),
  ]
    .filter(Boolean)
    .join(', ');
  const triggerTitle = model
    ? `${model.name} · ${sourceDescription}${model.audio ? ` · ${model.textModelName ? t('settings:models.textSupport', { name: model.textModelName }) : t('settings:models.textModelUnavailable')}` : ''}`
    : undefined;
  const picker = (
    <Autocomplete.Root
      inline
      open={open}
      filter={null}
      value={search}
      onValueChange={setSearch}
      onItemHighlighted={(key) => setHighlighted(typeof key === 'string' ? key : undefined)}
    >
      <Autocomplete.Input
        ref={searchInput}
        render={
          <SearchField variant={narrow ? undefined : 'ghost'} onClear={() => setSearch('')} />
        }
        placeholder={t('settings:models.searchModels')}
        aria-label={t('settings:models.searchModels')}
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            event.nativeEvent.isComposing ||
            event.currentTarget.hasAttribute('aria-activedescendant')
          )
            return;
          event.preventDefault();
          event.preventBaseUIHandler();
          const key = enabledKeys.includes(selectedKey) ? selectedKey : enabledKeys[0];
          if (key) void choose(key);
        }}
      />
      <div
        ref={results}
        className="model-options"
        aria-busy={busy}
        style={{ '--model-results-height': `${height}px` } as CSSProperties}
        onScroll={() => {
          if (hasInfo) setScrolled((count) => count + 1);
        }}
      >
        {(!!leading.length || !!groups.length) && (
          <Autocomplete.List aria-label={t('settings:models.availableModels')}>
            {!!leading.length && (
              <Autocomplete.Group
                className="model-option-group"
                aria-label={t('settings:models.defaultsGroup')}
              >
                {leading.map((item) => {
                  const { source, model: chosen } = describe(item.model);
                  const price = workPrice(usage, chosen);
                  return (
                    <Autocomplete.Item
                      key={item.key}
                      value={item.key}
                      index={optionIndex++}
                      nativeButton
                      render={<button type="button" />}
                      aria-selected={selectedKey === item.key}
                      data-model-key={item.key}
                      className="model-option model-option-default"
                      disabled={busy}
                      onClick={() => void choose(item.key)}
                    >
                      <span className="model-option-copy">
                        <span className="model-option-heading">
                          <strong>{item.label}</strong>
                        </span>
                        <span className="model-option-detail model-option-default-detail">
                          {chosen && source
                            ? `${chosen.name} · ${modelProviderNames[source.provider]}`
                            : i18n.t('settings:models.noModelAvailable')}
                        </span>
                      </span>
                      <span className="model-option-capabilities" />
                      {price && (
                        <span
                          className="model-option-price"
                          aria-label={t('settings:models.priceOver30', { price })}
                        >
                          {price}
                        </span>
                      )}
                      <span className="model-option-status" aria-hidden="true">
                        {selectedKey === item.key && <CheckIcon />}
                      </span>
                    </Autocomplete.Item>
                  );
                })}
              </Autocomplete.Group>
            )}
            {groups.map(({ source, choices: group }) => (
              <Autocomplete.Group key={source.id} className="model-option-group">
                <Autocomplete.GroupLabel className="model-option-group-heading">
                  <ModelProviderLogo provider={source.provider} />
                  <strong>{modelProviderNames[source.provider]}</strong>
                  <span>{connectionName(source, true)}</span>
                </Autocomplete.GroupLabel>
                {group.map(({ item, key, recommended }) => {
                  const price = info.get(key)?.price;
                  return (
                    <Autocomplete.Item
                      key={key}
                      value={key}
                      index={optionIndex++}
                      nativeButton
                      render={<button type="button" />}
                      aria-selected={selectedKey === key}
                      data-model-key={key}
                      className="model-option"
                      disabled={busy || (item.audio && !item.textModelName)}
                      onClick={() => void choose(key)}
                    >
                      <span className="model-option-copy">
                        <span className="model-option-heading">
                          <strong>{item.name}</strong>
                          {recommended && (
                            <span className="model-option-recommended">
                              {i18n.t('settings:models.recommended')}
                            </span>
                          )}
                        </span>
                        {modelNotes(source, item).map((note) => (
                          <span key={note} className="model-option-detail">
                            {note}
                          </span>
                        ))}
                      </span>
                      <span className="model-option-capabilities">
                        {modelCapabilities(item).map((capability) => (
                          <Tooltip key={capability.label} content={capability.label}>
                            <span role="img" aria-label={capability.label}>
                              {capability.icon}
                            </span>
                          </Tooltip>
                        ))}
                      </span>
                      {price && (
                        <span
                          className="model-option-price"
                          aria-label={
                            pricedUsage
                              ? t('settings:models.priceOver30', { price })
                              : t('settings:models.priceTokensUsd', { price })
                          }
                        >
                          {price}
                        </span>
                      )}
                      <span className="model-option-status" aria-hidden="true">
                        {selectedKey === key && <CheckIcon />}
                      </span>
                    </Autocomplete.Item>
                  );
                })}
              </Autocomplete.Group>
            ))}
          </Autocomplete.List>
        )}
        {!choices.length && (
          <div className="model-picker-empty" role="status">
            <span>{t('settings:models.noMatchingModels')}</span>
          </div>
        )}
      </div>
    </Autocomplete.Root>
  );
  const footer = (
    <>
      {narrow ? (
        <div className="model-picker-footer">
          <span role="status">
            {t('settings:models.modelsCount', { count: choices.length })}
            {pricedUsage
              ? t('settings:models.pricesWorkLast30')
              : target
                ? t('settings:models.pricesPerMillionNote')
                : connections.some((source) => listsPrices(source.provider))
                  ? t('settings:models.pricesRouterNote')
                  : ''}
          </span>
        </div>
      ) : (
        <span role="status" className="sr-only">
          {t('settings:models.modelsCount', { count: choices.length })}. {hint}
        </span>
      )}
      {(targetError || models.error) && <Notice>{targetError || models.error}</Notice>}
    </>
  );
  return (
    <div className="model-picker">
      <Button
        ref={trigger}
        type="button"
        variant={label && appearance !== 'quiet' ? 'secondary' : 'ghost'}
        className="model-picker-trigger"
        disabled={models.loading}
        onClick={openPicker}
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={triggerTitle}
      >
        {label ?? (
          <>
            <span className="model-picker-name">
              {value ??
                model?.name ??
                (canChoose
                  ? t('settings:models.chooseAModel')
                  : t('settings:models.connectAModel'))}
            </span>
            {model || value ? <CaretDownIcon size="xs" /> : <PlusIcon />}
          </>
        )}
      </Button>
      {surface === 'settings' &&
        model &&
        connection?.status === 'reconnect' &&
        window.location.pathname !== '/settings/models' && (
          <a className="model-needs-reconnect" href="/settings/models">
            {t('settings:models.reconnectIn', { page: t('settings:sections.models') })}
          </a>
        )}
      {narrow ? (
        <Dialog open={open} onOpenChange={changeOpen}>
          <DialogContent
            bare
            className="model-picker-dialog"
            initialFocus={searchInput}
            finalFocus={() => (manage ? false : (trigger.current ?? false))}
          >
            <DialogTitle>{title}</DialogTitle>
            <p className="field-hint">{hint}</p>
            {picker}
            {footer}
          </DialogContent>
        </Dialog>
      ) : (
        <Popover.Root
          open={open}
          onOpenChangeComplete={(value) => {
            if (value) setScrolled((count) => count + 1);
          }}
          onOpenChange={(value, details) => {
            if (
              !value &&
              details.reason === 'outside-press' &&
              trigger.current?.contains(details.event.target as Node)
            )
              return;
            changeOpen(value);
          }}
        >
          <Popover.Portal>
            <Popover.Positioner
              anchor={trigger}
              side="bottom"
              align="end"
              sideOffset={6}
              collisionPadding={12}
              collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
            >
              <Popover.Popup
                ref={popup}
                className="menu model-picker-popup"
                aria-label={title}
                initialFocus={searchInput}
                finalFocus={() => (manage ? false : (trigger.current ?? false))}
              >
                {picker}
                {footer}
                {shownInfo && (
                  <aside
                    ref={panelRef}
                    className="menu model-info"
                    data-side={panel?.side ?? 'left'}
                    style={{ top: panel?.top ?? 0, visibility: panel ? undefined : 'hidden' }}
                    aria-hidden="true"
                  >
                    {shownInfo.price && (
                      <div className="model-info-price">
                        <span>{shownInfo.price}</span>
                        <small>{shownInfo.priceNote}</small>
                      </div>
                    )}
                    {!!shownInfo.capabilities.length && (
                      <ul>
                        {shownInfo.capabilities.map((capability) => (
                          <li key={capability}>{capability}</li>
                        ))}
                      </ul>
                    )}
                    {shownInfo.notes.map((note) => (
                      <p key={note}>{note}</p>
                    ))}
                  </aside>
                )}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
      <Dialog open={manage} onOpenChange={setManage}>
        <DialogContent
          className="model-settings-dialog"
          finalFocus={() => trigger.current ?? false}
        >
          <DialogTitle>{t('settings:sections.models')}</DialogTitle>
          <ModelSettings />
        </DialogContent>
      </Dialog>
    </div>
  );
}
