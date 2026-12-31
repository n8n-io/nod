import { useEffect, type CSSProperties } from 'react';
import { dataSharingDetailsUrl } from '../../../components/data-sharing';
import { LockKeyIcon, CursorIcon, ShieldCheckIcon, PaperPlaneTiltIcon } from '../../../ui/icons';
import { Button } from '../../../ui/button';
import { desktopRuntimeAvailable } from '../../../lib/desktop';
import { legalLinks } from '../../../../shared/onboarding';
import type { StepProps } from '..';
import './welcome.css';
import { IcuTrans, useTranslation } from 'react-i18next';
import i18n from '../../../lib/i18n';

function differentiators(local: boolean) {
  return [
    {
      icon: CursorIcon,
      title: i18n.t('common:onboarding.welcome.point1Title'),
      text: i18n.t('common:onboarding.welcome.point1Text'),
    },
    {
      icon: PaperPlaneTiltIcon,
      title: i18n.t('common:onboarding.welcome.point2Title'),
      text: i18n.t('common:onboarding.welcome.point2Text', {
        page: `${i18n.t('common:settings')} > ${i18n.t('settings:sections.general')}`,
      }),
    },
    {
      icon: LockKeyIcon,
      title: i18n.t(
        local
          ? 'common:onboarding.welcome.point3TitleComputer'
          : 'common:onboarding.welcome.point3TitleServer',
      ),
      text: i18n.t('common:onboarding.welcome.point3Text'),
    },
    {
      icon: ShieldCheckIcon,
      title: i18n.t('common:onboarding.welcome.point4Title'),
      text: i18n.t('common:onboarding.welcome.point4Text'),
    },
  ];
}

export function Welcome({
  onNext,
  actionLabel = i18n.t('common:onboarding.welcome.getStarted'),
  local = desktopRuntimeAvailable() ||
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname),
  note = true,
}: Omit<StepProps, 'ownerId'> & { actionLabel?: string; local?: boolean; note?: boolean }) {
  const { t } = useTranslation('common');

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const surface =
        event.target === document.body || event.target === document.querySelector('.ob-main');
      if (event.key !== 'Enter' || !surface || event.repeat) return;
      onNext();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [onNext]);

  return (
    <section className="ob-step ob-welcome">
      <div className="ob-welcome-content">
        <h1 className="ob-welcome-wordmark" aria-label="Nod">
          <img src="/nod-logo.png" alt="" width={48} height={48} className="ob-welcome-mark" />
          <span aria-hidden="true">Nod</span>
        </h1>
        <p className="ob-welcome-copy">{t('common:onboarding.welcome.copy')}</p>
        <ul className="ob-welcome-points">
          {differentiators(local).map(({ icon: Icon, title, text }, index) => (
            <li
              key={title}
              className="ob-welcome-point"
              style={{ '--point-delay': `${200 + index * 90}ms` } as CSSProperties}
            >
              <span className="ob-welcome-point-icon" aria-hidden="true">
                <Icon />
              </span>
              <span>
                <strong>{title}</strong>
                <span>{text}</span>
              </span>
            </li>
          ))}
        </ul>
        <Button variant="brand" onClick={onNext}>
          {actionLabel}
        </Button>
      </div>
      {note && <WelcomeNote actionLabel={actionLabel} />}
    </section>
  );
}

export function WelcomeNote({
  actionLabel = i18n.t('common:onboarding.welcome.getStarted'),
}: {
  actionLabel?: string;
}) {
  const { t } = useTranslation('common');
  return (
    <p className="ob-welcome-note">
      <IcuTrans
        i18nKey="common:onboarding.welcome.termsLine"
        t={t}
        defaultTranslation={t('common:onboarding.welcome.termsLine', { action: actionLabel })}
        values={{ action: actionLabel }}
        content={[
          {
            type: 'a',
            props: { href: legalLinks.terms, target: '_blank', rel: 'noreferrer' },
          },
          {
            type: 'a',
            props: { href: legalLinks.privacy, target: '_blank', rel: 'noreferrer' },
          },
          {
            type: 'a',
            props: { href: dataSharingDetailsUrl, target: '_blank', rel: 'noreferrer' },
          },
        ]}
      />
    </p>
  );
}
