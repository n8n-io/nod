import { useEffect, useRef, useState } from 'react';
import type { PaymentRequest } from '../../shared/contracts';
import { api } from '../lib/api';
import { originLabel } from '../lib/vault-name';
import { returnToChat } from '../lib/navigation';
import { subscribeAppEvents } from '../lib/app-events';
import { Button, ButtonLink } from '../ui/button';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { BrandMark } from '../components/brand';
import './payment.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

type PrivateFormProps = {
  id: string;
  embedded?: boolean;
  onClose?(): void;
};

function PrivateFormFrame({
  embedded,
  children,
}: {
  embedded?: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation('common');

  const Element = embedded ? 'div' : 'main';
  return (
    <Element className={embedded ? 'credential-embedded' : 'credential-page'}>
      {!embedded && (
        <a
          href="/"
          onClick={returnToChat}
          className="credential-brand"
          aria-label={t('common:nodHome')}
        >
          <BrandMark />
          <span>Nod</span>
        </a>
      )}
      {children}
    </Element>
  );
}

function BackToChat({ onClose }: { onClose?(): void }) {
  const { t } = useTranslation('common');

  return (
    <ButtonLink
      variant="secondary"
      href="/"
      onClick={(event) => {
        if (onClose) {
          event.preventDefault();
          onClose();
        } else returnToChat(event);
      }}
    >
      {t('common:app.backToChat')}
    </ButtonLink>
  );
}

export function Payment(props: PrivateFormProps) {
  return <PaymentForm key={props.id} {...props} />;
}

type PaymentStatus = 'pending' | 'entering' | 'submitted' | 'uncertain' | 'expired';

function PaymentForm({ id, embedded, onClose }: PrivateFormProps) {
  const { t } = useTranslation('common');

  const card = useRef<HTMLDivElement>(null);
  const [request, setRequest] = useState<PaymentRequest>();
  const [status, setStatus] = useState<PaymentStatus>();
  const [notEntered, setNotEntered] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const action = useRef<AbortController | null>(null);
  const updates = useRef(0);
  const path = `/api/payment-requests/${encodeURIComponent(id)}`;
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      if (action.current) return;
      const version = ++updates.current;
      try {
        const result = await api<{ status: PaymentStatus; notEntered?: boolean }>(
          `${path}/status`,
          {
            signal: controller.signal,
            cache: 'no-store',
          },
        );
        if (controller.signal.aborted || version !== updates.current) return;
        setStatus(result.status);
        setNotEntered(result.notEntered === true);
        if (result.status !== 'pending') setError('');
        if (result.status === 'pending') {
          const value = await api<PaymentRequest>(path, {
            signal: controller.signal,
            cache: 'no-store',
          });
          if (!controller.signal.aborted && version === updates.current) setRequest(value);
        }
      } catch {
        if (!controller.signal.aborted && version === updates.current)
          setError(i18n.t('common:payment.unavailable'));
      }
    };
    void refresh();
    const unsubscribe = subscribeAppEvents(undefined, {
      open: () => void refresh(),
      error() {},
      message: (event) => {
        if (JSON.parse(event.data).type === 'refresh') void refresh();
      },
    });
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      action.current?.abort();
      unsubscribe();
      window.removeEventListener('focus', onFocus);
    };
  }, [path]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || action.current || status !== 'pending') return;
    updates.current++;
    const form = event.currentTarget;
    const code = new FormData(form).get('code');
    form.reset();
    const controller = new AbortController();
    action.current = controller;
    if (embedded && card.current?.contains(document.activeElement)) card.current.focus();
    setSaving(true);
    setError('');
    try {
      const result = await api<{ ok: boolean }>(path, {
        method: 'POST',
        body: JSON.stringify({ code }),
        cache: 'no-store',
        signal: controller.signal,
      });
      if (result.ok !== true) throw new Error('Unconfirmed payment submission');
      if (!controller.signal.aborted) setStatus('submitted');
    } catch {
      if (!controller.signal.aborted) {
        setStatus('uncertain');
        setError(i18n.t('common:payment.unconfirmed'));
        try {
          const result = await api<{ status: PaymentStatus; notEntered?: boolean }>(
            `${path}/status`,
            {
              signal: controller.signal,
              cache: 'no-store',
            },
          );
          if (!controller.signal.aborted) {
            setStatus(result.status);
            setNotEntered(result.notEntered === true);
            if (result.notEntered || result.status === 'submitted' || result.status === 'entering')
              setError('');
          }
        } catch {}
      }
    } finally {
      if (!controller.signal.aborted) setSaving(false);
      if (action.current === controller) action.current = null;
    }
  }
  return (
    <PrivateFormFrame embedded={embedded}>
      <div
        className="credential-card credential-payment"
        ref={card}
        tabIndex={embedded ? -1 : undefined}
        data-analytics-private
        aria-busy={saving}
      >
        <h1>
          {notEntered
            ? t('common:payment.stoppedBeforeEntry')
            : status === 'submitted'
              ? t('common:payment.cardSubmitted')
              : status === 'uncertain'
                ? t('common:payment.resultUnknown')
                : status === 'expired'
                  ? t('common:payment.expiredTitle')
                  : t('common:payment.approve')}
        </h1>
        {saving || status === 'entering' ? (
          <Loading label={t('common:payment.submittingCard')} />
        ) : status === 'submitted' ? (
          <p>{t('common:payment.continueNote')}</p>
        ) : notEntered ? (
          <p>{t('common:payment.noValues')}</p>
        ) : status === 'uncertain' ? (
          <p>{t('common:payment.mayHaveReached')}</p>
        ) : status === 'expired' ? (
          <p>{t('common:payment.returnToCheck')}</p>
        ) : request && status === 'pending' ? (
          <form className="form-stack" autoComplete="off" onSubmit={(event) => void submit(event)}>
            <p>
              {t('common:payment.paySummary', {
                amount: request.amount,
                origin: originLabel(request.origin),
                card: request.card,
              })}
            </p>
            <p>
              {t('common:payment.cardDetailsTo', {
                destinations: new Intl.ListFormat(i18n.language, {
                  style: 'long',
                  type: 'conjunction',
                }).format(request.destinations.map(originLabel)),
              })}
            </p>
            <Field label={t('common:payment.securityCode')}>
              <Input
                name="code"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]{3,4}"
                minLength={3}
                maxLength={4}
                required
                autoFocus
                disabled={saving}
              />
            </Field>
            <Button type="submit" size="lg" disabled={saving}>
              {t('common:payment.payAmount', { amount: request.amount })}
            </Button>
          </form>
        ) : (
          !error && <Loading label={t('common:payment.openingSecure')} />
        )}
        {error && <Notice>{error}</Notice>}
        <BackToChat onClose={onClose} />
      </div>
    </PrivateFormFrame>
  );
}
