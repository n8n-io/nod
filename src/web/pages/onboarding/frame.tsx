import type { ReactNode, Ref } from 'react';
import { BugIcon } from '../../ui/icons';
import { onboardingSteps, type OnboardingStep } from '../../../shared/onboarding';
import { Button } from '../../ui/button';
import { useTranslation } from 'react-i18next';
import i18n from '../../lib/i18n';

const stepNames: Record<OnboardingStep, string> = {
  welcome: i18n.t('common:onboardingFrame.steps.welcome'),
  about: 'About you',
  email: i18n.t('common:onboardingFrame.steps.email'),
  brain: i18n.t('common:onboardingFrame.steps.brain'),
  notifications: 'Notifications',
  privacy: i18n.t('common:onboardingFrame.steps.privacy'),
  join: i18n.t('common:onboardingFrame.steps.join'),
};

export function OnboardingFrame({
  step,
  steps = onboardingSteps,
  onFeedback,
  mainRef,
  footer,
  children,
}: {
  step: OnboardingStep;
  steps?: readonly OnboardingStep[];
  onFeedback?(): void;
  mainRef?: Ref<HTMLElement>;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation('common');

  const welcome = step === 'welcome';
  const progressSteps = steps.filter((item) => item !== 'welcome');
  const index = progressSteps.findIndex((item) => item === step);
  return (
    <div className="ob" data-step={step} data-size="lg">
      {!welcome && (
        <header className="ob-header">
          <div className="ob-brand">
            <img src="/favicon.png" alt="" width={32} height={32} />
            <span>Nod</span>
          </div>
          <div
            className="ob-dots"
            role="img"
            aria-label={`Step ${index + 1} of ${progressSteps.length}`}
          >
            {progressSteps.map((dot, at) => (
              <span
                key={dot}
                data-state={at < index ? 'done' : at === index ? 'current' : 'next'}
              />
            ))}
          </div>
          <div className="ob-header-end">
            {onFeedback && (
              <Button
                id="feedback-launcher"
                variant="ghost"
                className="ob-feedback"
                onClick={onFeedback}
                aria-label={t('common:feedback.reportBug')}
              >
                <BugIcon aria-hidden="true" />
                <span className="ob-header-label">{t('common:feedback.reportBug')}</span>
              </Button>
            )}
          </div>
        </header>
      )}
      <main className="ob-main" ref={mainRef} tabIndex={-1} aria-label={stepNames[step]}>
        {children}
      </main>
      {footer && <footer className="ob-frame-footer">{footer}</footer>}
    </div>
  );
}
