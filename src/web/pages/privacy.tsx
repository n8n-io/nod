import { useEffect, useState } from 'react';
import type { PrivacyNotice } from '../components/privacy-notice';
import type { PrivacyNoticeResponse } from '../../shared/privacy';
import { BrandMark } from '../components/brand';
import { Button } from '../ui/button';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import './privacy.css';

export function Privacy() {
  const [published, setPublished] = useState<{ content: string; Content: typeof PrivacyNotice }>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Privacy · Nod';
    return () => {
      document.title = previousTitle;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    void fetch('/api/privacy', {
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result = (await response.json()) as PrivacyNoticeResponse;
        if (!result || (result.content !== null && typeof result.content !== 'string'))
          throw new Error();
        const { content } = result;
        const notice = content
          ? { content, Content: (await import('../components/privacy-notice')).PrivacyNotice }
          : undefined;
        if (!controller.signal.aborted) setPublished(notice);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);
  return (
    <main className="privacy-page">
      <header className="privacy-header">
        <a className="privacy-brand" href="/" aria-label="Nod home">
          <BrandMark />
          <span>Nod</span>
        </a>
        <a className="privacy-back" href="/">
          Back to Nod
        </a>
      </header>
      <article className="privacy-document">
        <h1>Privacy</h1>
        {loading ? (
          <Loading label="Loading privacy notice…" />
        ) : failed ? (
          <div className="privacy-unavailable">
            <Notice>The privacy notice could not be loaded.</Notice>
            <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          </div>
        ) : published ? (
          <div className="privacy-content">
            <published.Content content={published.content} />
          </div>
        ) : (
          <p className="privacy-empty">A privacy notice has not been published here yet.</p>
        )}
      </article>
    </main>
  );
}
