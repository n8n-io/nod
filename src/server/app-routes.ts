import { createAccountSession } from './account.ts';
import { createApp } from './app.ts';
import { buildFeedbackReport } from './bug-report.ts';
import { developmentMode, desktopMode, ownerId, configuration, dataRoot } from './config.ts';
import { pool } from './db.ts';
import { feedbackContext } from './feedback-context.ts';
import { registerFeedback } from './feedback.ts';
import { registerLinkOpened } from './link-previews.ts';
import {
  startToolOutputRetention,
  toolOutputRetentionMs,
  protectedLegacyRecoveryOutputs,
  pruneToolOutputs,
} from './output-retention.ts';
import { registerPrivacyNotice } from './privacy.ts';
import { registerSpeechSettings } from './speech-settings.ts';
import { createTurnTraces } from './turn-traces.ts';
import { join } from 'node:path';
import type { createAccountWiring } from './account-wiring.ts';
import type { createAnalyticsCapture } from './analytics-wiring.ts';
import type { createAppConnections } from './app-connections.ts';
import type { ApplicationServices } from './application-services.ts';
import type { FeedbackReportOptions } from './bug-report.ts';
import type { createMemoryWiring } from './memory-wiring.ts';
import type { loadPrivacyNoticeFile } from './privacy.ts';

const devTools = developmentMode && !desktopMode;

type AppRouteServices = Omit<ApplicationServices, 'alternativeModel'> & {
  alternativeModel(
    models: ApplicationServices['adapters']['models'],
  ): NonNullable<Parameters<typeof configuration>[0]>['modelAlternative'];
  ownerNames: Awaited<ReturnType<typeof createAccountWiring>>['ownerNames'];
  localAccounts: Awaited<ReturnType<typeof createAccountWiring>>['localAccounts'];
  onboardingProfile: Awaited<ReturnType<typeof createMemoryWiring>>['onboardingProfile'];
  sleepNotice: Awaited<ReturnType<typeof createMemoryWiring>>['sleepNotice'];
  closing: AbortController;
  ownerProfile: Awaited<ReturnType<typeof createAccountWiring>>['ownerProfile'];
  feedbackActivity: Awaited<ReturnType<typeof createAnalyticsCapture>>['feedbackActivity'];
  privacyNotice: Awaited<ReturnType<typeof loadPrivacyNoticeFile>>;
  scheduleIdeas: Awaited<ReturnType<typeof createAppConnections>>['scheduleIdeas'];
};
type AppRouteAssign = {
  feedbackDrafts(value: Awaited<ReturnType<typeof registerFeedback>>): void;
};

