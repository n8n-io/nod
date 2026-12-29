import type { ProactiveIssue } from '../../shared/proactivity';
import { Button } from '../ui/button';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { usePageData } from '../hooks/use-page-data';
import { navigate } from '../lib/navigation';
import { safeMessageLink } from '../lib/message-links';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import './prepared.css';
import { useTranslation } from 'react-i18next';

export function PreparedWork({ id }: { id: string }) {
  const { t } = useTranslation('common');

  const { data, error, refresh } = usePageData<ProactiveIssue>(`/api/prepared/${id}`);
  const format = useDateFormat();
  return (
    <div className="content-page secondary-page prepared-work" data-analytics-private>
      <Button variant="ghost" onClick={() => navigate('/')}>
        {t('common:app.backToChat')}
      </Button>
      {error ? (
        <>
          <Notice>{t('common:prepared.loadFailed', { error })}</Notice>
          <Button variant="secondary" onClick={() => void refresh()}>
            {t('common:tryAgain')}
          </Button>
        </>
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <header className="page-heading prepared-work-heading">
            <h1 className="page-title">{data.title}</h1>
            <p className="prepared-work-time">
              {t('common:prepared.lastUpdated')}{' '}
              <time dateTime={data.updatedAt}>{formatDateTime(data.updatedAt, format)}</time>
            </p>
          </header>
          {(data.state === 'resolved' || data.state === 'dismissed') && (
            <Notice kind="info">
              {data.state === 'resolved'
                ? t('common:prepared.resolved')
                : t('common:prepared.dismissed')}
            </Notice>
          )}
          <section aria-label={t('common:prepared.resultAria')}>
            <div className="prepared-work-draft">{data.draft}</div>
          </section>
          {data.unknowns.length > 0 && (
            <section className="prepared-work-notes">
              <h2>{t('common:prepared.needsChecking')}</h2>
              <ul>
                {data.unknowns.map((unknown, index) => (
                  <li key={index}>{unknown}</li>
                ))}
              </ul>
            </section>
          )}
          <section className="prepared-work-sources">
            <h2>{t('common:prepared.sources')}</h2>
            <ul>
              {data.sources.map((source) => {
                const link = source.url
                  ? safeMessageLink(source.url, window.location.origin)
                  : null;
                return (
                  <li key={`${source.sourceId}:${source.id}`}>
                    {link?.kind === 'external' ? (
                      <a href={link.href} target="_blank" rel="noreferrer">
                        {source.label}
                      </a>
                    ) : (
                      source.label
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
