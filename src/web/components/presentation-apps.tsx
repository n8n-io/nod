import type { Connection } from '../../shared/contracts';
import { integrationMetadata } from '../../shared/integrations';
import { reconnectable } from '../../shared/onboarding';
import type { Presentation } from '../../shared/presentation';
import { useAppSignIn } from '../hooks/use-app-sign-in';
import { usePageData } from '../hooks/use-page-data';
import { navigate } from '../lib/navigation';
import { ConnectRow, SignInActions, signInIssue } from './connect-row';
import { ServiceLogo } from './service-logo';
import { Button } from '../ui/button';
import { Notice } from '../ui/notice';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

export function ConnectApps({
  visual,
  analyticsRef,
}: {
  visual: Extract<Presentation, { type: 'apps' }>;
  analyticsRef?: Ref<HTMLElement>;
}) {
  const { t } = useTranslation('common');

  const apps = usePageData<Connection[]>('/api/apps');
  const catalog = usePageData<Connection[]>('/api/apps/catalog');
  const entry = (slug: string) =>
    apps.data?.find((item) => item.slug === slug) ??
    catalog.data?.find((item) => item.slug === slug);
  const name = (slug: string) => integrationMetadata(slug, entry(slug)).name;
  const linked = (slug: string) =>
    Boolean(apps.data?.some((item) => item.slug === slug && item.status === 'connected'));
  const signIn = useAppSignIn({
    entry: 'chat',
    connection: entry,
    name,
    onSettled: () => void apps.refresh(),
    onSetup: (url) => navigate(url),
  });
  const reconnect = (slug: string) =>
    apps.data?.find((item) => item.slug === slug && reconnectable(item))?.connectionId;
  const start = (slug: string) =>
    void signIn.connect({ service: slug, connectionId: reconnect(slug) });
  const shown = visual.services.filter((slug) => entry(slug));
  const error = apps.error || (catalog.status === 403 ? '' : catalog.error);
  const unavailable = catalog.status === 403 && shown.length < visual.services.length;
  if (!shown.length && !error && !unavailable) return null;
  return (
    <section
      ref={analyticsRef}
      className="message-presentation presentation-apps"
      aria-label={visual.title}
      data-analytics-private
    >
      <div className="connect-rows">
        {shown.map((slug) => {
          const connection = entry(slug);
          const mine = signIn.service === slug;
          return (
            <ConnectRow
              key={slug}
              logo={<ServiceLogo slug={slug} logoUrl={connection?.logoUrl} size="lg" />}
              name={name(slug)}
              details={[integrationMetadata(slug, connection).description]}
              error={mine ? signInIssue(signIn) || signIn.error : ''}
              actions={
                linked(slug) ? (
                  <span className="connect-row-done">{i18n.t('settings:apps.connected')}</span>
                ) : mine && signIn.pending ? (
                  <SignInActions signIn={signIn} onRestart={() => start(slug)} />
                ) : (
                  <Button
                    variant="secondary"
                    aria-label={t('common:presentation.connectAria', {
                      action:
                        mine && signIn.error ? t('common:tryAgain') : t('settings:apps.connect'),
                      name: name(slug),
                    })}
                    disabled={Boolean(signIn.pending)}
                    onClick={() => start(slug)}
                  >
                    {mine && signIn.error ? i18n.t('common:tryAgain') : t('settings:apps.connect')}
                  </Button>
                )
              }
            />
          );
        })}
      </div>
      {error && (
        <Notice>
          {error}{' '}
          <Button
            variant="ghost"
            disabled={apps.refreshing || catalog.refreshing}
            onClick={() => {
              void apps.refresh();
              void catalog.refresh();
            }}
          >
            {t('common:tryAgain')}
          </Button>
        </Notice>
      )}
      {unavailable && (
        <Notice kind="info">
          {t('common:presentation.openAppsHint')}{' '}
          <Button variant="ghost" onClick={() => navigate('/apps')}>
            {t('common:presentation.openApps')}
          </Button>
        </Notice>
      )}
    </section>
  );
}
