import { useEffect, useRef, type ComponentProps } from 'react';
import { ArrowSquareOutIcon } from '../ui/icons';
import { NodGlyph } from '../ui/motion';
import { ServiceLogo } from './service-logo';
import { Button, ButtonLink } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import './app-connection-dialog.css';
import { useTranslation } from 'react-i18next';

export type AppSignIn = {
  service: string;
  name: string;
  logoUrl?: string;
  accountLabel?: string;
  url?: string;
  opened: boolean;
  reopened?: boolean;
  pairingConfirmed?: boolean;
  broker?: boolean;
  outcome?: 'connected' | 'cancelled' | 'failed' | 'unavailable';
};

export function AppConnectionDialog({
  signIn,
  opening,
  error,
  onClose,
  onOpened,
  onRetry,
  finalFocus,
  onClosed,
}: {
  signIn?: AppSignIn;
  opening: boolean;
  error?: string;
  onClose(): void;
  onOpened(): void;
  onRetry?(): void;
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus'];
  onClosed?(): void;
}) {
  const { t } = useTranslation('common');

  const title = useRef<HTMLHeadingElement>(null);
  const outcome = signIn?.outcome ?? (error ? 'failed' : undefined);
  const connected = outcome === 'connected';
  const recovery = Boolean(outcome && !connected);
  const canOpen = !outcome && signIn?.url && !signIn.opened && !signIn.pairingConfirmed && !opening;
  useEffect(() => {
    if (connected) onClose();
  }, [connected, onClose]);
  const heading =
    outcome === 'unavailable'
      ? t('settings:apps.headingNewLink')
      : outcome === 'cancelled'
        ? t('settings:apps.headingCancelled')
        : outcome === 'failed'
          ? 'Sign-in didn’t finish'
          : `Connect ${signIn?.name}`;
  const description =
    error ||
    (outcome === 'unavailable'
      ? onRetry
        ? t('settings:apps.descUnavailableRetry')
        : t('settings:apps.descUnavailableLink')
      : outcome === 'cancelled'
        ? 'You can try again when you’re ready to connect this account.'
        : outcome === 'failed'
          ? onRetry
            ? 'Sign-in couldn’t be confirmed. Try again with a new window.'
            : t('settings:apps.descFailedLink')
          : signIn?.reopened && !onRetry
            ? t('settings:apps.descReopened')
            : signIn?.broker
              ? t('settings:apps.descBroker')
              : opening || !signIn?.url
                ? t('settings:apps.descPreparing')
                : t('settings:apps.descReview'));
  return (
    <Dialog
      open={Boolean(signIn && !connected)}
      onOpenChange={(open) => !open && onClose()}
      onOpenChangeComplete={(open) => !open && onClosed?.()}
      disablePointerDismissal
    >
      <DialogContent className="app-connect-dialog" initialFocus={title} finalFocus={finalFocus}>
        {signIn && (
          <>
            <div className="app-connect-heading" role={recovery ? 'alert' : undefined}>
              <div className="app-connect-flow" aria-hidden="true">
                <span className="app-connect-logo">
                  <NodGlyph size={40} mode={!outcome && opening ? 'bounce' : 'still'} />
                </span>
                <span className="app-connect-route" data-pending={!outcome || undefined}>
                  <span />
                  <span />
                  <span />
                </span>
                <span className="app-connect-logo">
                  <ServiceLogo slug={signIn.service} logoUrl={signIn.logoUrl} size="xl" />
                </span>
              </div>
              <DialogTitle ref={title} tabIndex={-1}>
                {heading}
              </DialogTitle>
              {(signIn.accountLabel || recovery) && (
                <p className="app-connect-account" data-analytics-private>
                  {recovery ? `${signIn.name}${signIn.accountLabel ? ' · ' : ''}` : ''}
                  {signIn.accountLabel}
                </p>
              )}
              <DialogDescription>{description}</DialogDescription>
            </div>
            {!outcome && (
              <p className="app-connect-waiting" role="status">
                {opening || !signIn.url
                  ? t('settings:apps.waitingPreparing')
                  : signIn.opened || signIn.pairingConfirmed
                    ? t('settings:apps.waitingSignIn')
                    : t('settings:apps.readyToOpen')}
              </p>
            )}
            <div className="app-connect-actions">
              <Button variant="ghost" onClick={onClose}>
                {recovery ? t('settings:apps.notNow') : 'Close'}
              </Button>
              {recovery && onRetry ? (
                <Button onClick={onRetry}>{t('settings:dialog.tryAgain')}</Button>
              ) : canOpen ? (
                <ButtonLink href={signIn.url} target="_blank" rel="noreferrer" onClick={onOpened}>
                  {t('settings:apps.openSignInWindow')} <ArrowSquareOutIcon aria-hidden="true" />
                </ButtonLink>
              ) : !outcome && onRetry && !opening ? (
                <Button variant="secondary" onClick={onRetry}>
                  {t('settings:apps.startAgain')}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
