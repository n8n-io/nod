import { useId, useRef, useState } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Progress } from '@base-ui/react/progress';
import type { SpeechVoice } from '../../shared/speech';
import {
  CaretDownIcon,
  DownloadSimpleIcon,
  CircleNotchIcon,
  PlayIcon,
  StopIcon,
} from '../ui/icons';
import { ActionMenuItem, ActionMenuPopup, ActionMenuRadioItem } from '../ui/action-menu';
import { ModelProviderLogo } from './models';
import { Button } from '../ui/button';
import { SearchField } from '../ui/search-field';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

export const voiceProviderNameKeys = {
  local: 'common:voicePicker.providerLocal',
  elevenlabs: 'ElevenLabs',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
} as const;

export function voiceProviderName(
  provider: keyof typeof voiceProviderNameKeys,
  t: TFunction<'common'>,
) {
  const key = voiceProviderNameKeys[provider];
  return key.startsWith('common:') ? t(key) : key;
}
export type ConnectedVoiceProvider = 'elevenlabs' | 'openrouter' | 'openai';
export interface LocalVoiceStatus {
  state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
  progress?: number;
}

export function voiceProvider(voice: SpeechVoice | string): NonNullable<SpeechVoice['source']> {
  if (typeof voice !== 'string') return voice.source ?? voiceProvider(voice.id);
  return voice.startsWith('local:')
    ? 'local'
    : voice.startsWith('openai:')
      ? 'openai'
      : voice.startsWith('elevenlabs-direct:')
        ? 'elevenlabs'
        : 'openrouter';
}

function sourceLabel(voice: SpeechVoice, t: TFunction<'common'>) {
  return voiceProvider(voice) === 'openrouter'
    ? `${voice.engine} · OpenRouter`
    : voiceProviderName(voiceProvider(voice), t);
}

export function VoiceSample({
  voice,
  loading,
  playing,
  disabled,
  menu = false,
  onPlay,
}: {
  voice?: SpeechVoice;
  loading: boolean;
  playing: boolean;
  disabled?: boolean;
  menu?: boolean;
  onPlay(): void;
}) {
  const { t } = useTranslation('common');

  const label = voice
    ? `${loading || playing ? 'Stop' : 'Play'} ${voice.name} sample, ${voice.description}`
    : t('common:voicePicker.previewVoice');
  const icon = loading ? (
    <CircleNotchIcon className="voice-preview-loading" />
  ) : playing ? (
    <StopIcon size="sm" />
  ) : (
    <PlayIcon />
  );
  const props = {
    type: 'button',
    variant: 'ghost',
    square: true,
    className: 'voice-sample',
    'aria-label': label,
    title: label,
    'aria-pressed': menu ? undefined : loading || playing,
    'data-active': loading || playing,
    onClick: onPlay,
  } as const;
  return menu ? (
    <Menu.Item nativeButton closeOnClick={false} disabled={disabled} render={<Button {...props} />}>
      {icon}
    </Menu.Item>
  ) : (
    <Button {...props} disabled={disabled}>
      {icon}
    </Button>
  );
}

