import { useLayoutEffect, useState } from 'react';
import type { SpeechVoice } from '../../shared/speech';
import { useModelSignIn, useModels } from '../hooks/use-models';
import { CheckIcon, ArrowSquareOutIcon } from '../ui/icons';
import { modelProviderNames } from '../../shared/models';
import { ModelKeyHelp } from './models';
import { useSettingsDraft } from './settings-drafts';
import { navigate } from '../lib/navigation';
import type { ModelConnection } from '../../shared/models';
import { Button } from '../ui/button';
import { AlertDialog, DialogActions, DialogContent, DialogTitle } from '../ui/dialog';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import { useTranslation } from 'react-i18next';

export function VoiceConnections({
  voices,
  provider,
  onRefresh,
  onConnected,
  onBusyChange,
  onDirtyChange,
  disabled = false,
}: {
  voices: readonly SpeechVoice[];
  provider: 'elevenlabs' | 'openrouter' | 'openai';
  onRefresh(): Promise<void>;
  onConnected(): void;
  onBusyChange(busy: boolean): void;
  onDirtyChange(dirty: boolean): void;
  disabled?: boolean;
}) {
  const { t } = useTranslation('common');

  const models = useModels();
  const [keyProvider, setKeyProvider] = useState<'elevenlabs' | 'openrouter' | 'openai' | null>(
    null,
  );
  const [key, setKey] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [callback, setCallback] = useState('');
  const [disconnecting, setDisconnecting] = useState<ModelConnection | null>(null);
  const flow = useModelSignIn(models, () => {
    setKey('');
    setCallback('');
    setKeyProvider(null);
    onConnected();
  });
  const busy = models.busy || flow.pending || !!flow.signIn || refreshing;
  const dirty = Boolean(key.trim() || callback.trim());
  useLayoutEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  useLayoutEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  async function saveKey() {
    if (disabled || busy || !key.trim()) return false;
    const saved = await models.change('/api/models/keys', 'POST', { provider, key: key.trim() });
    if (saved) {
      setKey('');
      setKeyProvider(null);
      onConnected();
    }
    return saved;
  }
  async function completeCallback() {
    if (disabled || flow.pending || models.busy || !callback.trim()) return false;
    const saved = await flow.complete(callback.trim());
    if (saved) setCallback('');
    return saved;
  }
  useSettingsDraft('voice-connection', {
    changes: dirty
      ? [
          {
            label: t('common:voiceConnections.draftLabel', {
              provider: modelProviderNames[provider],
            }),
            before: t('common:voiceConnections.draftNotSaved'),
            after: t('common:voiceConnections.draftEntered'),
          },
        ]
      : [],
    busy,
    save: () => (keyProvider ? saveKey() : completeCallback()),
    discard: () => {
      setKey('');
      setCallback('');
      setKeyProvider(null);
      models.setError('');
    },
  });
  function addKey(provider: 'elevenlabs' | 'openrouter' | 'openai') {
    setKey('');
    setCallback('');
    models.setError('');
    setKeyProvider(provider);
  }
  const directConnections =
    models.data?.connections.filter(
      (connection) => connection.provider === provider && connection.method !== 'subscription',
    ) ?? [];
  const eligibleConnections = directConnections.filter(
    (connection) => connection.status === 'connected',
  );
  const selectedConnection = eligibleConnections.find(
    (connection) => connection.id === models.data?.selection?.connectionId,
  );
  const ambiguous = eligibleConnections.length > 1 && !selectedConnection;
  const available = voices.some(
    (voice) =>
      voice.source === provider ||
      (!voice.source &&
        (provider === 'openrouter'
          ? /^(elevenlabs|kokoro):/.test(voice.id)
          : voice.id.startsWith(provider === 'elevenlabs' ? 'elevenlabs-direct:' : 'openai:'))),
  );
  const connected =
    available ||
    models.data?.connections.some(
      (connection) =>
        connection.provider === provider &&
        connection.status === 'connected' &&
        connection.method !== 'subscription',
    );
  return (
    <div className="voice-connections">
      {!models.data && models.loading && !available ? (
        <p className="field-hint" role="status">
          {t('common:voiceConnections.loadingConnection')}
        </p>
      ) : (
        (models.data || available) && (
          <section className="voice-connect-option" key={provider}>
            {!connected && (
              <p className="field-hint">
                {provider === 'elevenlabs'
                  ? t('common:voiceConnections.hintElevenlabs')
                  : provider === 'openrouter'
                    ? t('common:voiceConnections.hintOpenrouter')
                    : t('common:voiceConnections.hintOpenai')}
              </p>
            )}
            {connected && keyProvider !== provider && (
              <>
                <p className="voice-connection-status">
                  {available && <CheckIcon size="sm" aria-hidden="true" />}
                  {available
                    ? t('common:voiceConnections.usesConnection', {
                        provider: modelProviderNames[provider],
                      })
                    : t('common:voiceConnections.noVoicesConnection', {
                        provider: modelProviderNames[provider],
                      })}
                </p>
                {provider === 'elevenlabs' && (
                  <div className="voice-connect-actions">
                    <a
                      className="voice-library-link"
                      href="https://elevenlabs.io/app/voice-library"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t('common:voiceConnections.browseVoices')} <ArrowSquareOutIcon size="sm" />
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={disabled || (busy && !refreshing) || Boolean(key.trim())}
                      aria-disabled={refreshing || undefined}
                      onClick={() => {
                        if (refreshing) return;
                        setRefreshing(true);
                        void onRefresh().finally(() => setRefreshing(false));
                      }}
                    >
                      {refreshing
                        ? t('common:voicePicker.refreshing')
                        : t('common:voicePicker.refresh')}
                    </Button>
                  </div>
                )}
              </>
            )}
            {keyProvider !== provider && flow.signIn?.provider !== provider && (
              <div className="voice-connect-actions">
                {provider === 'openrouter' && (
                  <Button
                    type="button"
                    disabled={disabled || busy || Boolean(key.trim())}
                    onClick={() => {
                      setKey('');
                      setKeyProvider(null);
                      setCallback('');
                      void flow.connect('openrouter');
                    }}
                  >
                    {flow.pending && !flow.signIn
                      ? t('common:voiceConnections.openingSignIn')
                      : connected
                        ? t('common:voiceConnections.connectAnother')
                        : t('common:voiceConnections.signInOpenrouter')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant={provider === 'openrouter' ? 'ghost' : 'secondary'}
                  disabled={disabled || busy || Boolean(key.trim())}
                  onClick={() => addKey(provider)}
                >
                  {provider === 'openrouter'
                    ? t('common:voiceConnections.useApiKey')
                    : connected
                      ? t('common:voiceConnections.addApiKey')
                      : t('common:voiceConnections.connect')}
                </Button>
              </div>
            )}
            {directConnections.length > 0 && (
              <div className="voice-connect-manage">
                {directConnections.map((connection) => (
                  <div className="voice-connection-entry" key={connection.id}>
                    <span className="voice-connection-identity" data-analytics-private>
                      <span>
                        {connection.managed
                          ? t('common:voiceConnections.managedHere')
                          : connection.method === 'oauth'
                            ? connection.label
                            : connection.keyEnding
                              ? t('common:voiceConnections.keyEnding', {
                                  ending: connection.keyEnding,
                                })
                              : t('common:voiceConnections.savedKey')}
                      </span>
                      <small>
                        {connection.status === 'reconnect'
                          ? t('common:voiceConnections.reconnectToContinue')
                          : connection.status === 'loading'
                            ? t('common:voiceConnections.loadingConnection')
                            : connection.id === selectedConnection?.id
                              ? t('common:voiceConnections.selectedModelConnection')
                              : t('common:voiceConnections.connected')}
                      </small>
                    </span>
                    {!connection.managed && (
                      <div className="voice-connect-actions">
                        {provider === 'openrouter' &&
                          connection.method === 'oauth' &&
                          connection.status === 'reconnect' && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={disabled || busy || Boolean(key.trim())}
                              onClick={() => void flow.connect('openrouter', connection.id)}
                            >
                              {t('common:failure.reconnect')}
                            </Button>
                          )}
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={disabled || busy || Boolean(key.trim())}
                          onClick={() => setDisconnecting(connection)}
                        >
                          {t('common:voiceConnections.disconnect')}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {ambiguous && (
                  <p className="field-hint">
                    {provider === 'elevenlabs' ? (
                      t('common:voiceConnections.keepOneElevenlabs')
                    ) : (
                      <>
                        {t('common:voiceConnections.chooseInLead', {
                          provider: modelProviderNames[provider],
                        })}{' '}
                        <a
                          href="/settings/models"
                          onClick={(event) => {
                            if (
                              event.button ||
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey
                            )
                              return;
                            event.preventDefault();
                            navigate('/settings/models');
                          }}
                        >
                          {t('common:voiceConnections.modelsLink')}
                        </a>
                        {t('common:voiceConnections.chooseInTail')}
                      </>
                    )}
                  </p>
                )}
              </div>
            )}
            {keyProvider === provider && (
              <form
                className="voice-connect-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveKey();
                }}
              >
                <Field
                  label={t('common:voiceConnections.apiKeyLabel', {
                    provider: modelProviderNames[provider],
                  })}
                >
                  <Input
                    type="password"
                    data-analytics-private
                    value={key}
                    required
                    minLength={8}
                    maxLength={32000}
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus
                    disabled={disabled || busy}
                    onChange={(event) => setKey(event.target.value)}
                  />
                </Field>
                <ModelKeyHelp provider={provider} />
                {provider === 'elevenlabs' && (
                  <p className="field-hint">{t('common:voiceConnections.elevenlabsPermissions')}</p>
                )}
                <div className="voice-connect-actions">
                  <Button type="submit" disabled={disabled || busy || !key.trim()}>
                    {models.busy
                      ? t('common:voiceConnections.connecting')
                      : t('common:voiceConnections.connect')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={disabled || busy}
                    onClick={() => {
                      setKey('');
                      setKeyProvider(null);
                      models.setError('');
                    }}
                  >
                    {t('common:cancel')}
                  </Button>
                </div>
              </form>
            )}
            {flow.signIn?.provider === provider && (
              <div className="voice-connect-form">
                <p role="status">{t('common:voiceConnections.finishOpenRouter')}</p>
                <div className="voice-connect-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={disabled || flow.pending || models.busy}
                    onClick={flow.reopen}
                  >
                    {t('common:voiceConnections.openSignIn')} <ArrowSquareOutIcon size="sm" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={disabled || flow.pending || models.busy}
                    onClick={() => {
                      setCallback('');
                      void flow.cancel();
                    }}
                  >
                    {t('common:voiceConnections.cancelSignIn')}
                  </Button>
                </div>
                <details>
                  <summary>{t('common:voiceConnections.havingTrouble')}</summary>
                  <p className="field-hint">{t('common:voiceConnections.troubleHint')}</p>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void completeCallback();
                    }}
                  >
                    <Field label={t('common:voiceConnections.callbackLabel')}>
                      <Input
                        type="url"
                        data-analytics-private
                        value={callback}
                        required
                        autoComplete="off"
                        spellCheck={false}
                        disabled={disabled || flow.pending || models.busy}
                        onChange={(event) => setCallback(event.target.value)}
                      />
                    </Field>
                    <Button
                      type="submit"
                      disabled={disabled || flow.pending || models.busy || !callback.trim()}
                    >
                      {models.busy
                        ? t('common:voiceConnections.connecting')
                        : t('common:voiceConnections.completeSignIn')}
                    </Button>
                  </form>
                </details>
              </div>
            )}
          </section>
        )
      )}
      {models.error && (
        <Notice>
          {models.error}
          {!models.data && (
            <Button
              type="button"
              variant="ghost"
              disabled={models.refreshing}
              onClick={() => {
                models.setError('');
                void models.refresh();
              }}
            >
              {t('common:tryAgain')}
            </Button>
          )}
        </Notice>
      )}
      <AlertDialog
        open={disconnecting !== null}
        onOpenChange={(open) => {
          if (!open && !models.busy) setDisconnecting(null);
        }}
      >
        <DialogContent>
          <DialogTitle>
            {t('common:voiceConnections.disconnectTitle', {
              provider: modelProviderNames[provider],
            })}
          </DialogTitle>
          <p className="field-hint">{t('common:voiceConnections.disconnectBody')}</p>
          {models.error && <Notice>{models.error}</Notice>}
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              disabled={models.busy}
              onClick={() => setDisconnecting(null)}
            >
              {t('common:cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={models.busy}
              onClick={() => {
                if (!disconnecting) return;
                void models
                  .change(`/api/models/connections/${disconnecting.id}`, 'DELETE')
                  .then((removed) => {
                    if (removed) {
                      setDisconnecting(null);
                      void onRefresh();
                    }
                  });
              }}
            >
              {t('common:voiceConnections.disconnect')}
            </Button>
          </DialogActions>
        </DialogContent>
      </AlertDialog>
    </div>
  );
}
