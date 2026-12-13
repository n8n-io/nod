import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { AppRoot } from './components/app-boundary';
import { initializeTheme } from './lib/theme';
import { initializeFocusVisibility } from './lib/focus';
import { configureAnalytics } from './lib/analytics';
import { claimAccess, sessionStore } from './lib/session';
import { recordFeedbackError } from './lib/feedback-errors';
import './components/dialog.css';
import './styles.css';
import './components/tabs.css';
import './components/model-failure.css';
import './components/private-entry.css';
import './theme.css';
import './pages/secondary-pages.css';
import './pages/onboarding/onboarding.css';
import './components/data-sharing.css';
import './components/feedback.css';
import './components/desktop-update-toast.css';
import './components/survey-card.css';
import './components/editor-formatting.css';
import './components/models.css';
import './components/connect-row.css';
import './components/search-picker.css';
import './components/action-menu.css';
import './components/tooltip.css';

initializeTheme();
initializeFocusVisibility();
window.addEventListener('error', (event) =>
  recordFeedbackError('error', event.error ?? event.message),
);
window.addEventListener('unhandledrejection', (event) =>
  recordFeedbackError('rejection', event.reason),
);
let analyticsClientPromise: Promise<typeof import('./lib/analytics-client')> | null = null;
sessionStore.subscribe(() => {
  const { session } = sessionStore.getSnapshot();
  const next = session?.user ? session.analytics : undefined;
  configureAnalytics(next);
  if (next?.enabled) {
    analyticsClientPromise ??= import('./lib/analytics-client');
    void analyticsClientPromise.catch(() => {
      analyticsClientPromise = null;
      configureAnalytics(undefined);
    });
  }
});

if (window.location.pathname === '/trust')
  window.history.replaceState(
    null,
    '',
    `${window.location.search.startsWith('?add=') ? `/vault${window.location.search}` : '/usage'}${window.location.hash}`,
  );
window.addEventListener('hashchange', async () => {
  if (await claimAccess()) await sessionStore.refresh();
});
void claimAccess().finally(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppRoot>{(sessionState) => <App sessionState={sessionState} />}</AppRoot>
    </StrictMode>,
  ),
);
