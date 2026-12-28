import type { HTMLAttributes, ReactNode } from 'react';
import type { useAppSignIn } from '../hooks/use-app-sign-in';
import { desktopLinksAvailable } from '../lib/desktop';
import { clsx as cn } from 'clsx';
import { Button, ButtonLink } from '../ui/button';
import './connect-row.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

type SignIn = ReturnType<typeof useAppSignIn>;

export function ConnectRow({
  logo,
  name,
  details,
  error,
  actions,
  className,
  children,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  logo: ReactNode;
  name: ReactNode;
  details?: ReactNode[];
  error?: string;
  actions: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={cn('connect-row', className)} {...props}>
      {logo}
      <div className="connect-row-identity">
        <span className="connect-row-name">{name}</span>
        {details?.map((detail, index) => (
          <span key={index} className="connect-row-detail">
            {detail}
          </span>
        ))}
        {error && (
          <p role="alert" className="connect-row-error" data-analytics-private>
            {error}
          </p>
        )}
      </div>
      {actions}
      {children}
    </div>
  );
}

export function signInIssue(signIn: SignIn) {
  return signIn.pending && signIn.pollFailing ? i18n.t('settings:apps.signInIssue') : '';
}

export function SignInActions({ signIn, onRestart }: { signIn: SignIn; onRestart(): void }) {
  const { t } = useTranslation('common');

  const recovery = signIn.stale || signIn.pollFailing;
  return (
    <div className="connect-row-actions" data-recovery={recovery ? true : undefined}>
      <span className="sr-only" role="status">
        {signIn.pending === 'opening' ? t('settings:apps.openingSignIn') : 'Waiting for sign-in…'}
      </span>
      <Button variant="ghost" onClick={signIn.cancel}>
        {t('common:cancel')}
      </Button>
      {recovery ? (
        <Button variant="secondary" onClick={onRestart}>
          {t('settings:apps.startAgain')}
        </Button>
      ) : signIn.pending === 'waiting' &&
        signIn.signInUrl &&
        !signIn.pairingConfirmed &&
        !signIn.signInOpened ? (
        <ButtonLink
          variant="secondary"
          href={signIn.signInUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => {
            if (
              event.defaultPrevented ||
              event.button !== 0 ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            if (desktopLinksAvailable()) {
              signIn.setSignInOpened(true);
              return;
            }
            event.preventDefault();
            signIn.openSignIn();
          }}
        >
          {t('settings:models.openSignIn')}
        </ButtonLink>
      ) : (
        <Button variant="secondary" disabled>
          {t('settings:apps.connecting')}
        </Button>
      )}
    </div>
  );
}
