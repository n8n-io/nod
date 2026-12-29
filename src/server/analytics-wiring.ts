import { createFeedbackActivity, parseFeedbackActivity } from '../shared/feedback-activity.ts';
import { createAnalytics, analyticsEnvironment } from './analytics.ts';
import { dataRoot, ownerId } from './config.ts';
import { randomUUID } from 'node:crypto';
import type { CaptureAnalytics } from './analytics.ts';
import type { ApplicationServices } from './application-services.ts';

type AnalyticsCaptureServices = Pick<ApplicationServices, 'adapters' | 'diagnostics'> & {
  getObserveConnections(): ((only?: 'apps' | 'models') => Promise<void>) | undefined;
  getObserveChannels(): (() => Promise<void>) | undefined;
};

export async function createAnalyticsCapture(services: AnalyticsCaptureServices) {
  const { adapters, diagnostics, getObserveConnections, getObserveChannels } = services;
  const analytics = await createAnalytics({
    provider: adapters.analytics,
    environment: analyticsEnvironment(process.env),
    dataRoot,
    installationId: process.env.NOD_ANALYTICS_ID,
    appVersion: process.env.NOD_APP_VERSION,
    withTraceContext:
      adapters.traces &&
      ((operation) => {
        const turnId = randomUUID();
        return adapters.traces!.withTurn({ sessionId: turnId, turnId }, operation);
      }),
  });
  const feedbackActivity = createFeedbackActivity('runtime');
  const captureAnalytics: CaptureAnalytics = (event, delivery) => {
    feedbackActivity.record(event.event, 'properties' in event ? event.properties : undefined);
    const activity = parseFeedbackActivity([
      {
        source: 'runtime',
        ageMs: 0,
        event: event.event,
        properties: 'properties' in event ? event.properties : undefined,
      },
    ])[0];
    if (activity) diagnostics.log?.record('activity', activity);
    analytics.capture(ownerId, event, delivery);
    if (
      event.event === 'connection_changed' &&
      ['connected', 'disconnected'].includes(event.properties.status)
    )
      void getObserveConnections()?.('apps');
    if (
      (event.event === 'model_connection_changed' && event.properties.status !== 'failed') ||
      (event.event === 'settings_updated' && event.properties.section === 'models')
    )
      void getObserveConnections()?.('models');
    if (event.event === 'settings_updated' && event.properties.section === 'channels')
      void getObserveChannels()?.();
  };
  captureAnalytics.snapshot = () => {
    const consent = analytics.consent(ownerId);
    return (event, delivery) => {
      if (
        consent.enabled &&
        !consent.signal.aborted &&
        consent.version === analytics.consent(ownerId).version
      )
        captureAnalytics(event, delivery);
    };
  };
  const analyticsConsent = () => analytics.consent(ownerId);
  return { analytics, feedbackActivity, captureAnalytics, analyticsConsent };
}
