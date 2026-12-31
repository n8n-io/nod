import { useRef, useState } from 'react';
import { regexes } from 'zod';
import {
  communityLinks,
  updatesEmailConsent,
  type OnboardingProfile,
} from '../../../../shared/onboarding';
import { onboardingPersonProperties } from '../../../../shared/onboarding-analytics';
import { ArrowUpRightIcon } from '../../../ui/icons';
import { ServiceLogo } from '../../../components/service-logo';
import { Checkbox } from '../../../ui/checkbox';
import { Input } from '../../../ui/input';
import { api, errorMessage } from '../../../lib/api';
import { analyticsForCurrentSession, captureAnalytics } from '../../../lib/analytics';
import type { StepProps } from '..';
import { Bubble, Footer, Messages } from '../motion';
import { readStored } from '../storage';
import './join.css';
import { useTranslation } from 'react-i18next';
import i18n from '../../../lib/i18n';

export function Join({ onNext, onBack, nextLabel, updatesEmail, usageShared }: StepProps) {
  const { t } = useTranslation('common');

  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{
    field: 'email' | 'consent' | 'server';
    message: string;
  } | null>(null);
  const submitting = useRef(false);
  const canSubscribe = Boolean(updatesEmail && usageShared);
  const address = email.trim();

  async function advance(retry = false) {
    if (submitting.current) return;
    if (!canSubscribe || !address || (error?.field === 'server' && !retry)) return onNext();
    if (address.length > 254 || !regexes.email.test(address)) {
      setError({ field: 'email', message: i18n.t('common:onboarding.join.invalidEmail') });
      return;
    }
    if (!consent) {
      setError({ field: 'consent', message: i18n.t('common:onboarding.join.consentRequired') });
      return;
    }
    submitting.current = true;
    setSaving(true);
    setError(null);
    const capture = analyticsForCurrentSession();
    try {
      const about = readStored<{ current?: string; profile?: OnboardingProfile }>('about');
      const currentProfile =
        about?.current === 'done' &&
        Array.isArray(about.profile?.roles) &&
        Array.isArray(about.profile?.jobs)
          ? onboardingPersonProperties(about.profile)
          : undefined;
      const sharedProfile =
        readStored<ReturnType<typeof onboardingPersonProperties>>('about-shared');
      const profile =
        currentProfile &&
        sharedProfile &&
        JSON.stringify(currentProfile) === JSON.stringify(sharedProfile)
          ? currentProfile
          : undefined;
      await api('/api/onboarding/updates-email', {
        method: 'POST',
        body: JSON.stringify({ email: address, consent: true, ...(profile ? { profile } : {}) }),
      });
      capture('onboarding_updates_email_submitted');
      onNext();
    } catch (cause) {
      setError({ field: 'server', message: errorMessage(cause) });
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="ob-step ob-join">
      <Messages
        className="ob-join-intro"
        items={[
          <Bubble>
            {canSubscribe ? (
              <>
                <strong>{t('common:onboarding.join.title')}</strong>{' '}
                {t('common:onboarding.join.body')}
              </>
            ) : (
              <>{t('common:onboarding.join.communityIntro')}</>
            )}
          </Bubble>,
          <Bubble>{t('common:onboarding.join.reportBug')}</Bubble>,
        ]}
      />
      {canSubscribe && (
        <div className="ob-join-card" data-analytics-private>
          <form
            className="ob-join-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void advance();
            }}
            onKeyDown={(event) => {
              if (
                event.key !== 'Enter' ||
                !(event.target as Element).matches('input, [role="checkbox"]')
              )
                return;
              event.preventDefault();
              void advance();
            }}
          >
            <div className="ob-join-field">
              <label className="field-label" htmlFor="ob-join-email">
                {t('common:onboarding.join.emailLabel')}{' '}
                <span className="ob-join-optional">{t('common:onboarding.join.optional')}</span>
              </label>
              <Input
                id="ob-join-email"
                type="email"
                autoComplete="email"
                placeholder={t('common:onboarding.join.emailPlaceholder')}
                value={email}
                disabled={saving}
                aria-invalid={error?.field === 'email'}
                aria-describedby={error?.field === 'email' ? 'ob-join-error' : undefined}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError(null);
                }}
              />
            </div>
            <label className="ob-join-consent">
              <Checkbox
                checked={consent}
                disabled={saving}
                aria-invalid={error?.field === 'consent'}
                aria-describedby={error?.field === 'consent' ? 'ob-join-error' : undefined}
                onCheckedChange={(checked) => {
                  setConsent(checked);
                  setError(null);
                }}
              />
              <span>
                {updatesEmailConsent.text}{' '}
                <a href={updatesEmailConsent.privacyUrl} target="_blank" rel="noreferrer">
                  {t('common:onboarding.welcome.privacyPolicy')}
                </a>
              </span>
            </label>
            {error && (
              <p id="ob-join-error" className="ob-join-feedback ob-join-error" role="alert">
                {error.message}
                {error.field === 'server' && (
                  <button
                    type="button"
                    className="text-link ob-join-retry"
                    onClick={() => void advance(true)}
                  >
                    {t('common:tryAgain')}
                  </button>
                )}
              </p>
            )}
          </form>
        </div>
      )}
      {canSubscribe && (
        <p className="ob-join-consent-note">{t('common:onboarding.join.unsubscribeNote')}</p>
      )}
      <div className="ob-join-community" data-analytics-public>
        <div className="ob-join-links">
          <a
            href={communityLinks.discord}
            target="_blank"
            rel="noreferrer"
            onClick={() => captureAnalytics('onboarding_community_opened', { channel: 'discord' })}
          >
            <ServiceLogo slug="discord" logoUrl="/logos/discord.svg" size="md" />
            <span>{t('common:onboarding.join.discord')}</span>
            <ArrowUpRightIcon aria-hidden="true" />
          </a>
          <a
            href={communityLinks.forum}
            target="_blank"
            rel="noreferrer"
            onClick={() => captureAnalytics('onboarding_community_opened', { channel: 'forum' })}
          >
            <ServiceLogo slug="n8n" logoUrl="/logos/n8n.svg" size="md" />
            <span>{t('common:onboarding.join.forum')}</span>
            <ArrowUpRightIcon aria-hidden="true" />
          </a>
        </div>
      </div>
      <Footer
        onBack={onBack}
        onSkip={canSubscribe && address && error?.field !== 'server' ? onNext : undefined}
        skipLabel={t('common:onboarding.join.skip')}
        onNext={() => void advance()}
        nextLabel={
          error?.field === 'server'
            ? t('common:onboarding.join.continueWithoutSubscribing')
            : (nextLabel ?? t('common:onboarding.continue'))
        }
        busy={saving}
      />
    </section>
  );
}
