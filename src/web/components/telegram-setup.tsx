import { useState } from 'react';
import { CheckIcon, ArrowSquareOutIcon, CircleNotchIcon } from '../ui/icons';
import { QRCodeSVG } from 'qrcode.react';
import type { ChannelSetupSummary } from '../../shared/contracts';
import { telegramState } from '../hooks/use-channel-settings';
import { Button, ButtonLink } from '../ui/button';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import './telegram-setup.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

export function TelegramLink({
  url,
  title,
  children,
}: {
  url: string;
  title: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation('common');

  return (
    <div className="telegram-setup-link">
      <div className="telegram-setup-qr" data-analytics-private>
        <QRCodeSVG value={url} size={152} marginSize={4} level="M" title={title} />
      </div>
      <div>
        <p>{children}</p>
        <ButtonLink
          variant="secondary"
          data-telegram-primary
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('common:telegram.openApp')}
          <ArrowSquareOutIcon size="sm" />
        </ButtonLink>
      </div>
    </div>
  );
}

export function TelegramSetup({
  setup,
  pairingUrl,
  fields,
  busy,
  error,
  unavailable = false,
  onField,
  onVerify,
  onNewLink,
}: {
  setup?: ChannelSetupSummary;
  pairingUrl: string | null;
  fields: Record<string, string>;
  busy: boolean;
  error: string;
  unavailable?: boolean;
  onField(name: string, value: string): void;
  onVerify(event: React.FormEvent): void;
  onNewLink(): void;
}) {
  const { t } = useTranslation('common');

  const [hasToken, setHasToken] = useState(false);
  const [tokenError, setTokenError] = useState('');
  const [copyResult, setCopyResult] = useState<{ url: string; ok: boolean }>();
  const state = telegramState(setup);
  const disabled = busy || unavailable;
  const current = state.saved ? 3 : hasToken ? 2 : 1;
  const liveUrl = state.waiting ? pairingUrl : null;
  let pairingCommand = '';
  if (liveUrl && setup?.accountHandle) {
    try {
      const target = new URL(liveUrl);
      const code = target.searchParams.get('start');
      if (
        target.origin === 'https://t.me' &&
        !target.username &&
        !target.password &&
        !target.hash &&
        target.pathname.toLowerCase() === `/${setup.accountHandle.slice(1).toLowerCase()}` &&
        [...target.searchParams].length === 1 &&
        code &&
        /^[A-Za-z0-9_-]{32}$/.test(code)
      )
        pairingCommand = `/start ${code}`;
    } catch {}
  }
  const steps = [
    t('common:telegram.stepCreate'),
    t('common:telegram.stepToken'),
    t('common:telegram.stepLink'),
  ];
  const setupError =
    error || (unavailable && !state.paired && !setup?.managed ? t('common:telegram.keyStore') : '');

  function verify(event: React.FormEvent) {
    event.preventDefault();
    if (disabled) return;
    if (!fields.botToken?.trim()) {
      setTokenError(i18n.t('common:telegram.tokenFirst'));
      return;
    }
    setTokenError('');
    onVerify(event);
  }

  return (
    <div className="telegram-setup">
      {setupError && <Notice>{setupError}</Notice>}
      {setup?.managed && <p>{t('common:telegram.managedNote')}</p>}
      {state.paired || setup?.managed ? null : (
        <ol className="telegram-setup-steps">
          {steps.map((title, index) => {
            const step = index + 1;
            const active = current === step;
            const done = current > step;
            return (
              <li
                key={title}
                data-state={done ? 'done' : active ? 'active' : 'next'}
                aria-current={active ? 'step' : undefined}
              >
                <span className="telegram-setup-marker" aria-hidden="true">
                  {done ? <CheckIcon size="sm" /> : step}
                </span>
                <div className="telegram-setup-step">
                  <strong>{title}</strong>
                  {active && step === 1 && (
                    <div className="telegram-setup-content">
                      <TelegramLink
                        url="https://t.me/BotFather"
                        title={i18n.t('common:telegram.qrBotfather')}
                      >
                        {i18n.t('common:telegram.openBotfatherLead')} <strong>@BotFather</strong>{' '}
                        {i18n.t('common:telegram.openBotfatherTail')}
                      </TelegramLink>
                      <p>
                        {i18n.t('common:telegram.sendNewbotLead')} <code>/newbot</code>{' '}
                        {i18n.t('common:telegram.sendNewbotTail')}
                      </p>
                      <Button
                        data-telegram-token-step
                        onClick={() => {
                          setTokenError('');
                          setHasToken(true);
                        }}
                      >
                        {i18n.t('common:telegram.haveToken')}
                      </Button>
                    </div>
                  )}
                  {active && step === 2 && (
                    <form className="telegram-setup-content" onSubmit={verify}>
                      <p>{i18n.t('common:telegram.pasteToken')}</p>
                      <Field label={i18n.t('common:telegram.botTokenLabel')}>
                        <Input
                          type="password"
                          autoComplete="off"
                          autoFocus
                          required
                          spellCheck={false}
                          placeholder="123456789:AAF…"
                          aria-invalid={Boolean(tokenError) || undefined}
                          data-analytics-private
                          value={fields.botToken ?? ''}
                          disabled={disabled}
                          onChange={(event) => {
                            setTokenError('');
                            onField('botToken', event.target.value);
                          }}
                          onPaste={(event) => {
                            const text = event.clipboardData.getData('text/plain');
                            if (!/[\r\n]/.test(text)) return;
                            event.preventDefault();
                            const input = event.currentTarget;
                            input.setRangeText(
                              text.replace(/[\r\n]+/g, ' '),
                              input.selectionStart ?? input.value.length,
                              input.selectionEnd ?? input.value.length,
                              'end',
                            );
                            setTokenError('');
                            onField('botToken', input.value);
                          }}
                        />
                      </Field>
                      {tokenError && <p role="alert">{tokenError}</p>}
                      <div className="telegram-setup-actions">
                        <Button type="submit" disabled={disabled}>
                          {busy ? 'Connecting…' : i18n.t('common:telegram.connectBot')}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            setTokenError('');
                            setHasToken(false);
                          }}
                        >
                          {i18n.t('common:back')}
                        </Button>
                      </div>
                    </form>
                  )}
                  {active && step === 3 && (
                    <div className="telegram-setup-content">
                      {state.needsDelivery ? (
                        <>
                          <p>{i18n.t('common:telegram.savedNotReceiving')}</p>
                          <Button data-telegram-primary disabled={disabled} onClick={onNewLink}>
                            {busy ? 'Connecting…' : i18n.t('common:telegram.retryConnection')}
                          </Button>
                        </>
                      ) : (
                        <>
                          {liveUrl ? (
                            <>
                              <TelegramLink url={liveUrl} title={i18n.t('common:telegram.qrPair')}>
                                {i18n.t('common:telegram.openBotLead')}{' '}
                                <strong>{i18n.t('common:telegram.start')}</strong>.
                              </TelegramLink>
                              {pairingCommand && (
                                <div data-analytics-private>
                                  <Button
                                    variant="ghost"
                                    disabled={disabled}
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(pairingCommand);
                                        setCopyResult({ url: liveUrl, ok: true });
                                      } catch {
                                        setCopyResult({ url: liveUrl, ok: false });
                                      }
                                    }}
                                  >
                                    {copyResult?.url === liveUrl && copyResult.ok
                                      ? 'Copied'
                                      : i18n.t('common:telegram.copyPairing')}
                                  </Button>

                                  {copyResult?.url === liveUrl && !copyResult.ok && (
                                    <Input
                                      aria-label={i18n.t('common:telegram.pairingCommandAria')}
                                      readOnly
                                      value={pairingCommand}
                                    />
                                  )}
                                </div>
                              )}
                              <p className="telegram-setup-waiting" role="status">
                                <CircleNotchIcon size="sm" aria-hidden="true" />
                                {i18n.t('common:telegram.waitingStart')}
                              </p>
                              <p>{i18n.t('common:telegram.linkExpires')}</p>
                            </>
                          ) : (
                            <>
                              <p>
                                {state.expired
                                  ? i18n.t('common:telegram.codeExpired')
                                  : i18n.t('common:telegram.getCodeHint')}
                              </p>
                              <Button data-telegram-primary disabled={disabled} onClick={onNewLink}>
                                {busy
                                  ? i18n.t('common:telegram.creatingCode')
                                  : i18n.t('common:telegram.newCode')}
                              </Button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
