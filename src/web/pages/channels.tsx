import { useEffect, useId, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Collapsible } from '@base-ui/react/collapsible';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowSquareOutIcon,
  GearIcon,
  LinkBreakIcon,
} from '../ui/icons';
import { NodAvatar } from '../components/bot-avatar';
import { IntegrationCard } from '../components/integration-card';
import { TelegramLink, TelegramSetup } from '../components/telegram-setup';
import {
  WhatsAppSetup,
  whatsappSetupHeading,
  type WhatsAppSetupStep,
} from '../components/whatsapp-setup';
import type { ChannelProvider, ChannelSetupSummary } from '../../shared/contracts';
import { telegramState, useChannelSettings } from '../hooks/use-channel-settings';
import { channelSetupBody, telegramBotUrl } from '../lib/secondary-pages';
import { formatDateTime } from '../lib/date-format';
import { PageHeader } from '../components/page-title';
import { Checkbox } from '../ui/checkbox';
import { Button, ButtonLink } from '../ui/button';
import {
  AlertDialog,
  Dialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import './channels.css';
import '../components/app-account-manager.css';
import { IcuTrans, useTranslation } from 'react-i18next';

const providers = [
  {
    id: 'telegram' as const,
    name: 'Telegram',
    description: 'settings:channels.telegramDescription',
  },
  {
    id: 'whatsapp' as const,
    name: 'WhatsApp',
    description: 'settings:channels.whatsappDescription',
  },
];
const channelStatus = {
  'needs-setup': 'settings:channels.statusNeedsSetup',
  'connection-failed': 'settings:channels.statusConnectionFailed',
  connecting: 'settings:channels.statusConnecting',
};
const whatsappStepKeys = [
  'settings:channels.cloudStepBeforeBegin',
  'settings:channels.cloudStepNumbers',
  'settings:channels.cloudStepVerify',
  'settings:channels.cloudStepDelivery',
];

function ExternalLinkText({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      className="text-link channel-external-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ArrowSquareOutIcon />
    </a>
  );
}

function TelegramChat({ url }: { url: string }) {
  const { t } = useTranslation('common');

  const id = useId();
  return (
    <Collapsible.Root className="channel-chat" render={<section aria-labelledby={`${id}-title`} />}>
      <h3 id={`${id}-title`}>{t('settings:channels.chatFromTelegram')}</h3>
      <div className="channel-chat-actions">
        <ButtonLink href={url} target="_blank" rel="noopener noreferrer">
          {t('settings:channels.openOnComputer')}
          <ArrowSquareOutIcon aria-hidden="true" />
        </ButtonLink>
        <Collapsible.Trigger render={<Button variant="secondary" />}>
          {t('settings:channels.scanOnPhone')}
        </Collapsible.Trigger>
      </div>
      <Collapsible.Panel className="channel-chat-phone">
        <div className="channel-chat-qr" data-analytics-private>
          <QRCodeSVG
            value={url}
            size={160}
            marginSize={4}
            level="M"
            role="img"
            title={t('settings:channels.qrOpenBot')}
          />
        </div>
        <p>{t('settings:channels.scanHint')}</p>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function ChannelSetupStep({
  step,
  fields,
  onField,
  policy,
  onPolicy,
}: {
  step: number;
  fields: Record<string, string>;
  onField(name: string, value: string): void;
  policy: boolean;
  onPolicy(value: boolean): void;
}) {
  const { t } = useTranslation('common');

  const field = (name: string) => ({
    value: fields[name] ?? '',
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onField(name, event.target.value),
  });
  if (step === 0)
    return (
      <>
        <p>{t('settings:channels.cloudIntro')}</p>
        <ul className="channel-requirements">
          <li>{t('settings:channels.requirementApp')}</li>
          <li>{t('settings:channels.requirementNumber')}</li>
          <li>{t('settings:channels.requirementCallback')}</li>
        </ul>
        <p>{t('settings:channels.repliesWindow')}</p>
        <label className="channel-policy">
          <Checkbox checked={policy} required onCheckedChange={onPolicy} />
          <span>
            <IcuTrans
              i18nKey="settings:channels.policyConsent"
              t={t}
              defaultTranslation={`${t('settings:channels.policyLead')} <0>${t('settings:channels.policyTerms')}</0>.`}
              content={[
                {
                  type: ExternalLinkText,
                  props: { href: 'https://www.whatsapp.com/legal/business-solution-terms' },
                },
              ]}
            />
          </span>
        </label>
      </>
    );
  if (step === 1)
    return (
      <>
        <Field
          label={t('settings:channels.phoneNumberIdLabel')}
          hint={t('settings:channels.phoneNumberIdHint')}
        >
          <Input
            inputMode="numeric"
            pattern="[0-9]+"
            required
            autoFocus
            {...field('phoneNumberId')}
          />
        </Field>
        <Field label={t('settings:channels.numberLabel')} hint={t('settings:channels.numberHint')}>
          <Input
            inputMode="tel"
            pattern="[0-9]{7,15}"
            placeholder="351910000000"
            required
            {...field('allowedNumber')}
          />
        </Field>
      </>
    );
  if (step === 2)
    return (
      <>
        <p>{t('settings:channels.copyMeta')}</p>
        <Field label={t('settings:channels.accessTokenLabel')}>
          <Input type="password" autoComplete="off" required autoFocus {...field('accessToken')} />
        </Field>
        <Field label={t('settings:channels.appSecretLabel')}>
          <Input type="password" autoComplete="off" required {...field('appSecret')} />
        </Field>
      </>
    );
  return (
    <>
      <p>{t('settings:channels.callbackIntro')}</p>
      <Field
        label={t('settings:channels.callbackLabel')}
        hint={t('settings:channels.callbackHint')}
      >
        <Input
          type="url"
          pattern="https://.*"
          placeholder="https://your-domain.example/api/webhooks/whatsapp"
          autoFocus
          {...field('webhookUrl')}
        />
      </Field>
      <Field label={t('settings:channels.tokenLabel')} hint={t('settings:channels.tokenHint')}>
        <Input
          type="password"
          autoComplete="off"
          minLength={16}
          maxLength={256}
          pattern="[A-Za-z0-9_-]{16,256}"
          required
          {...field('verifyToken')}
        />
      </Field>
    </>
  );
}

function ChannelCard({
  provider,
  setup,
  configured,
  connected,
  busy,
  onConnect,
  onPair,
  onReconnect,
  available,
  error,
  lastMessageAt,
}: {
  provider: (typeof providers)[number];
  setup?: ChannelSetupSummary;
  configured: boolean;
  connected: boolean;
  busy: boolean;
  onConnect(): void;
  onPair(): void;
  onReconnect(): void;
  available?: boolean;
  error?: string;
  lastMessageAt?: string | null;
}) {
  const { t } = useTranslation('common');

  const needsDelivery = Boolean(
    setup?.enabled &&
    (setup.webhookStatus === 'registration_pending' ||
      (setup.mode === 'webhook' && setup.webhookStatus !== 'registered')),
  );
  const needsPairing = Boolean(
    setup?.enabled &&
    ((provider.id === 'telegram' && !setup.allowedUserId) ||
      (setup.mode === 'linked' && setup.connectionState !== 'connected')),
  );
  const retrying =
    setup?.mode === 'linked' &&
    (setup.connectionState === 'connecting' || setup.connectionState === 'disconnected');
  const status: keyof typeof channelStatus | null = connected
    ? retrying
      ? 'connecting'
      : setup?.connectionState === 'awaiting_scan'
        ? 'needs-setup'
        : available === false
          ? 'connection-failed'
          : needsDelivery || needsPairing || !configured
            ? 'needs-setup'
            : null
    : null;
  const reconnect = setup?.enabled ? (
    <Button
      variant="secondary"
      aria-label={t('settings:channels.reconnectAria', { name: provider.name })}
      disabled={busy}
      onClick={onReconnect}
    >
      {t('settings:channels.reconnect')}
    </Button>
  ) : null;
  return (
    <IntegrationCard
      id={`channel-${provider.id}`}
      className="channel-option"
      name={provider.name}
      logo={<img src={`/logos/${provider.id}.svg`} alt="" width={24} height={24} />}
      description={t(provider.description)}
      detail={
        [
          setup?.managed ? t('settings:channels.managedByServer') : '',
          error ||
            (connected && !needsDelivery && !needsPairing && lastMessageAt !== undefined
              ? lastMessageAt
                ? t('settings:channels.lastMessage', { date: formatDateTime(lastMessageAt) })
                : t('settings:channels.noMessage')
              : ''),
        ]
          .filter(Boolean)
          .join(' ') || undefined
      }
      badge={
        status && (
          <span className="channel-chip" data-status={status}>
            {t(channelStatus[status])}
          </span>
        )
      }
      actions={
        setup?.managed ? (
          reconnect
        ) : connected ? (
          <div className="channel-account-actions">
            {reconnect}
            {provider.id === 'telegram' && (needsDelivery || needsPairing) ? (
              <Button variant="secondary" disabled={busy} onClick={onPair}>
                {needsDelivery
                  ? t('settings:channels.retryConnection')
                  : t('settings:channels.finishSetup')}
                <ArrowRightIcon />
              </Button>
            ) : needsDelivery ? (
              <Dialog>
                <DialogTrigger render={<Button variant="secondary" disabled={busy} />}>
                  {t('settings:channels.finishSetup')}
                  <ArrowRightIcon />
                </DialogTrigger>
                <DialogContent>
                  <DialogTitle>
                    {t('settings:channels.finishSetupTitle', { name: provider.name })}
                  </DialogTitle>
                  <DialogDescription>
                    {setup?.webhookStatus === 'registration_pending'
                      ? t('settings:channels.restartNotice')
                      : t('settings:channels.finishCallback')}
                  </DialogDescription>
                  {setup?.webhookUrl && (
                    <div className="channel-delivery-address">
                      <span>{t('settings:channels.callbackUrl')}</span>
                      <code>{setup.webhookUrl}</code>
                    </div>
                  )}
                  {setup?.webhookStatus !== 'registration_pending' && (
                    <p>{t('settings:channels.useSavedToken')}</p>
                  )}
                </DialogContent>
              </Dialog>
            ) : null}
            <Button
              variant="ghost"
              square
              data-manage-channel={provider.id}
              title={t('settings:channels.manageAria', { name: provider.name })}
              aria-label={t('settings:channels.manageAria', { name: provider.name })}
              disabled={busy}
              onClick={onConnect}
            >
              <GearIcon aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <Button
            variant="secondary"
            aria-label={t('settings:channels.connectAria', { name: provider.name })}
            data-connect-channel={provider.id}
            disabled={busy}
            onClick={onConnect}
          >
            {t('settings:channels.connect')}
          </Button>
        )
      }
    />
  );
}

export function Channels() {
  const { t } = useTranslation('common');

  const [editing, setEditing] = useState<ChannelProvider | null>(null);
  const {
    data,
    settings,
    error,
    setError,
    loadError,
    loading,
    busy,
    pairingUrl,
    setPairingUrl,
    load,
    save,
    pairingLink,
    remove,
    reconnect,
  } = useChannelSettings({
    watchTelegram: editing === 'telegram',
    watchWhatsApp: editing === 'whatsapp',
  });
  const [step, setStep] = useState(0);
  const [fields, setFields] = useState<Record<string, string>>({});
  const whatsappCloud = fields.connection === 'cloud';
  const [policy, setPolicy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [whatsappStep, setWhatsappStep] = useState<WhatsAppSetupStep>('start');
  const [removing, setRemoving] = useState<ChannelProvider | null>(null);
  const [removeError, setRemoveError] = useState('');
  const page = useRef<HTMLDivElement>(null);
  const removeTrigger = useRef<HTMLButtonElement | null>(null);
  const setupTrigger = useRef<HTMLButtonElement | null>(null);
  const manageTitle = useRef<HTMLHeadingElement>(null);
  const returnToDisconnect = useRef(false);
  const removeProvider = useRef<ChannelProvider | null>(null);
  const channels = providers.map((provider) => {
    const setup = settings?.channels.find((item) => item.provider === provider.id);
    const live = data?.channels.find((item) => item.provider === provider.id);
    const configured = Boolean(
      data?.channels.some((item) => item.provider === provider.id && item.status === 'configured'),
    );
    return {
      provider,
      setup,
      configured,
      connected: Boolean(setup?.enabled || configured),
      available: live?.available,
      error: live?.error,
      lastMessageAt: live?.lastMessageAt,
    };
  });
  const telegramSetup = channels[0].setup;
  const telegramStatus = telegramState(telegramSetup);
  const telegramUrl = telegramBotUrl(telegramSetup?.accountHandle);
  const telegramWaiting = editing === 'telegram' && telegramStatus.waiting;
  const telegramStage =
    editing !== 'telegram'
      ? ''
      : [
          telegramSetup?.enabled,
          telegramSetup?.webhookStatus,
          telegramSetup?.allowedUserId,
          telegramWaiting,
          pairingUrl,
        ].join(':');
  useEffect(() => {
    if (telegramStage)
      document
        .querySelector<HTMLElement>('[role="dialog"] [data-telegram-primary]')
        ?.focus({ preventScroll: true });
  }, [telegramStage]);
  function close() {
    returnToDisconnect.current = false;
    setEditing(null);
    setFields({});
    setPolicy(false);
    setStep(0);
    setError('');
    setPairingUrl(null);
  }
  useEffect(() => {
    if (!settings?.ready) return;
    const openRequested = () => {
      const url = new URL(window.location.href);
      if (!url.searchParams.has('connect')) return;
      const requested = providers.find(({ id }) => id === url.searchParams.get('connect'))?.id;
      url.searchParams.delete('connect');
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
      if (requested) open(requested);
    };
    openRequested();
    window.addEventListener('popstate', openRequested);
    return () => window.removeEventListener('popstate', openRequested);
  }, [settings?.ready]);
  function open(provider: ChannelProvider) {
    setupTrigger.current =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setFields({});
    setPolicy(false);
    setError('');
    setStep(0);
    setEditing(provider);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!editing || busy || !settings?.ready) return;
    if (editing === 'whatsapp' && whatsappCloud && step < whatsappStepKeys.length - 1) {
      setStep((value) => value + 1);
      return;
    }
    const provider = editing;
    const result = await save(provider, channelSetupBody(provider, fields, policy));
    if (provider === 'telegram') {
      if (result.ok && telegramState(result.channel).paired) close();
      else if (result.ok || result.channel?.enabled) setFields({});
    } else if (result.ok) close();
  }
  async function newTelegramLink() {
    if (busy || !settings?.ready) return;
    if (!(await pairingLink('telegram'))) return;
    setFields({});
    setEditing('telegram');
  }
  async function resumeTelegram() {
    if (busy || resuming) return;
    setupTrigger.current =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setError('');
    setEditing('telegram');
    setResuming(true);
    try {
      const latest = await load();
      if (!latest?.ready) return;
      const state = telegramState(
        latest.channels.find((channel) => channel.provider === 'telegram'),
      );
      if (state.saved && !state.paired && !state.waiting) await newTelegramLink();
    } finally {
      setResuming(false);
    }
  }
  async function disconnect() {
    const provider = removing;
    if (!provider || busy) return;
    setRemoveError('');
    const failure = await remove(provider);
    if (failure === '') {
      setRemoving(null);
      close();
    } else if (failure) setRemoveError(failure);
  }
  function confirmDisconnect(provider: ChannelProvider) {
    removeTrigger.current =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    removeProvider.current = provider;
    returnToDisconnect.current = true;
    setRemoveError('');
    setRemoving(provider);
  }
  const selected = channels.find((channel) => channel.provider.id === editing);
  const managing = Boolean(
    selected?.setup?.enabled &&
    !whatsappCloud &&
    (editing === 'telegram' ? telegramStatus.paired : selected.setup.mode !== 'linked'),
  );
  function cards(items: typeof channels) {
    return (
      <div className="channel-options">
        {items.map((channel) => (
          <ChannelCard
            key={channel.provider.id}
            {...channel}
            busy={busy || resuming || (!settings?.ready && !channel.setup?.managed)}
            onConnect={() => open(channel.provider.id)}
            onPair={() =>
              channel.provider.id === 'whatsapp' ? open('whatsapp') : void resumeTelegram()
            }
            onReconnect={async () => {
              if ((await reconnect(channel.provider.id)) && channel.setup?.mode === 'linked')
                open('whatsapp');
            }}
          />
        ))}
      </div>
    );
  }
  return (
    <div className="channels-route">
      <PageHeader path="/channels" large />
      <div className="content-page secondary-page channels-page" ref={page}>
        <p className="channel-runtime-note">{t('settings:channels.runtimeNote')}</p>
        {(error || loadError) && !editing && <Notice>{error || loadError}</Notice>}
        {loadError && !editing && (
          <Button variant="secondary" disabled={loading || busy} onClick={() => void load()}>
            {loading ? t('settings:channels.retrying') : t('settings:channels.retryLoading')}
          </Button>
        )}
        {data?.error && !data.channels.some((channel) => channel.error === data.error) && (
          <Notice>{data.error}</Notice>
        )}
        {settings && !settings.ready && <Notice>{t('settings:channels.keyStoreNotice')}</Notice>}
        {!data || !settings ? (
          loading ? (
            <Loading label={t('settings:channels.checking')} />
          ) : null
        ) : (
          cards(channels)
        )}
        <AlertDialog
          open={Boolean(removing)}
          onOpenChange={(value) => {
            if (!value && !busy) setRemoving(null);
          }}
          onOpenChangeComplete={(open) => {
            if (open || editing) return;
            const trigger = removeTrigger.current;
            if (trigger?.isConnected) trigger.focus({ preventScroll: true });
            else
              (
                document.querySelector<HTMLButtonElement>('[data-channel-disconnect]') ??
                page.current?.querySelector<HTMLButtonElement>(
                  `[data-connect-channel="${removeProvider.current}"]`,
                ) ??
                document.querySelector<HTMLElement>('#workspace')
              )?.focus({ preventScroll: true });
          }}
        >
          <DialogContent
            className="channel-remove-dialog"
            aria-busy={busy}
            initialFocus={() => document.querySelector<HTMLButtonElement>('[data-keep-channel]')}
            finalFocus={false}
          >
            <DialogTitle>
              {t('settings:channels.disconnectTitle', {
                name: removing === 'whatsapp' ? 'WhatsApp' : 'Telegram',
              })}
            </DialogTitle>
            <DialogDescription>{t('settings:channels.disconnectBody')}</DialogDescription>
            {removeError && <Notice>{removeError}</Notice>}
            <DialogActions>
              <Button
                data-keep-channel
                variant="secondary"
                disabled={busy}
                onClick={() => setRemoving(null)}
              >
                {t('settings:channels.keepConnected')}
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void disconnect()}>
                {busy ? t('settings:channels.disconnecting') : t('settings:channels.disconnect')}
              </Button>
            </DialogActions>
          </DialogContent>
        </AlertDialog>
        <Dialog
          open={Boolean(editing) && !removing}
          onOpenChange={(value) => {
            if (!value && !busy && !resuming) close();
          }}
          onOpenChangeComplete={(open) => {
            if (open || removing) return;
            const trigger = setupTrigger.current;
            if (trigger?.isConnected) trigger.focus({ preventScroll: true });
            else
              (
                page.current?.querySelector<HTMLElement>(
                  '[data-manage-channel], [data-connect-channel]',
                ) ?? document.querySelector<HTMLElement>('#workspace')
              )?.focus({ preventScroll: true });
          }}
        >
          <DialogContent
            className={managing ? 'channel-wizard app-manage-dialog' : 'channel-wizard'}
            initialFocus={() => {
              const back = returnToDisconnect.current;
              returnToDisconnect.current = false;
              const disconnect = back
                ? document.querySelector<HTMLButtonElement>('[data-channel-disconnect]')
                : null;
              return disconnect ?? (managing ? manageTitle.current : true);
            }}
            finalFocus={false}
          >
            {managing ? (
              <>
                <div className="dialog-heading app-manage-heading">
                  <img src={`/logos/${editing}.svg`} alt="" width={28} height={28} />
                  <DialogTitle ref={manageTitle} tabIndex={-1}>
                    {selected?.provider.name}
                  </DialogTitle>
                </div>
                <div className="compact-account" data-analytics-private>
                  {editing === 'telegram' && (
                    <span className="app-account-avatar" aria-hidden="true">
                      <NodAvatar size="sm" paused />
                    </span>
                  )}
                  <div className="compact-account-details">
                    <span className="compact-account-name">
                      {selected?.setup?.accountName ||
                        selected?.setup?.accountHandle ||
                        t('settings:channels.yourAccount')}
                    </span>
                    {selected?.setup?.accountName && selected.setup.accountHandle && (
                      <span className="compact-account-email">{selected.setup.accountHandle}</span>
                    )}
                    <span className="app-account-status">{t('settings:apps.connected')}</span>
                  </div>
                  <div className="app-account-actions">
                    <Button
                      variant="ghost"
                      square
                      className="account-disconnect"
                      data-channel-disconnect
                      aria-label={t('settings:channels.disconnectNamed', {
                        name: selected?.provider.name ?? '',
                      })}
                      title={t('settings:channels.disconnectNamed', {
                        name: selected?.provider.name ?? '',
                      })}
                      disabled={busy}
                      onClick={() => confirmDisconnect(editing!)}
                    >
                      <LinkBreakIcon aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                {editing === 'telegram' && (
                  <div className="channel-authorized-account" data-analytics-private>
                    <span className="channel-identity-label">
                      {t('settings:channels.allowedAccount')}
                    </span>
                    <span className="compact-account-name">
                      {telegramSetup?.pairedUser || t('settings:channels.telegramAccountFallback')}
                    </span>
                    {telegramSetup?.pairedUsername && (
                      <span className="compact-account-email">
                        @{telegramSetup.pairedUsername.replace(/^@/, '')}
                      </span>
                    )}
                  </div>
                )}
                {editing === 'telegram' &&
                  !telegramSetup?.managed &&
                  (telegramStatus.waiting && pairingUrl ? (
                    <TelegramLink url={pairingUrl} title={t('settings:channels.qrLinkAnother')}>
                      {t('settings:channels.linkAnotherLead')}{' '}
                      <strong>{t('settings:channels.start')}</strong>.{' '}
                      {t('settings:channels.linkAnotherTail')}
                    </TelegramLink>
                  ) : (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void pairingLink('telegram')}
                    >
                      {t('settings:channels.linkAnother')}
                    </Button>
                  ))}
                {editing === 'telegram' && telegramUrl ? (
                  <TelegramChat key={telegramUrl} url={telegramUrl} />
                ) : editing === 'whatsapp' ? (
                  <DialogActions className="app-manage-actions">
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        setFields({ connection: 'cloud' });
                        setStep(0);
                        setPolicy(false);
                      }}
                    >
                      {t('settings:channels.updateConnection')}
                    </Button>
                  </DialogActions>
                ) : null}
              </>
            ) : editing === 'telegram' ? (
              <>
                <DialogTitle className="channel-wizard-title">
                  <img src="/logos/telegram.svg" alt="" width={24} height={24} />
                  {telegramStatus.paired ? 'Telegram' : t('settings:channels.connectTelegram')}
                </DialogTitle>
                <DialogDescription>
                  {t('settings:channels.telegramWizardDescription')}
                </DialogDescription>
                <TelegramSetup
                  setup={telegramSetup}
                  pairingUrl={pairingUrl}
                  fields={fields}
                  busy={busy || resuming}
                  error={error || loadError}
                  unavailable={!settings?.ready}
                  onField={(name, value) => setFields((current) => ({ ...current, [name]: value }))}
                  onVerify={(event) => void submit(event)}
                  onNewLink={() => void newTelegramLink()}
                />
                <DialogActions>
                  {telegramSetup?.enabled && (
                    <Button
                      variant="ghost"
                      disabled={busy || resuming}
                      onClick={() => confirmDisconnect('telegram')}
                    >
                      {t('settings:channels.disconnect')}
                    </Button>
                  )}
                  {loadError && (
                    <Button
                      variant="secondary"
                      disabled={loading || busy || resuming}
                      onClick={() => void load()}
                    >
                      {loading
                        ? t('settings:channels.retrying')
                        : t('settings:channels.retryLoading')}
                    </Button>
                  )}
                </DialogActions>
              </>
            ) : !whatsappCloud ? (
              <>
                <DialogTitle className="channel-wizard-title">
                  <img src="/logos/whatsapp.svg" alt="" width={24} height={24} />
                  {whatsappSetupHeading(whatsappStep, t).title}
                </DialogTitle>
                <DialogDescription>
                  {whatsappSetupHeading(whatsappStep, t).description}
                </DialogDescription>
                <WhatsAppSetup
                  setup={channels.find((item) => item.provider.id === 'whatsapp')?.setup}
                  busy={busy}
                  ready={Boolean(settings?.ready)}
                  error={error}
                  onSave={async (input) => (await save('whatsapp', input)).ok}
                  onRefresh={load}
                  onDisconnect={
                    selected?.setup?.managed ? undefined : () => confirmDisconnect('whatsapp')
                  }
                  onCloud={() => {
                    setFields({ connection: 'cloud' });
                    setPolicy(false);
                    setStep(0);
                  }}
                  onDone={close}
                  onPhone={selected?.setup?.managed ? undefined : () => pairingLink('whatsapp')}
                  onStep={setWhatsappStep}
                  lastMessageAt={
                    channels.find((item) => item.provider.id === 'whatsapp')?.lastMessageAt
                  }
                />
              </>
            ) : (
              <>
                <div className="channel-wizard-heading">
                  <img src="/logos/whatsapp.svg" alt="" width={24} height={24} />
                  <span>WhatsApp</span>
                  <small>
                    {t('settings:channels.stepOf', {
                      current: step + 1,
                      total: whatsappStepKeys.length,
                    })}
                  </small>
                </div>
                <DialogTitle>{t(whatsappStepKeys[step])}</DialogTitle>
                <DialogDescription>
                  {step === 0
                    ? t('settings:channels.cloudFirstDescription')
                    : t('settings:channels.cloudLaterDescription')}
                </DialogDescription>
                {error && <Notice>{error}</Notice>}
                <form onSubmit={(event) => void submit(event)}>
                  <div className="channel-wizard-step" key={`${editing}:${step}`}>
                    <ChannelSetupStep
                      step={step}
                      fields={fields}
                      onField={(name, value) =>
                        setFields((current) => ({ ...current, [name]: value }))
                      }
                      policy={policy}
                      onPolicy={setPolicy}
                    />
                  </div>
                  <DialogActions>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => (step ? setStep((value) => value - 1) : close())}
                    >
                      {step ? <ArrowLeftIcon /> : null}
                      {step ? t('settings:channels.back') : t('settings:channels.cancel')}
                    </Button>
                    <Button type="submit" disabled={busy}>
                      {busy
                        ? t('settings:channels.verifying')
                        : step === whatsappStepKeys.length - 1
                          ? t('settings:channels.verifyAndSave')
                          : t('settings:channels.continue')}
                      {!busy && step < whatsappStepKeys.length - 1 && <ArrowRightIcon />}
                    </Button>
                  </DialogActions>
                </form>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
