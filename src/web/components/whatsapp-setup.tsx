import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { ChannelLinkStatus, ChannelSetupSummary } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { CheckIcon, CircleNotchIcon } from '../ui/icons';
import { Checkbox } from '../ui/checkbox';
import { Button } from '../ui/button';
import { Notice } from '../ui/notice';
import { DialogActions } from '../ui/dialog';
import './whatsapp-setup.css';
import './models.css';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

export type WhatsAppSetupStep = 'start' | 'link' | 'linked' | 'hello' | 'done' | 'reconnect';

export function whatsappSetupHeading(step: WhatsAppSetupStep, t: TFunction<'common'>) {
  if (step === 'start' || step === 'link' || step === 'linked')
    return { title: t('common:whatsapp.connectTitle'), description: t('common:whatsapp.stepOne') };
  if (step === 'hello')
    return { title: t('common:whatsapp.linkedTitle'), description: t('common:whatsapp.stepTwo') };
  if (step === 'done')
    return {
      title: t('common:whatsapp.linkedTitle'),
      description: t('common:whatsapp.keepRunning'),
    };
  return { title: 'WhatsApp', description: t('common:whatsapp.keepRunning') };
}

function Viewfinder({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <div className="whatsapp-viewfinder" data-done={done || undefined}>
      <i data-corner="top-left" aria-hidden="true" />
      <i data-corner="top-right" aria-hidden="true" />
      <i data-corner="bottom-left" aria-hidden="true" />
      <i data-corner="bottom-right" aria-hidden="true" />
      <div className="whatsapp-viewfinder-code">
        {done ? (
          <span className="whatsapp-viewfinder-check">
            <CheckIcon size="2xl" aria-hidden="true" />
          </span>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

function Waiting({ spinner = true, children }: { spinner?: boolean; children: ReactNode }) {
  return (
    <p className="whatsapp-pill" role="status">
      {spinner && <CircleNotchIcon className="whatsapp-spinner" aria-hidden="true" />}
      {children}
    </p>
  );
}

export function WhatsAppSetup({
  setup,
  busy,
  ready,
  error,
  onSave,
  onRefresh,
  onCloud,
  onDone,
  onDisconnect,
  onPhone,
  onStep,
  lastMessageAt,
}: {
  setup?: ChannelSetupSummary;
  busy: boolean;
  ready: boolean;
  error: string;
  onSave(input: { mode: 'linked'; policyConfirmed: true }): Promise<boolean>;
  onRefresh(): Promise<unknown>;
  onCloud?(): void;
  onDone(): void;
  onDisconnect?(): void;
  onPhone?(): Promise<string | null>;
  onStep?(step: WhatsAppSetupStep): void;
  lastMessageAt?: string | null;
}) {
  const { t } = useTranslation('common');

  const [policy, setPolicy] = useState(false);
  const [phoneUrl, setPhoneUrl] = useState<string | null>(null);
  const [link, setLink] = useState<ChannelLinkStatus>();
  const [failure, setFailure] = useState('');
  const [restarting, setRestarting] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [justLinked, setJustLinked] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [sawPairing, setSawPairing] = useState(false);
  const currentLink = useRef<ChannelLinkStatus | undefined>(undefined);
  const visible = useRef(false);
  const restartPending = useRef(false);
  const revision = useRef(0);
  const sawCode = useRef(false);
  const saved = Boolean(setup?.enabled && setup.mode === 'linked');
  async function cancel(link?: ChannelLinkStatus) {
    if (setup?.managed) return;
    if (!link?.pairingId || link.state === 'connected') return;
    await api('/api/channel-settings/whatsapp/pairing', {
      method: 'DELETE',
      body: JSON.stringify({ pairingId: link.pairingId }),
    })
      .then(() => onRefresh())
      .catch(() => {});
  }
  useEffect(() => {
    if (!saved) return;
    visible.current = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const version = revision.current;
      try {
        if (restartPending.current) return;
        const next = await api<ChannelLinkStatus>('/api/channel-settings/whatsapp/pairing', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          cache: 'no-store',
        });
        if (controller.signal.aborted || restartPending.current || version !== revision.current)
          return;
        setLink(next);
        setFailure('');
        if (next.state === 'connected' && currentLink.current?.state !== 'connected')
          void onRefresh();
        currentLink.current = next;
      } catch (cause) {
        if (!controller.signal.aborted && !restartPending.current && version === revision.current) {
          setLink((current) => (current ? { ...current, qr: undefined } : current));
          setFailure(errorMessage(cause));
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 2000);
      }
    }
    void poll();
    return () => {
      visible.current = false;
      controller.abort();
      clearTimeout(timer);
      void cancel(currentLink.current);
    };
  }, [saved]);

  const state = link?.state ?? setup?.connectionState ?? 'connecting';
  const hasAccount = state === 'connected' || Boolean(link?.accountHandle || setup?.accountHandle);
  const canRestart = state === 'failed' || state === 'expired' || state === 'logged_out' || stuck;

  useEffect(() => {
    setStuck(false);
    if (state === 'awaiting_scan') sawCode.current = true;
    if (state === 'connected' && sawCode.current) {
      sawCode.current = false;
      setJustLinked(true);
    }
    if (state !== 'disconnected') return;
    const timer = setTimeout(() => setStuck(true), 20_000);
    return () => clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (!justLinked) return;
    const timer = setTimeout(() => setJustLinked(false), 1500);
    return () => clearTimeout(timer);
  }, [justLinked]);

  useEffect(() => {
    const expiresAt = link?.expiresAt;
    if (!link?.qr || !expiresAt) return;
    const timer = setTimeout(
      () => {
        setLink((current) =>
          current?.expiresAt === expiresAt ? { ...current, qr: undefined } : current,
        );
      },
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [link?.qr, link?.expiresAt]);

  const waitingPhone = Boolean(
    setup?.pairingExpiresAt && Date.parse(setup.pairingExpiresAt) > Date.now(),
  );
  useEffect(() => {
    if (pairing && waitingPhone) setSawPairing(true);
  }, [pairing, waitingPhone]);
  const paired = pairing && sawPairing && !setup?.pairingExpiresAt;
  const pairingExpired = pairing && sawPairing && !waitingPhone && !paired;

  const step: WhatsAppSetupStep = !saved
    ? 'start'
    : justLinked
      ? 'linked'
      : state === 'connected'
        ? (lastMessageAt &&
            (!link?.linkedAt || Date.parse(lastMessageAt) >= Date.parse(link.linkedAt))) ||
          paired
          ? 'done'
          : 'hello'
        : hasAccount
          ? 'reconnect'
          : 'link';
  useLayoutEffect(() => onStep?.(step), [step]);

  async function restart() {
    const pairingId = currentLink.current?.pairingId;
    if (busy || restartPending.current || !pairingId) return;
    restartPending.current = true;
    revision.current++;
    setRestarting(true);
    setLink((current) => (current ? { ...current, qr: undefined } : current));
    try {
      const next = await api<ChannelLinkStatus>('/api/channel-settings/whatsapp/pairing', {
        method: 'POST',
        body: JSON.stringify({ pairingId }),
      });
      currentLink.current = next;
      if (!visible.current) {
        await cancel(next);
        return;
      }
      setLink(next);
      setFailure('');
      await onRefresh();
    } catch (cause) {
      if (visible.current) setFailure(errorMessage(cause));
    } finally {
      restartPending.current = false;
      if (visible.current) setRestarting(false);
    }
  }

  const accountName =
    link?.accountName || setup?.accountName || t('common:whatsapp.defaultAccountName');
  const accountHandle = link?.accountHandle || setup?.accountHandle;
  const linkedNumber = accountHandle?.replace(/^\+/, '');
  const chatUrl =
    linkedNumber && /^\d{7,15}$/.test(linkedNumber) ? `https://wa.me/${linkedNumber}` : undefined;
  async function pairPhone() {
    if (!onPhone) return;
    setPairing(true);
    setSawPairing(false);
    setPhoneUrl(await onPhone());
  }
  const qr = link?.qr && link.expiresAt && Date.parse(link.expiresAt) > Date.now() ? link.qr : '';
  const rescan = Boolean(qr && state === 'awaiting_scan' && link?.rescan);
  const problem = canRestart
    ? (link?.error ??
      (state === 'expired'
        ? t('common:whatsapp.expiredQr')
        : state === 'logged_out'
          ? t('common:whatsapp.loggedOut')
          : t('common:whatsapp.couldNotConnect')))
    : '';
  const startAgain = canRestart && (
    <Button
      type="button"
      onClick={() => void restart()}
      disabled={busy || restarting || !link?.pairingId}
    >
      {restarting ? t('common:whatsapp.preparing') : t('common:whatsapp.startAgain')}
    </Button>
  );
  const footer = (
    <div className="whatsapp-setup-footer">
      <span>
        {step === 'done' && (
          <>
            {t('common:whatsapp.nodNumberFooter')}
            <br />
            <strong>{accountHandle}</strong> · {accountName}
          </>
        )}
      </span>
      {onDisconnect && (
        <Button type="button" variant="ghost" disabled={busy || restarting} onClick={onDisconnect}>
          {t('common:whatsapp.disconnect')}
        </Button>
      )}
      <Button type="button" onClick={onDone}>
        {t('common:whatsapp.done')}
      </Button>
    </div>
  );

  return (
    <div className="channel-wizard-step whatsapp-setup" data-analytics-private>
      {(error || failure) && <Notice>{error || failure}</Notice>}
      {step === 'start' ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (policy) void onSave({ mode: 'linked', policyConfirmed: true });
          }}
        >
          <p>
            <strong>{t('common:whatsapp.howTitle')}</strong> {t('common:whatsapp.howLead')}{' '}
            <strong>{t('common:whatsapp.messageYourself')}</strong>
            {t('common:whatsapp.howTail')}
          </p>
          <p>
            <strong>{t('common:whatsapp.goodTitle')}</strong> {t('common:whatsapp.goodText')}
          </p>
          <label className="channel-policy whatsapp-consent">
            <Checkbox checked={policy} required disabled={busy} onCheckedChange={setPolicy} />
            <span>
              {t('common:whatsapp.consentLead')}{' '}
              <a
                href="https://www.whatsapp.com/legal/terms-of-service"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('common:whatsapp.terms')}
              </a>
              .
            </span>
          </label>
          <DialogActions>
            <Button type="submit" disabled={busy || !ready || !policy}>
              {busy ? t('common:whatsapp.preparing') : t('common:whatsapp.showQr')}
            </Button>
          </DialogActions>
          {onCloud && (
            <Button type="button" variant="ghost" disabled={busy} onClick={onCloud}>
              {t('common:whatsapp.useCloud')}
            </Button>
          )}
        </form>
      ) : step === 'link' || step === 'linked' ? (
        <>
          <ol className="whatsapp-link-steps" data-done={step === 'linked' || undefined}>
            <li>
              <span className="whatsapp-step-marker">
                {step === 'linked' ? <CheckIcon size="sm" aria-hidden="true" /> : 1}
              </span>
              <span>{t('common:whatsapp.stepPhone')}</span>
            </li>
            <li>
              <span className="whatsapp-step-marker">
                {step === 'linked' ? <CheckIcon size="sm" aria-hidden="true" /> : 2}
              </span>
              <div>
                {t('common:whatsapp.stepDevicesLead')}{' '}
                <strong>{t('common:whatsapp.linkedDevices')}</strong>.
                <dl className="whatsapp-paths">
                  <dt>iPhone</dt>
                  <dd>{t('common:whatsapp.pathIphone')}</dd>
                  <dt>Android</dt>
                  <dd>{t('common:whatsapp.pathAndroid')}</dd>
                </dl>
              </div>
            </li>
            <li>
              <span className="whatsapp-step-marker">
                {step === 'linked' ? <CheckIcon size="sm" aria-hidden="true" /> : 3}
              </span>
              <span>
                {t('common:whatsapp.stepScanLead')}{' '}
                <strong>{t('common:whatsapp.linkADevice')}</strong>{' '}
                {t('common:whatsapp.stepScanTail')}
              </span>
            </li>
          </ol>
          <section
            className="whatsapp-panel"
            data-done={step === 'linked' || undefined}
            data-attention={rescan || undefined}
          >
            <Viewfinder done={step === 'linked'}>
              {qr && state === 'awaiting_scan' ? (
                <QRCodeSVG
                  className="whatsapp-qr"
                  value={qr}
                  size={128}
                  marginSize={0}
                  level="M"
                  title={t('common:whatsapp.qrLinkTitle')}
                />
              ) : (
                <CircleNotchIcon className="whatsapp-spinner" size="lg" aria-hidden="true" />
              )}
            </Viewfinder>
            {step === 'linked' ? (
              <p className="whatsapp-pill" role="status">
                {t('common:whatsapp.linkedAs', { name: accountName })}
              </p>
            ) : problem ? (
              <p className="whatsapp-pill" role="status">
                {problem}
              </p>
            ) : rescan ? (
              <p className="whatsapp-pill" role="status" data-attention>
                {t('common:whatsapp.scanAgain')}
              </p>
            ) : (
              <Waiting spinner={Boolean(qr && state === 'awaiting_scan')}>
                {qr && state === 'awaiting_scan'
                  ? t('common:whatsapp.waitingScan')
                  : sawCode.current
                    ? t('common:whatsapp.linkingProgress')
                    : t('common:whatsapp.connecting')}
              </Waiting>
            )}
          </section>
          {step === 'linked' ? (
            <p className="whatsapp-setup-hint">{t('common:whatsapp.movingOn')}</p>
          ) : startAgain ? (
            <DialogActions>{startAgain}</DialogActions>
          ) : (
            link?.pairingId && (
              <p className="whatsapp-setup-hint">{t('common:whatsapp.closingCancels')}</p>
            )
          )}
        </>
      ) : step === 'hello' || step === 'done' ? (
        <>
          {step === 'hello' && (
            <div className="whatsapp-number">
              <span>
                <strong>{t('common:whatsapp.nodNumber')}</strong> {accountHandle} · {accountName}
              </span>
              {onPhone && !pairing && (
                <span>
                  {t('common:whatsapp.notYourNumber')}{' '}
                  <button
                    type="button"
                    className="text-link"
                    disabled={busy}
                    onClick={() => void pairPhone()}
                  >
                    {t('common:whatsapp.pairPhone')}
                  </button>
                </span>
              )}
            </div>
          )}
          <section className="whatsapp-panel" data-done={step === 'done' || undefined}>
            <h3>
              {step === 'hello'
                ? pairing
                  ? t('common:whatsapp.pairPhone')
                  : t('common:whatsapp.helloTitle')
                : paired
                  ? t('common:whatsapp.phonePaired')
                  : t('common:whatsapp.gotMessage')}
            </h3>
            <Viewfinder done={step === 'done'}>
              {(pairing ? phoneUrl : chatUrl) ? (
                <QRCodeSVG
                  className="whatsapp-qr"
                  value={(pairing ? phoneUrl : chatUrl)!}
                  size={128}
                  marginSize={0}
                  level="H"
                  title={
                    pairing ? t('common:whatsapp.qrPairTitle') : t('common:whatsapp.qrChatTitle')
                  }
                  imageSettings={{ src: '/favicon.png', height: 32, width: 32, excavate: true }}
                />
              ) : (
                <CircleNotchIcon className="whatsapp-spinner" size="lg" aria-hidden="true" />
              )}
            </Viewfinder>
            {step === 'done' ? (
              paired ? (
                <p>
                  {t('common:whatsapp.repliesFromLead')} <strong>{accountHandle}</strong>
                  {t('common:whatsapp.repliesFromTail')}
                </p>
              ) : (
                <p>
                  {t('common:whatsapp.allSetLead')}{' '}
                  <strong>{t('common:whatsapp.messageYourself')}</strong>
                  {t('common:whatsapp.allSetTail')}
                </p>
              )
            ) : (
              <>
                <ol className="whatsapp-hello-steps">
                  <li>
                    <span>1</span>
                    {t('common:whatsapp.scanCamera')}
                  </li>
                  <li>
                    <span>2</span>
                    {pairing ? t('common:whatsapp.sendCode') : t('common:whatsapp.openWhatsapp')}
                  </li>
                  <li>
                    <span>3</span>
                    {pairing ? t('common:whatsapp.chatWithNod') : t('common:whatsapp.sendHi')}
                  </li>
                </ol>
                {pairingExpired ? (
                  <p className="whatsapp-pill" role="status">
                    {t('common:whatsapp.codeExpired')}
                  </p>
                ) : (
                  <Waiting spinner={Boolean(pairing ? phoneUrl : chatUrl)}>
                    {pairing
                      ? t('common:whatsapp.waitingPhone')
                      : t('common:whatsapp.waitingMessage')}
                  </Waiting>
                )}
              </>
            )}
          </section>
          {step === 'hello' && pairing ? (
            <p className="whatsapp-setup-hint">
              {t('common:whatsapp.pairHint')}
              <br />
              {pairingExpired && (
                <>
                  <button
                    type="button"
                    className="text-link"
                    disabled={busy}
                    onClick={() => void pairPhone()}
                  >
                    {t('common:whatsapp.newCode')}
                  </button>
                  {' · '}
                </>
              )}
              <button type="button" className="text-link" onClick={() => setPairing(false)}>
                {t('common:whatsapp.ownNumberBack')}
              </button>
            </p>
          ) : (
            chatUrl &&
            (step === 'done' ? (
              <a
                className="text-link whatsapp-setup-link"
                href={chatUrl}
                target="_blank"
                rel="noreferrer"
              >
                {t('common:whatsapp.openOnComputer')}
              </a>
            ) : (
              <p className="whatsapp-setup-hint">
                {t('common:whatsapp.alsoSayHiLead')}{' '}
                <strong>{t('common:whatsapp.messageYourself')}</strong>
                <br />
                {t('common:whatsapp.alsoSayHiMid')}{' '}
                <a href={chatUrl} target="_blank" rel="noreferrer">
                  {t('common:whatsapp.alsoSayHiLink')}
                </a>
                .
              </p>
            ))
          )}
          {step === 'done' &&
            !paired &&
            (phoneUrl && waitingPhone ? (
              <div className="whatsapp-setup-phone">
                <div className="whatsapp-setup-qr">
                  <QRCodeSVG
                    value={phoneUrl}
                    size={152}
                    marginSize={4}
                    level="M"
                    title={t('common:whatsapp.openOnOtherPhone')}
                  />
                </div>
                <p>{t('common:whatsapp.otherPhoneHint')}</p>
              </div>
            ) : (
              <>
                {setup?.pairedUser && (
                  <p>{t('common:whatsapp.alsoFrom', { user: setup.pairedUser })}</p>
                )}
                {onPhone && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => setPhoneUrl(await onPhone())}
                  >
                    {t('common:whatsapp.writeFromAnother')}
                  </Button>
                )}
              </>
            ))}
          {footer}
        </>
      ) : (
        <>
          <div className="whatsapp-connected-identity">
            <strong>{accountName}</strong>
            {accountHandle && <span>{accountHandle}</span>}
          </div>
          {problem ? (
            <Notice>{problem}</Notice>
          ) : (
            <Waiting>
              {state === 'disconnected'
                ? (link?.error ?? t('common:whatsapp.disconnected'))
                : t('common:whatsapp.connecting')}
            </Waiting>
          )}
          <DialogActions>
            {onDisconnect && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy || restarting}
                onClick={onDisconnect}
              >
                {t('common:whatsapp.disconnect')}
              </Button>
            )}
            {startAgain}
          </DialogActions>
        </>
      )}
    </div>
  );
}
