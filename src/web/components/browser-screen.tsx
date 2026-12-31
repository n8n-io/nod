import { useEffect, useRef, useState } from 'react';
import { ArrowsOutSimpleIcon, MonitorIcon } from '../ui/icons';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';
import { post, errorMessage, apiResponse } from '../lib/api';
import { formatTime } from '../lib/date-format';
import type { CurrentBrowser } from '../../shared/contracts';
import { browserErrorMessage } from '../../shared/browser-errors';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

export function BrowserScreen({
  data,
  onStopped,
}: {
  data: { currentBrowser?: CurrentBrowser | null } | null;
  onStopped(browserId: string): void;
}) {
  const { t } = useTranslation('common');

  const browserId = data?.currentBrowser?.browserId;
  const activity = useRef(data?.currentBrowser?.lastActivityAt);
  activity.current = data?.currentBrowser?.lastActivityAt;
  const [error, setError] = useState('');
  const [stoppingBrowser, setStoppingBrowser] = useState<string>();
  const [screen, setScreen] = useState('');
  const [screenThread, setScreenThread] = useState<string>();
  const currentScreen = screenThread === browserId ? screen : '';
  const [screenState, setScreenState] = useState(t('common:browserScreen.waitingSession'));
  const [updated, setUpdated] = useState<Date | null>(null);
  const [enlarged, setEnlarged] = useState(false);
  const [captureAttempt, setCaptureAttempt] = useState(0);
  const [capturePaused, setCapturePaused] = useState(false);
  const imageUrl = useRef('');
  useEffect(() => {
    if (!currentScreen) setEnlarged(false);
  }, [currentScreen]);
  useEffect(() => {
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    let blockedActivity: string | null = null;
    const controller = new AbortController();
    setScreen('');
    setUpdated(null);
    setCapturePaused(false);
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = '';
    setScreenState(
      browserId
        ? i18n.t('common:browserScreen.openingView')
        : i18n.t('common:browserScreen.appearsHere'),
    );
    async function frame() {
      if (
        !browserId ||
        document.hidden ||
        (blockedActivity !== null && blockedActivity === (activity.current ?? ''))
      ) {
        if (!stopped) timer = setTimeout(() => void frame(), 1000);
        return;
      }
      blockedActivity = null;
      setCapturePaused(false);
      const requestedActivity = activity.current ?? '';
      try {
        const response = await apiResponse('/api/browser/screen', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (stopped) return;
        if (!response.ok) {
          setScreen('');
          setUpdated(null);
          if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
          imageUrl.current = '';
          const payload = response.status === 409 ? await response.json().catch(() => null) : null;
          if (stopped) return;
          const message = browserErrorMessage(payload?.code, t);
          if (message || response.status === 423) {
            blockedActivity = requestedActivity;
            setCapturePaused(Boolean(message));
          }
          setScreenState(
            message
              ? message
              : response.status === 423
                ? ''
                : response.status === 404
                  ? i18n.t('common:browserScreen.noneYet')
                  : i18n.t('common:browserScreen.temporarilyUnavailable'),
          );
        } else {
          const bytes = await response.blob();
          if (stopped) return;
          const next = URL.createObjectURL(bytes),
            previous = imageUrl.current;
          imageUrl.current = next;
          setScreenThread(browserId);
          setScreen(next);
          setUpdated(new Date(response.headers.get('X-Screen-Captured-At') ?? Date.now()));
          setScreenState('');
          if (previous) URL.revokeObjectURL(previous);
        }
      } catch {
        if (!stopped) {
          setScreen('');
          setUpdated(null);
          if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
          imageUrl.current = '';
          setScreenState(i18n.t('common:browserScreen.reconnecting'));
        }
      } finally {
        if (!stopped) timer = setTimeout(() => void frame(), 1000);
      }
    }
    void frame();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
      if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
      imageUrl.current = '';
    };
  }, [browserId, captureAttempt]);
  return (
    <>
      {error && <Notice>{error}</Notice>}
      <section className="live-screen">
        <div className="browser-control">
          <div
            className="browser-control-heading"
            role="group"
            aria-label={t('common:browserScreen.viewGroup')}
          >
            {screen && (
              <Button
                variant="ghost"
                square
                aria-label={t('common:browserScreen.enlarge')}
                title={t('common:browserScreen.enlarge')}
                onClick={() => setEnlarged(true)}
              >
                <ArrowsOutSimpleIcon />
              </Button>
            )}
            {capturePaused && (
              <Button variant="secondary" onClick={() => setCaptureAttempt((value) => value + 1)}>
                {t('common:browserScreen.retryView')}
              </Button>
            )}
            {browserId &&
              data?.currentBrowser?.browserId === browserId &&
              data.currentBrowser.status === 'running' && (
                <Button
                  variant="ghost"
                  disabled={stoppingBrowser === browserId}
                  aria-label={t('common:browserScreen.stopNod')}
                  onClick={() => {
                    const id = browserId;
                    setStoppingBrowser(id);
                    void post('/api/thread/stop', { all: true })
                      .then(() => {
                        setError('');
                        onStopped(id);
                      })
                      .catch((cause) => setError(errorMessage(cause)))
                      .finally(() => setStoppingBrowser(undefined));
                  }}
                >
                  {t('common:browserScreen.stop')}
                </Button>
              )}
          </div>
          {currentScreen ? (
            <button
              className="screen-preview"
              aria-label={t('common:browserScreen.enlarge')}
              onClick={() => setEnlarged(true)}
            >
              <img
                src={currentScreen}
                alt={t('common:browserScreen.screenAlt')}
                draggable={false}
              />
            </button>
          ) : (
            <div className="screen-empty">
              <MonitorIcon size="lg" />
              <p>{screenState}</p>
            </div>
          )}
        </div>
        {updated && (
          <div className="screen-caption">
            {t('common:browserScreen.updated', {
              time: formatTime(updated, undefined, { seconds: true }),
            })}
          </div>
        )}
      </section>

      <Dialog open={enlarged && Boolean(currentScreen)} onOpenChange={setEnlarged}>
        <DialogContent className="screen-dialog">
          <DialogTitle>{t('common:browserScreen.screenAlt')}</DialogTitle>
          <img src={currentScreen} alt={t('common:browserScreen.enlargedAlt')} />
          <p className="field-hint">
            {updated &&
              t('common:browserScreen.captured', {
                time: formatTime(updated, undefined, { seconds: true }),
              })}
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
