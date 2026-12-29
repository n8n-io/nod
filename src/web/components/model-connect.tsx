import { useEffect, useId, useState, type RefObject } from 'react';
import { ArrowSquareOutIcon, KeyIcon, PlusIcon } from '../ui/icons';
import {
  modelProviderInfo,
  modelProviderNames,
  modelProviders,
  usesServerAddress,
  type ModelChoice,
  type ModelConnection,
  type ModelProvider,
  type SignInModelProvider,
} from '../../shared/models';
import { modelKeyError } from '../../shared/model-keys';
import {
  keyConnection,
  keySettingsReady,
  localServerAddress,
  noKeySettings,
  useModelSignIn,
  type KeySettings,
  type useModels,
} from '../hooks/use-models';
import { useSettingsDraft } from './settings-drafts';
import { desktopRuntimeAvailable } from '../lib/desktop';
import { Button } from '../ui/button';
import {
  AlertDialog,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  useDialogReady,
} from '../ui/dialog';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import { SearchField } from '../ui/search-field';
import Select from '../ui/select';
import { CloudKeyFields } from './model-key-fields';
import { ModelKeyHelp, ModelProviderLogo, connectionName, tokenPrice } from './model-provider';

export type ModelPanel =
  | { type: 'providers' }
  | {
      type: 'pricing';
      provider: 'compatible';
      connection: ModelConnection;
      model: ModelChoice;
      dirty: boolean;
    }
  | { type: 'connect'; provider: ModelProvider; connectionId?: string };

function offersSignIn(provider: ModelProvider) {
  return (
    provider === 'openai' ||
    provider === 'openrouter' ||
    (provider === 'anthropic' && desktopRuntimeAvailable())
  );
}

function providerDescription(provider: ModelProvider) {
  switch (provider) {
    case 'openai':
      return 'ChatGPT Plus or Pro plan, or an API key';
    case 'anthropic':
      return offersSignIn('anthropic')
        ? 'Claude Pro or Max plan through Claude Code, or an API key'
        : 'Claude with an Anthropic API key';
    case 'google':
      return 'Gemini with an AI Studio key · Free tier available';
    case 'openrouter':
      return 'Many models with one API key';
    case 'amazon-bedrock':
      return 'Models in your AWS account';
    case 'google-vertex':
      return 'Gemini with a Google Cloud API key';
    case 'azure':
      return 'A deployment in your Azure resource';
    case 'cloudflare-workers-ai':
      return 'Models in your Cloudflare account';
    case 'cloudflare-ai-gateway':
      return 'Models through your Cloudflare gateway';
    case 'compatible':
      return 'Ollama, LM Studio, vLLM or any other server';
    case 'bifrost':
      return 'Models through your Bifrost gateway, with prices';
    default:
      return `Models with a ${modelProviderNames[provider]} API key`;
  }
}

function initialUrl(panel: ModelPanel | null) {
  return panel?.type === 'connect' && panel.provider === 'compatible' ? localServerAddress : '';
}

function startsWithKey(panel: ModelPanel | null) {
  return panel?.type === 'connect' && !offersSignIn(panel.provider);
}

