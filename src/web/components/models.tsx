import i18n from '../lib/i18n';
import { useContext, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { IcuTrans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Autocomplete } from '@base-ui/react/autocomplete';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  ExternalLink,
  FileAudio,
  FileImage,
  KeyRound,
  Plus,
  SlidersHorizontal,
} from '../ui/icons';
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
import { appPages } from '../../shared/app-links';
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
import { SearchPicker } from '../ui/search-picker';
import { SettingRow } from '../ui/setting-row';
import { openWork } from '../lib/open-work';
import { ChatBots } from '../lib/bots';
import { ActionMenu, ActionMenuItem } from '../ui/action-menu';
import { Tooltip } from '../ui/tooltip';
import { useSettingsDraft } from './settings-drafts';
import { desktopRuntimeAvailable } from '../lib/desktop';
import {
  AlertDialog,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Field,
  Input,
  Loading,
  Notice,
  SearchField,
} from '../ui/ui';
import Select from '../ui/select';
import './models.css';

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
  size = 16,
}: {
  provider: ModelProvider;
  size?: number;
}) {
  return (
    <span
      className="model-provider-logo"
      style={{
        width: size,
        height: size,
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
  const { t } = useTranslation('settings');
  const info = modelProviderInfo[provider];
  return (
    <>
      <p className={className}>
        <a href={`https://${info.keyUrl}`} target="_blank" rel="noreferrer">
          {t('models.getApiKey')}
        </a>
        {info.catalog === 'bundled' && ` ${t('models.accessChecked')}`}
      </p>
      {provider === 'google' && (
        <p className={className}>
          <IcuTrans
            i18nKey="models.googlePricing"
            t={t}
            defaultTranslation="Gemini 4 Hydrogen and Gemini 3.8 Flash include <0>limited free access</0> (with <1>different data-use terms</1>). Gemini 4 Carbon and Neon require paid API access. Google sign-in and AI app plans are separate from API access."
            content={[
              {
                type: 'a',
                props: {
                  href: 'https://ai.google.dev/gemini-api/docs/pricing',
                  target: '_blank',
                  rel: 'noreferrer',
                },
              },
              {
                type: 'a',
                props: {
                  href: 'https://ai.google.dev/gemini-api/terms',
                  target: '_blank',
                  rel: 'noreferrer',
                },
              },
            ]}
          />
        </p>
      )}
      {provider === 'cloudflare-workers-ai' && (
        <p className={className}>
          <IcuTrans
            i18nKey="models.workersToken"
            t={t}
            defaultTranslation="Use a token with Workers AI Read and Edit permissions. <0>Token setup</0>"
            content={[
              {
                type: 'a',
                props: {
                  href: 'https://developers.cloudflare.com/workers-ai/get-started/rest-api/',
                  target: '_blank',
                  rel: 'noreferrer',
                },
              },
            ]}
          />
        </p>
      )}
      {provider === 'cloudflare-ai-gateway' && (
        <p className={className}>
          <IcuTrans
            i18nKey="models.gatewayToken"
            t={t}
            defaultTranslation="Use a token with AI Gateway Read and Run permissions. Add Read to tokens created from the gateway. <0>Token setup</0>"
            content={[
              {
                type: 'a',
                props: {
                  href: 'https://developers.cloudflare.com/ai-gateway/configuration/authentication/',
                  target: '_blank',
                  rel: 'noreferrer',
                },
              },
            ]}
          />
        </p>
      )}
    </>
  );
}

function providerDescription(provider: ModelProvider, t: TFunction<'settings'>) {
  switch (provider) {
    case 'openai':
      return t('models.descOpenai');
    case 'anthropic':
      return offersSignIn('anthropic')
        ? t('models.descAnthropicSignedIn')
        : t('models.descAnthropic');
    case 'google':
      return t('models.descGemini');
    case 'openrouter':
      return t('models.descOpenrouter');
    case 'amazon-bedrock':
      return t('models.descBedrock');
    case 'google-vertex':
      return t('models.descVertex');
    case 'azure':
      return t('models.descAzure');
    case 'cloudflare-workers-ai':
      return t('models.descCloudflareWorkers');
    case 'cloudflare-ai-gateway':
      return t('models.descCloudflareGateway');
    case 'compatible':
      return t('models.descCompatible');
    case 'bifrost':
      return t('models.descBifrost');
    default:
      return t('models.descByKey', { provider: modelProviderNames[provider] });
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
  const { t } = useTranslation('settings');
  const [workspaceFallback, setWorkspaceFallback] = useState(false);
  useEffect(() => setWorkspaceFallback(false), [provider]);
  useEffect(() => {
    if (showWorkspace) setWorkspaceFallback(true);
  }, [showWorkspace, provider]);
  if (provider === 'openai')
    return (
      <Field label={t('models.apiRegionLabel')} hint={t('models.apiRegionHint')}>
        <Select
          className="input"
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
          <Field label={t('models.workspaceLabel')} hint={t('models.workspaceHint')}>
            <Select
              className="input"
              options={workspaces.map((workspace) => ({
                value: workspace.id,
                label: workspace.name,
              }))}
              value={
                workspaces.some((item) => item.id === value.workspaceId) ? value.workspaceId : ''
              }
              placeholder={t('models.workspacePlaceholder')}
              disabled={disabled}
              onValueChange={(workspaceId) => onChange({ ...value, workspaceId })}
            />
          </Field>
        )}
        <details className="model-details">
          <summary>{t('models.manualWorkspace')}</summary>
          <Field label={t('models.workspaceIdLabel')} hint={t('models.workspaceIdHint')}>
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
      <Field label={t('models.regionLabel')}>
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
        <Field label={t('models.accountIdLabel')}>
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
          <Field label={t('models.gatewayIdLabel')}>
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
  const { t } = useTranslation('settings');
  const catalog = usePageData<{ models: { id: string; name: string }[] }>('/api/models/azure');
  const models = catalog.data?.models ?? [];
  return (
    <>
      <Field label={t('models.endpointLabel')}>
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
      <Field label={t('models.deploymentLabel')}>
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
      <Field label={t('models.modelLabel')}>
        <Select
          className="input"
          options={models.map((model) => ({ value: model.id, label: model.name }))}
          value={value.model}
          placeholder={catalog.error ? t('models.modelsCouldNotLoad') : t('models.chooseModelRuns')}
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
  ['input', 'priceInput'],
  ['output', 'priceOutput'],
  ['cacheRead', 'priceCacheRead'],
  ['cacheWrite', 'priceCacheWrite'],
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
  const { t } = useTranslation('settings');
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
      <Field label={t('models.modelLabel')} hint={connectionName(connection)}>
        <Select
          className="input"
          options={connection.models.map(({ id, name }) => ({ value: id, label: name }))}
          value={model.id}
          disabled={models.busy || panel.dirty}
          onValueChange={(id) => {
            const next = connection.models.find((item) => item.id === id);
            if (next) setPanel({ ...panel, model: next });
          }}
        />
      </Field>
      <Field label={t('models.pricing')}>
        <Select
          className="input"
          options={[
            { value: 'automatic', label: t('models.pricingAutomatic') },
            { value: 'free', label: t('models.pricingFree') },
            { value: 'custom', label: t('models.pricingCustom') },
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
          {saved ? t('models.removeOverrideNote') : tokenPrice(model.pricing)}
        </p>
      ) : mode === 'free' ? (
        <Notice kind="info">{t('models.freePricingNotice')}</Notice>
      ) : (
        <>
          <p className="model-key-note">{t('models.priceCustomNote')}</p>
          <div className="model-price-fields">
            {priceFields.map(([name, label]) => {
              const required = name === 'input' || name === 'output';
              return (
                <Field key={name} label={t(`models.${label}`)}>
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
      <div className="model-dialog-actions">
        <Button type="button" variant="secondary" disabled={models.busy} onClick={back}>
          {t('models.cancel')}
        </Button>
        <Button type="submit" disabled={models.busy || !panel.dirty}>
          {t('models.savePricing')}
        </Button>
      </div>
    </form>
  );
}

function ModelChoices() {
  const { t } = useTranslation('settings');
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
  const backupLabels = [t('models.backup'), t('models.secondBackup'), t('models.thirdBackup')];
  return (
    <section className="model-choices" aria-label={t('models.yourModels')}>
      <SettingRow
        label={t('common:chat.title')}
        description={
          chat?.audio
            ? chat.textModelName
              ? t('models.chatWithText', { name: chat.textModelName })
              : t('models.chatNoText')
            : t('models.chat')
        }
      >
        <ModelPicker manageConnections={false} usage={work?.lanes.chat} />
      </SettingRow>
      {chat &&
        backupLabels.slice(0, Math.min(backups.length + 1, 3)).map((label, index) => {
          const choice = backups[index];
          const name = choice && (modelOf(data, choice)?.name ?? t('models.modelUnavailable'));
          return (
            <SettingRow
              key={label}
              label={label}
              description={index ? t('models.backupTakesOver') : t('models.chatTakesOver')}
            >
              <ModelPicker
                manageConnections={false}
                target={backupTarget(data, index)}
                value={
                  !choice
                    ? t('botPanel.none')
                    : choice.connectionId === data.selection?.connectionId &&
                        choice.modelId === data.selection.modelId
                      ? t('models.yourChatModel', { name })
                      : name
                }
              />
            </SettingRow>
          );
        })}
      <SettingRow
        label={t('models.schedulesAndTasks')}
        description={light ? t('models.lightDescription') : t('models.scheduleDescription')}
      >
        <ModelPicker
          manageConnections={false}
          target={laneTarget(
            data,
            'schedule',
            work ? sumWorkUsage(work.lanes.schedule, work.lanes.background) : undefined,
          )}
          value={
            light
              ? t('models.lightName', { name: light.name })
              : own
                ? (modelOf(data, own)?.name ?? t('models.modelUnavailable'))
                : t('models.sameAsChat')
          }
        />
      </SettingRow>
    </section>
  );
}

function ModelOverrides() {
  const { t } = useTranslation('settings');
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
        <h3 id="model-overrides-heading">{t('models.overridesTitle')}</h3>
      </div>
      {rows.map((row) => (
        <SettingRow
          key={row.id}
          label={row.title}
          description={row.kind === 'task' ? t('tasks.taskWord') : t('schedules.scheduleWord')}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('models.openOverride', {
              title: row.title,
              model: modelOf(data, row.model)?.name ?? t('models.modelUnavailable'),
            })}
            onClick={() => openWork(row.kind, row.id, row.botId)}
          >
            {modelOf(data, row.model)?.name ?? t('models.modelUnavailable')}
            <ChevronRight size={14} aria-hidden="true" />
          </Button>
        </SettingRow>
      ))}
    </section>
  );
}

export function ModelSettings({ onDirtyChange }: { onDirtyChange?(dirty: boolean): void } = {}) {
  const { t } = useTranslation('settings');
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
  const dirty = busy || formDirty;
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
      models.setError(keyFormatError || t('models.completeDetails'));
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
              label: t('models.connectionDraftLabel', {
                provider: modelProviderNames[keyProvider],
              }),
              before: t('models.draftNotSaved'),
              after: t('models.draftEntered'),
            },
          ]
        : [],
    busy,
    save: saveKey,
    discard: closePanel,
  });
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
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
    `${modelProviderNames[provider]} ${providerDescription(provider, t)} ${provider}`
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
        <h3>{t('models.providers')}</h3>
        <Button
          ref={addButton}
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            setProviderSearch('');
            setPanel({ type: 'providers' });
            models.setError('');
          }}
        >
          {t('models.add')}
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
              <ModelProviderLogo provider={provider} size={24} />
              <div className="model-service-identity">
                <strong>{modelProviderNames[provider]}</strong>
                <span>
                  {accounts.length === 1
                    ? connectionName(accounts[0]!, true)
                    : t('models.connectionsCount', { count: accounts.length })}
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
                  <CircleAlert size={14} aria-hidden="true" />
                ) : (
                  <span className="model-service-dot" aria-hidden="true" />
                )}
                {attention
                  ? i18n.t('settings:models.needsAttention')
                  : t('common:voiceConnections.connected')}
              </span>
              <ActionMenu
                label={t('models.manageProvider', { provider: modelProviderNames[provider] })}
                trigger={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    title={i18n.t('settings:models.manage')}
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      models.setError('');
                    }}
                  >
                    <Ellipsis size={16} aria-hidden="true" />
                  </Button>
                }
              >
                {(close) =>
                  accounts.flatMap((connection) => {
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
                            ? t('models.reconnect')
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
                              : t('common:tryAgain'),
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
                              ? connection.models.find(
                                  (item) => item.id === data.selection?.modelId,
                                )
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
                            note: t('models.deleteServerSetting', {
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
                        textValue={action.label}
                        onClick={() => {
                          close();
                          action.run?.();
                        }}
                      >
                        <span>
                          {action.label}
                          {(action.note ?? account) && <small>{action.note ?? account}</small>}
                        </span>
                      </ActionMenuItem>
                    ));
                  })
                }
              </ActionMenu>
            </div>
          );
        })}
      </div>
      {!connections.length && <p className="model-empty-state">{t('models.noProviders')}</p>}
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
            {panelProvider && <ModelProviderLogo provider={panelProvider} size={24} />}
            {panel?.type === 'providers'
              ? t('models.addProvider')
              : panel?.type === 'connect'
                ? t('models.connectProvider', { provider: modelProviderNames[panel.provider] })
                : panel?.type === 'pricing'
                  ? t('models.modelPricing')
                  : panelProvider
                    ? modelProviderNames[panelProvider]
                    : t('models.providers')}
          </DialogTitle>
          {panel?.type === 'providers' && (
            <>
              <SearchField
                placeholder={i18n.t('settings:models.searchProviders')}
                aria-label={i18n.t('settings:models.searchProviders')}
                value={providerSearch}
                onChange={(event) => setProviderSearch(event.target.value)}
                onClear={() => setProviderSearch('')}
              />
              <div
                className="model-provider-options"
                aria-label={i18n.t('settings:models.modelProviders')}
              >
                {listedProviders.map((provider) => (
                  <button
                    type="button"
                    className="model-provider-option"
                    key={provider}
                    onClick={() => startConnection(provider)}
                  >
                    <ModelProviderLogo provider={provider} size={22} />
                    <span>
                      <strong>{modelProviderNames[provider]}</strong>
                      <span>{providerDescription(provider, t)}</span>
                    </span>
                    <Plus size={16} />
                  </button>
                ))}
                {!listedProviders.length && (
                  <p className="model-empty" role="status">
                    {i18n.t('settings:models.noMatchingProviders')}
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
                  <p>{providerDescription(panel.provider, t)}</p>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void flow.connect(panel.provider as SignInModelProvider, panel.connectionId)
                    }
                  >
                    {panel.connectionId
                      ? t('models.reconnect')
                      : t(
                          panel.provider === 'openai'
                            ? 'common:onboarding.brain.signInChatgpt'
                            : panel.provider === 'anthropic'
                              ? 'common:onboarding.brain.signInClaude'
                              : 'common:onboarding.brain.signInOpenrouter',
                        )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setKeyForm(true)}
                  >
                    <KeyRound size={16} />
                    {t('models.useApiKey')}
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
                        ? t('models.apiKeyOptional')
                        : t('models.apiKey')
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
                    <p className="model-key-note">{t('models.trustModelNote')}</p>
                  )}
                  <div className="model-dialog-actions">
                    <Button type="button" variant="ghost" disabled={busy} onClick={closePanel}>
                      {t('common:cancel')}
                    </Button>
                    <Button type="submit" disabled={busy || !canSaveKey}>
                      {models.busy
                        ? t('dialog.saving')
                        : modelProviderInfo[panel.provider].catalog === 'bundled'
                          ? t('common:onboarding.brain.saveKey')
                          : t('models.connect')}
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
          {flow.signIn && (
            <div className="model-sign-in">
              <p>
                {flow.signIn.url
                  ? t('models.finishSignInBrowser')
                  : t('common:onboarding.brain.waitingClaudeCode')}
              </p>
              <div className="model-service-actions">
                {flow.signIn.url && (
                  <Button type="button" variant="secondary" size="sm" onClick={flow.reopen}>
                    {t('models.openSignIn')}
                    <ExternalLink size={16} />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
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
                  <summary>{t('models.browserNotReturned')}</summary>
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
                    <Button type="submit" size="sm" disabled={models.busy || !callback.trim()}>
                      {t('models.completeSignIn')}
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
              ? i18n.t('settings:models.discardPricing')
              : i18n.t('settings:models.discardDetails')}
          </DialogTitle>
          <p id={`${keyErrorId}-discard`} className="model-intro">
            {i18n.t('settings:models.unsavedDetails')}
          </p>
          <div className="model-dialog-actions">
            <Button type="button" variant="secondary" onClick={() => setDiscard(false)}>
              {i18n.t('settings:dialog.keepEditing')}
            </Button>
            <Button type="button" onClick={closePanel}>
              {t('dialog.discard')}
            </Button>
          </div>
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
  return value === null ? i18n.t('settings:models.noPrice') : `≈ ${money(value)}`;
}

export function ModelPicker({
  manageConnections = true,
  surface = 'settings',
  label,
  target,
  usage: chatUsage,
  appearance = 'button',
  value,
}: {
  manageConnections?: boolean;
  surface?: 'settings' | 'onboarding';
  label?: string;
  target?: ModelTarget;
  usage?: WorkUsage;
  appearance?: 'button' | 'quiet';
  value?: string;
}) {
  const { t } = useTranslation('settings');
  const models = useModels();
  const [saving, setSaving] = useState(false);
  const [targetError, setTargetError] = useState('');
  const busy = models.busy || saving;
  const usage = target ? target.usage : chatUsage;
  const pricedUsage = Boolean(usage && usage.agentUsd + usage.otherUsd > 0);
  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const [search, setSearch] = useState('');
  const [provider, setProvider] = useState('all');
  const [height, setHeight] = useState(300);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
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
    .filter(
      ({ source, item }) =>
        (provider === 'all' || source.provider === provider) &&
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
    target && !words.length && provider === 'all'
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
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [search, provider, open]);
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
  const openPicker = () => {
    setTargetError('');
    setSearch('');
    setProvider('all');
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
    : t('models.notAvailable');
  const triggerLabel = [
    label && label !== model?.name ? label : undefined,
    target || shown
      ? `${target?.title ?? t('models.chooseModelTitle')}: ${modelLabel}`
      : canChoose
        ? t('models.chooseAModel')
        : t('models.connectAModel'),
  ]
    .filter(Boolean)
    .join(', ');
  const triggerTitle = model
    ? `${model.name} · ${sourceDescription}${model.audio ? ` · ${model.textModelName ? t('models.textSupport', { name: model.textModelName }) : t('models.textModelUnavailable')}` : ''}`
    : undefined;
  return (
    <div className="model-picker">
      <Button
        ref={trigger}
        type="button"
        variant={label && appearance !== 'quiet' ? 'secondary' : 'ghost'}
        size="sm"
        className="model-picker-trigger"
        disabled={models.loading}
        onClick={openPicker}
        aria-label={triggerLabel}
        title={triggerTitle}
      >
        {label ?? (
          <>
            <span className="model-picker-name">
              {value ??
                model?.name ??
                (canChoose ? t('models.chooseAModel') : t('models.connectAModel'))}
            </span>
            {model || value ? <ChevronDown size={12} /> : <Plus size={16} />}
          </>
        )}
      </Button>
      {surface === 'settings' &&
        model &&
        connection?.status === 'reconnect' &&
        window.location.pathname !== '/settings/models' && (
          <a className="model-needs-reconnect" href="/settings/models">
            {t('models.reconnectIn', { page: appPages['/settings/models'] })}
          </a>
        )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent
          className="model-picker-dialog"
          initialFocus={searchInput}
          finalFocus={() => (manage ? false : (trigger.current ?? false))}
        >
          <DialogTitle>{target?.title ?? t('models.chooseAModel')}</DialogTitle>
          <p className="field-hint">
            {target ? t('models.appliesNextRun') : t('models.appliesNextMessage')}
          </p>
          <Autocomplete.Root
            inline
            open={open}
            filter={null}
            value={search}
            onValueChange={setSearch}
          >
            <div className="model-picker-toolbar">
              <Autocomplete.Input
                ref={searchInput}
                render={
                  <SearchField
                    onClear={() => {
                      setSearch('');
                      searchInput.current?.focus();
                    }}
                  />
                }
                placeholder={t('models.searchModels')}
                aria-label={t('models.searchModels')}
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
              <SearchPicker
                className="model-provider-filter"
                value={provider}
                onChange={setProvider}
                disabled={busy}
                options={[
                  { value: 'all', label: t('models.allProviders') },
                  ...Array.from(new Set(connections.map((source) => source.provider))).map(
                    (value) => ({ value, label: modelProviderNames[value] }),
                  ),
                ]}
                labels={{
                  choose: t('models.filterProviders'),
                  search: t('models.searchProvidersTitle'),
                  placeholder: t('models.searchProviders'),
                  clear: t('models.clearProviderSearch'),
                  list: t('models.modelProviders'),
                  empty: t('models.noMatchingProvidersPlain'),
                }}
              />
            </div>
            <div
              ref={results}
              className="model-options"
              aria-busy={busy}
              style={{ '--model-results-height': `${height}px` } as CSSProperties}
            >
              {(!!leading.length || !!groups.length) && (
                <Autocomplete.List aria-label={t('models.availableModels')}>
                  {!!leading.length && (
                    <Autocomplete.Group
                      className="model-option-group"
                      aria-label={t('models.defaultsGroup')}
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
                            className="model-option model-option-default"
                            disabled={busy}
                            onClick={() => void choose(item.key)}
                          >
                            <span className="model-option-copy">
                              <span className="model-option-heading">
                                <strong>{item.label}</strong>
                              </span>
                              <span className="model-option-detail">
                                {chosen && source
                                  ? `${chosen.name} · ${modelProviderNames[source.provider]}`
                                  : t('models.noModelAvailable')}
                              </span>
                            </span>
                            <span className="model-option-capabilities" />
                            {price && (
                              <span
                                className="model-option-price"
                                aria-label={t('models.priceOver30', { price })}
                              >
                                {price}
                              </span>
                            )}
                            <span className="model-option-status" aria-hidden="true">
                              {selectedKey === item.key && <Check size={15} />}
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
                        const price = pricedUsage
                          ? workPrice(usage, item)
                          : target || item.ownerPricing || listsPrices(source.provider)
                            ? tokenPrice(item.pricing)
                            : null;
                        return (
                          <Autocomplete.Item
                            key={key}
                            value={key}
                            index={optionIndex++}
                            nativeButton
                            render={<button type="button" />}
                            aria-selected={selectedKey === key}
                            className="model-option"
                            disabled={busy || (item.audio && !item.textModelName)}
                            onClick={() => void choose(key)}
                          >
                            <span className="model-option-copy">
                              <span className="model-option-heading">
                                <strong>{item.name}</strong>
                                {recommended && (
                                  <span className="model-option-recommended">
                                    {t('models.recommended')}
                                  </span>
                                )}
                              </span>
                              {source.provider === 'google' &&
                                (item.id === 'gemini-4-carbon' || item.id === 'gemini-4-neon') && (
                                  <span className="model-option-detail">
                                    {t('models.requiresPaidApi')}
                                  </span>
                                )}
                              {source.provider === 'google' && item.id === 'gemini-4-hydrogen' && (
                                <span className="model-option-detail">
                                  {t('models.limitedFreeAvailable')}
                                </span>
                              )}
                              {source.provider === 'google' && item.id === 'gemini-3.8-flash' && (
                                <span className="model-option-detail">
                                  {t('models.lowerCostLimited')}
                                </span>
                              )}
                              {item.audio && (
                                <span className="model-option-detail">
                                  {item.textModelName
                                    ? t('models.textSupport', { name: item.textModelName })
                                    : t('models.textModelUnavailable')}
                                </span>
                              )}
                            </span>
                            <span className="model-option-capabilities">
                              {item.images && (
                                <Tooltip content={t('models.readsImages')}>
                                  <span role="img" aria-label={t('models.readsImages')}>
                                    <FileImage size={14} />
                                  </span>
                                </Tooltip>
                              )}
                              {item.audio && (
                                <Tooltip content={t('models.audioInput')}>
                                  <span role="img" aria-label={t('models.audioInput')}>
                                    <FileAudio size={14} />
                                  </span>
                                </Tooltip>
                              )}
                              {item.efforts.some((effort) => effort !== 'off') && (
                                <Tooltip content={t('models.extraThinking')}>
                                  <span role="img" aria-label={t('models.extraThinking')}>
                                    <Brain size={14} />
                                  </span>
                                </Tooltip>
                              )}
                            </span>
                            {price && (
                              <span
                                className="model-option-price"
                                aria-label={
                                  pricedUsage
                                    ? t('models.priceOver30', { price })
                                    : t('models.priceTokensUsd', { price })
                                }
                              >
                                {price}
                              </span>
                            )}
                            <span className="model-option-status" aria-hidden="true">
                              {selectedKey === key && <Check size={15} />}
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
                  <span>{t('models.noMatchingModels')}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setProvider('all');
                      searchInput.current?.focus();
                    }}
                  >
                    {t('models.clearFilters')}
                  </Button>
                </div>
              )}
            </div>
          </Autocomplete.Root>
          <div className="model-picker-footer">
            <span role="status">
              {t('models.modelsCount', { count: choices.length })}
              {pricedUsage
                ? t('models.pricesWorkLast30')
                : target
                  ? t('models.pricesPerMillionNote')
                  : connections.some((source) => listsPrices(source.provider))
                    ? t('models.pricesRouterNote')
                    : ''}
            </span>
            {manageConnections && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  setManage(true);
                }}
              >
                <SlidersHorizontal size={15} />
                {t('models.manageConnections')}
              </Button>
            )}
          </div>
          {(targetError || models.error) && <Notice>{targetError || models.error}</Notice>}
        </DialogContent>
      </Dialog>
      <Dialog open={manage} onOpenChange={setManage}>
        <DialogContent
          className="model-settings-dialog"
          finalFocus={() => trigger.current ?? false}
        >
          <DialogTitle>{t('sections.models')}</DialogTitle>
          <ModelSettings />
        </DialogContent>
      </Dialog>
    </div>
  );
}