export function VoicePicker({
  voices,
  value,
  open,
  disabled,
  labelledBy,
  loading,
  playing,
  error,
  local,
  preparing,
  preparationError,
  refreshing,
  providers,
  onOpenChange,
  onChange,
  onPreview,
  onStop,
  onPrepare,
  onCancelPreparation,
  onConnect,
  onRefresh,
}: {
  voices: readonly SpeechVoice[];
  value: string | null;
  open: boolean;
  disabled: boolean;
  labelledBy: string;
  loading: string | null;
  playing: string | null;
  error: string;
  local?: LocalVoiceStatus;
  preparing: boolean;
  preparationError: string;
  refreshing: boolean;
  providers: { id: ConnectedVoiceProvider; action: string }[];
  onOpenChange(open: boolean): void;
  onChange(value: string | null): void;
  onPreview(voice: string): void;
  onStop(): void;
  onPrepare(): void;
  onCancelPreparation(): void;
  onConnect(provider: ConnectedVoiceProvider): void;
  onRefresh(): void;
}) {
  const { t } = useTranslation('common');

  const [query, setQuery] = useState('');
  const id = useId();
  const search = useRef<HTMLInputElement>(null);
  const selected = voices.find((voice) => voice.id === value);
  const words = query.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim().split(/\s+/);
  const matchesText = (text: string) =>
    words.every((word) =>
      text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().includes(word),
    );
  const matches = voices.filter((voice) =>
    matchesText(
      `${voice.name} ${voice.description} ${voice.language ?? 'Multilingual'} ${voice.engine} ${sourceLabel(voice, t)}`,
    ),
  );
  const groups = [...new Set(matches.map(voiceProvider))];
  const showAutomatic =
    voices.length > 0 && matchesText('Automatic matches the conversation language');
  const showLocal = local?.state !== 'ready' && matchesText('Free voices on this device local');
  const more = providers.filter((provider) => matchesText(voiceProviderName(provider.id, t)));
  const downloading = preparing || local?.state === 'downloading';
  const progress = Math.max(0, Math.min(100, local?.progress ?? 0));
  const initializing = downloading && progress >= 100;
  return (
    <Menu.Root
      open={open}
      modal={false}
      highlightItemOnHover={false}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(next) => {
        if (next) search.current?.focus();
        else setQuery('');
      }}
    >
      <Menu.Trigger
        aria-haspopup="dialog"
        disabled={disabled}
        aria-labelledby={`${labelledBy} ${id}-value`}
        render={
          <Button
            type="button"
            variant="secondary"
            className="voice-picker-trigger"
            focusableWhenDisabled
          />
        }
        onClick={(event) => {
          if (event.detail !== 0 || disabled) return;
          event.preventBaseUIHandler();
          onOpenChange(!open);
        }}
        onKeyDown={(event) => {
          if (
            disabled ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)
          )
            return;
          event.preventBaseUIHandler();
          event.preventDefault();
          onOpenChange(true);
        }}
      >
        <span id={`${id}-value`}>
          {value === null
            ? voices.length
              ? 'Automatic'
              : t('common:voicePicker.triggerChoose')
            : (selected?.name ?? t('common:voicePicker.triggerUnavailable'))}
        </span>
        <CaretDownIcon size="xs" />
      </Menu.Trigger>
      <ActionMenuPopup
        role="dialog"
        label={t('common:voicePicker.triggerChoose')}
        className="voice-choice-menu"
      >
        <SearchField
          ref={search}
          variant="ghost"
          aria-label={t('common:voicePicker.searchAria')}
          placeholder={t('common:voicePicker.searchPlaceholder')}
          value={query}
          autoComplete="off"
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.key.length === 1 || event.key === 'Home' || event.key === 'End')
              event.stopPropagation();
          }}
          onChange={(event) => {
            onStop();
            setQuery(event.target.value);
          }}
          onClear={() => {
            onStop();
            setQuery('');
          }}
        />
        <Menu.RadioGroup
          className="menu-list"
          role="menu"
          aria-label={t('common:voicePicker.triggerChoose')}
          value={value}
          onValueChange={onChange}
          disabled={disabled}
        >
          {showAutomatic && (
            <ActionMenuRadioItem className="voice-choice" value={null} closeOnClick={false}>
              <span className="voice-picker-label">
                <span>{t('common:voicePicker.automatic')}</span>
                <small>{t('common:voicePicker.automaticHint')}</small>
              </span>
            </ActionMenuRadioItem>
          )}
          {groups.map((group) => (
            <div
              className="voice-choice-group"
              key={group}
              role="group"
              aria-label={voiceProviderName(group, t)}
            >
              <div className="voice-choice-heading">
                {group !== 'local' && <ModelProviderLogo provider={group} />}
                <span>{voiceProviderName(group, t)}</span>
              </div>
              {matches
                .filter((voice) => voiceProvider(voice) === group)
                .map((voice) => (
                  <div
                    className="voice-picker-option"
                    key={voice.id}
                    data-selected={voice.id === value}
                  >
                    <ActionMenuRadioItem
                      className="voice-choice"
                      value={voice.id}
                      label={voice.name}
                      closeOnClick={false}
                      aria-label={`Choose ${voice.name}, ${voice.description}, ${sourceLabel(voice, t)}`}
                    >
                      <span className="voice-picker-label">
                        <span>{voice.name}</span>
                        <small>{voice.description}</small>
                      </span>
                    </ActionMenuRadioItem>
                    <VoiceSample
                      voice={voice}
                      menu
                      loading={loading === voice.id}
                      playing={playing === voice.id}
                      disabled={disabled}
                      onPlay={() => onPreview(voice.id)}
                    />
                  </div>
                ))}
            </div>
          ))}
          {showLocal && (
            <div
              className="voice-download-panel"
              data-state={initializing ? 'preparing' : local?.state}
            >
              <div className="voice-download-row">
                <span className="voice-picker-label">
                  <span>{t('common:voicePicker.providerLocal')}</span>
                  <small>
                    {!local
                      ? t('common:voicePicker.unavailableOnServer')
                      : initializing
                        ? t('common:voicePicker.preparingVoices')
                        : downloading
                          ? `Downloading · ${Math.round(progress)}%`
                          : local.state === 'failed' || preparationError
                            ? t('common:voicePicker.downloadInterrupted')
                            : t('common:voicePicker.downloadSize')}
                  </small>
                </span>
                {local && (!downloading || preparing) && (
                  <ActionMenuItem
                    className="voice-download-action"
                    closeOnClick={false}
                    disabled={disabled}
                    aria-label={
                      downloading
                        ? t('common:voicePicker.cancelDownloadAria')
                        : local.state === 'failed' || preparationError
                          ? t('common:voicePicker.retryDownloadAria')
                          : t('common:voicePicker.downloadAria')
                    }
                    onClick={downloading ? onCancelPreparation : onPrepare}
                  >
                    {!downloading && <DownloadSimpleIcon size="sm" />}
                    {downloading
                      ? 'Cancel'
                      : local.state === 'failed' || preparationError
                        ? 'Retry'
                        : 'Download'}
                  </ActionMenuItem>
                )}
              </div>
              <Progress.Root
                className="voice-download-progress"
                data-active={downloading}
                aria-label={t('common:voicePicker.downloadProgressAria')}
                value={downloading ? progress : null}
                getAriaValueText={
                  initializing ? () => t('common:voicePicker.downloadedPreparing') : undefined
                }
              >
                <Progress.Indicator className="voice-download-bar" />
              </Progress.Root>
              {preparationError && (
                <p className="voice-picker-error" role="alert">
                  {preparationError}
                </p>
              )}
            </div>
          )}
          {more.length > 0 && (
            <div
              className="voice-choice-group"
              role="group"
              aria-label={t('common:voicePicker.connectionsAria')}
            >
              <div className="voice-choice-heading">
                {groups.some((group) => group !== 'local')
                  ? 'Connections'
                  : t('common:voicePicker.moreVoices')}
              </div>
              {more.map((provider) => (
                <ActionMenuItem
                  key={provider.id}
                  className="voice-provider-option"
                  disabled={disabled}
                  onClick={() => onConnect(provider.id)}
                >
                  <ModelProviderLogo provider={provider.id} />
                  <span>{voiceProviderName(provider.id, t)}</span>
                  <small>{provider.action}</small>
                </ActionMenuItem>
              ))}
            </div>
          )}
          {!matches.length && !showAutomatic && !showLocal && !more.length && (
            <p className="voice-picker-empty" role="status">
              {t('common:voicePicker.empty')}
            </p>
          )}
          <ActionMenuItem
            className="voice-refresh-option"
            closeOnClick={false}
            disabled={refreshing || disabled}
            onClick={onRefresh}
          >
            {refreshing ? t('common:voicePicker.refreshing') : t('common:voicePicker.refresh')}
          </ActionMenuItem>
          {error && (
            <p className="voice-picker-error" role="alert">
              {error}
            </p>
          )}
        </Menu.RadioGroup>
      </ActionMenuPopup>
    </Menu.Root>
  );
}