export async function createAppRoutes(services: AppRouteServices, assign: AppRouteAssign) {
  const { options, diagnostics, tasks, captureAnalytics, adapters } = services;
  const { alternativeModel, ledger, secrets, analytics, admission, proactivity } = services;
  const { artifacts, workspace, phoneOffer, chatVerification, personal } = services;
  const { integrations, memory, computer, speech, speechPreferences, triage } = services;
  const { activityLog, bots, activity, payments, vault, vaultAccess, localFiles } = services;
  const { computerUse, chromeBrowser, onboardingSuggestions, userMessages } = services;
  const { reactToMessage, ownerNames, localAccounts, onboardingProfile } = services;
  const { sleepNotice, closing, ownerProfile, feedbackActivity, privacyNotice } = services;
  const { scheduleIdeas } = services;
  const welcome = async () => {
    if (adapters.model.configured) {
      void admission.run(integrations.resumeWritingStyle)?.catch(() => {});
      await onboardingSuggestions.complete((await ownerNames().catch(() => []))[0]);
    }
  };
  const developerIds = desktopMode ? new Set<string>() : new Set([ownerId]);
  const turnTraceIds = devTools ? developerIds : new Set<string>();
  let outputRetention: ReturnType<typeof startToolOutputRetention> | undefined;
  const accountSession = createAccountSession({
    analytics,
    model: () => adapters.model,
    accounts: localAccounts,
    localUser: { id: ownerId, name: 'You', email: null, avatarUrl: null },
    developerIds,
    turnTraceIds,
    start: welcome,
    onboardingMissing: async () => (adapters.model.configured ? null : 'brain'),
    traces: adapters.traces?.available ?? false,
    onTraces: (enabled) => adapters.traces?.configure({ enabled }),
    onToolOutputRetention: (days) => {
      if (days > 0) outputRetention?.trigger();
    },
    updatesEmail: onboardingProfile.available,
    usageContext: async () => {
      const count = async (sql: string) =>
        (await pool.query<{ n: number }>(sql, [ownerId])).rows[0]?.n ?? 0;
      const [connectedApps, schedules, completedTasks, connectedChannels] = await Promise.all([
        count(
          'SELECT count(DISTINCT slug)::int AS n FROM app_connections WHERE owner_id=$1 AND account_id IS NOT NULL AND NOT revoked AND account_active',
        ),
        count('SELECT count(*)::int AS n FROM schedules WHERE owner_id=$1 AND enabled'),
        count("SELECT count(*)::int AS n FROM tasks WHERE owner_id=$1 AND state='done'"),
        count('SELECT count(*)::int AS n FROM channel_settings WHERE owner_id=$1 AND enabled'),
      ]);
      return { connectedApps, schedules, completedTasks, connectedChannels };
    },
  });
  const app = await createApp({
    accountSession,
    failureLog: diagnostics.failure,
    rateLimit: options.rateLimit,
    analytics: captureAnalytics,
    admission,
    artifacts,
    submitMessage: userMessages.submit,
    reactToMessage,
    speech,
    attributeAudioUsage: ledger.attributeMediaUsage,
    verification: chatVerification,
    taskLedger: tasks.read,
    bots: { list: () => bots.list() },
    forgetLearned: devTools ? async () => void (await memory.control({ clear: true })) : undefined,
    activity: activity.current,
    planningTasks: onboardingSuggestions.planning,
    phoneOffer: phoneOffer.pending,
    sleepNotice: sleepNotice?.pending,
    computer,
    saveLogin: (login) => vault.saveLogin(login),
    configuration: () => {
      const alternative = alternativeModel(adapters.models);
      return configuration({
        provider: adapters.model.provider,
        model: adapters.model.name,
        llmReady: adapters.model.configured,
        modelReconnect: adapters.model.reconnect === true,
        ...(adapters.models?.current.checking ? { modelChecking: true } : {}),
        ...(adapters.model.issue ? { modelIssue: adapters.model.issue } : {}),
        ...(alternative ? { modelAlternative: alternative } : {}),
        integrationsReady: adapters.integrations.configured,
      });
    },
  });
  adapters.models?.register(app, captureAnalytics);
  proactivity.registerRoutes(app);
  const readRetentionMs = async () =>
    toolOutputRetentionMs((await localAccounts.read(ownerId)).toolOutputRetentionDays);
  outputRetention = startToolOutputRetention(async () => {
    const keep = await protectedLegacyRecoveryOutputs(join(dataRoot, 'sessions'));
    if (workspace.pruneToolOutputs)
      return workspace.pruneToolOutputs(readRetentionMs, { signal: closing.signal, keep });
    const maxAgeMs = await readRetentionMs();
    return maxAgeMs > 0
      ? pruneToolOutputs(join(dataRoot, 'workspaces'), maxAgeMs, Date.now(), keep)
      : 0;
  }, readRetentionMs);
  app.addHook('preClose', async () => {
    outputRetention?.stop();
    closing.abort();
    await adapters.models?.close();
  });
  const feedbackReportOptions: FeedbackReportOptions = {
    pool,
    ownerId,
    secrets,
    profile: ownerProfile,
    logs: () => diagnostics.log!.snapshot(),
    failures: () => diagnostics.failures!.snapshot(),
    dataRoot,
    trustModel: adapters.trustModel ?? 'selected',
    context: await feedbackContext({ environment: process.env }),
    get provider() {
      return adapters.model.provider;
    },
    get model() {
      return adapters.model.name;
    },
  };
  assign.feedbackDrafts(
    await registerFeedback(app, {
      pool,
      ownerId,
      context: feedbackReportOptions.context!,
      delivery: adapters.feedback ?? {
        configured: false,
        recipient: null,
        submit: async (input) => ({ submissionId: input.submissionId, status: 'rejected' }),
        status: async (submissionId) => ({ submissionId, status: 'rejected' }),
      },
      buildReport: (activity, errors, errorsAvailable, client) =>
        buildFeedbackReport({
          ...feedbackReportOptions,
          errors,
          errorsAvailable,
          client,
          activity: [...feedbackActivity.snapshot(), ...activity].sort((a, b) => b.ageMs - a.ageMs),
        }),
      analytics: captureAnalytics,
    }),
  );
  registerPrivacyNotice(app, privacyNotice);
  if (turnTraceIds.has(ownerId)) {
    const turnTraces = createTurnTraces({ pool, ownerId });
    turnTraces.registerRoutes(app);
    adapters.traces?.configure({ capture: turnTraces.record });
  }
  ledger.registerRoutes(app);
  activityLog.registerRoutes(app);
  registerSpeechSettings(app, {
    speech,
    preferences: speechPreferences,
    local: adapters.localSpeech,
    inputFormat: adapters.speechInputFormat,
  });
  registerLinkOpened(app);
  vault.registerRoutes(app);
  payments.registerRoutes(app);
  vaultAccess.registerRoutes(app);
  adapters.integrationBrowser?.registerRoutes(app);
  integrations.registerRoutes(app);
  localFiles.registerRoutes(app);
  computerUse.registerRoutes(app);
  chromeBrowser.registerRoutes(app);
  personal.registerRoutes(app);
  scheduleIdeas.registerRoutes(app);
  phoneOffer.registerRoutes(app);
  sleepNotice?.registerRoutes(app);
  onboardingSuggestions.registerRoutes(app);
  onboardingProfile.registerRoutes(app);
  tasks.registerRoutes(app);
  bots.registerRoutes(app);
  triage.registerRoutes(app);
  return app;
}