const priceFields = [
  ['input', 'Input'],
  ['output', 'Output'],
  ['cacheRead', 'Cache read'],
  ['cacheWrite', 'Cache write'],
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
      <Field label="Model" hint={connectionName(connection)}>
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
      <Field label="Pricing">
        <Select
          options={[
            { value: 'automatic', label: 'Automatic' },
            { value: 'free', label: 'Free / included' },
            { value: 'custom', label: 'Custom' },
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
          {saved
            ? 'Remove your override and use the price Nod finds, if available.'
            : tokenPrice(model.pricing)}
        </p>
      ) : mode === 'free' ? (
        <Notice kind="info">
          Only choose this if requests cost you nothing extra. Nod records $0, so requests won’t
          count toward your monthly or proactive work limit. Proactive work still stops while it is
          paused or after its limit is reached.
        </Notice>
      ) : (
        <>
          <p className="model-key-note">
            USD per million tokens. Blank cache rates use the input rate.
          </p>
          <div className="model-price-fields">
            {priceFields.map(([name, label]) => {
              const required = name === 'input' || name === 'output';
              return (
                <Field key={name} label={label}>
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
          Cancel
        </Button>
        <Button type="submit" disabled={models.busy || !panel.dirty}>
          Save pricing
        </Button>
      </DialogActions>
    </form>
  );
}

export function ModelConnect({
  panel,
  setPanel,
  models,
  trigger,
}: {
  panel: ModelPanel | null;
  setPanel(panel: ModelPanel | null): void;
  models: ReturnType<typeof useModels>;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const keyErrorId = useId();
  const [key, setKey] = useState('');
  const [url, setUrl] = useState(() => initialUrl(panel));
  const [settings, setSettings] = useState<KeySettings>(noKeySettings);
  const [providerSearch, setProviderSearch] = useState('');
  const [keyForm, setKeyForm] = useState(() => startsWithKey(panel));
  const [discard, setDiscard] = useState(false);
  const [callback, setCallback] = useState('');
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
      models.setError(keyFormatError || 'Complete the connection details before saving.');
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
              label: `${modelProviderNames[keyProvider]} connection`,
              before: 'Not saved',
              after: 'Connection details entered',
            },
          ]
        : [],
    busy,
    save: saveKey,
    discard: closePanel,
  });
  const dialogReady = useDialogReady();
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
  }, [
    panel?.type,
    panel && 'provider' in panel ? panel.provider : null,
    keyForm,
    !!flow.signIn,
    dialogReady,
  ]);
  const listedProviders = modelProviders.filter((provider) =>
    `${modelProviderNames[provider]} ${providerDescription(provider)} ${provider}`
      .toLowerCase()
      .includes(providerSearch.trim().toLowerCase()),
  );
  function startConnection(provider: ModelProvider) {
    resetForm();
    const next = { type: 'connect' as const, provider };
    setUrl(initialUrl(next));
    setKeyForm(startsWithKey(next));
    setPanel(next);
  }
  const panelProvider = panel && 'provider' in panel ? panel.provider : null;
  return (
    <>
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
              ? 'Add provider'
              : panel?.type === 'connect'
                ? `Connect ${modelProviderNames[panel.provider]}`
                : panel?.type === 'pricing'
                  ? 'Model pricing'
                  : panelProvider
                    ? modelProviderNames[panelProvider]
                    : 'Providers'}
          </DialogTitle>
          {panel?.type === 'providers' && (
            <>
              <SearchField
                placeholder="Search providers"
                aria-label="Search providers"
                value={providerSearch}
                onChange={(event) => setProviderSearch(event.target.value)}
                onClear={() => setProviderSearch('')}
              />
              <div className="model-provider-options" aria-label="Model providers">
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
                    No matching providers.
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
                      ? 'Reconnect'
                      : panel.provider === 'openai'
                        ? 'Sign in with ChatGPT'
                        : panel.provider === 'anthropic'
                          ? 'Sign in with Claude'
                          : 'Sign in with OpenRouter'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setKeyForm(true)}
                  >
                    <KeyIcon />
                    Use an API key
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
                    <Field label="Server address">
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
                    label={usesServerAddress(panel.provider) ? 'API key (optional)' : 'API key'}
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
                    <p className="model-key-note">
                      Nod also uses this model to check actions. Smaller models decide less
                      reliably.
                    </p>
                  )}
                  <DialogActions>
                    <Button type="button" variant="ghost" disabled={busy} onClick={closePanel}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={busy || !canSaveKey}>
                      {models.busy
                        ? 'Saving…'
                        : modelProviderInfo[panel.provider].catalog === 'bundled'
                          ? 'Save key'
                          : 'Connect'}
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
                  ? 'Finish sign-in in your browser.'
                  : 'Connecting through Claude Code. If it opens a sign-in page in your browser, finish there, then return here.'}
              </p>
              <div className="model-service-actions">
                {flow.signIn.url && (
                  <Button type="button" variant="secondary" onClick={flow.reopen}>
                    Open sign-in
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
                  Cancel sign-in
                </Button>
              </div>
              {flow.signIn.url && flow.signIn.provider !== 'anthropic' && (
                <details className="model-details">
                  <summary>Browser didn’t return to Nod?</summary>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void flow.complete(callback);
                    }}
                  >
                    <Field label="Callback URL">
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
                      Complete sign-in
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
            {panel?.type === 'pricing' ? 'Discard pricing changes?' : 'Discard connection details?'}
          </DialogTitle>
          <p id={`${keyErrorId}-discard`} className="model-intro">
            These details haven’t been saved.
          </p>
          <DialogActions>
            <Button type="button" variant="secondary" onClick={() => setDiscard(false)}>
              Keep editing
            </Button>
            <Button type="button" onClick={closePanel}>
              Discard
            </Button>
          </DialogActions>
        </DialogContent>
      </AlertDialog>
    </>
  );
}
