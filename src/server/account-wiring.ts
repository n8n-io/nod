import { localeRegion, timeZoneRegion } from '../shared/date-locale.ts';
import { connectedGmail } from '../shared/onboarding.ts';
import { runtimeAccount } from './account-profile.ts';
import { createAccountStore } from './account-store.ts';
import { captureConnectionInventory } from './analytics-connections.ts';
import type { AppAccount, AppTool } from './app-reads.ts';
import type { ApplicationServices } from './application-services.ts';
import type { createChannelSettings } from './channel-settings.ts';
import { dataRoot, ownerId } from './config.ts';
import { clearConversationAnalytics } from './conversation-analytics.ts';
import { pool } from './db.ts';
import { logFailure } from './failure-log.ts';
import { createFeedbackLog } from './feedback-log.ts';
import { createFeedbackRedactor } from './feedback-redaction.ts';
import { createOnboardingSuggestions } from './onboarding-suggestions.ts';
import { isQuietTime } from './preferences.ts';
import { getPreferences } from './triage.ts';

type AccountWiringServices = Pick<
  ApplicationServices,
  | 'ledger'
  | 'integrations'
  | 'analytics'
  | 'captureAnalytics'
  | 'mailCheck'
  | 'memory'
  | 'adapters'
  | 'secrets'
  | 'diagnostics'
  | 'discovered'
> & {
  onboardingCurator: ReturnType<ApplicationServices['ledger']['curator']>;
  closing: AbortController;
  traceKeyFailure: unknown;
  getTrust(): ApplicationServices['trust'];
  getChannelSettings(): Awaited<ReturnType<typeof createChannelSettings>> | undefined;
  getObserveChannels(): (() => Promise<void>) | undefined;
};
type ObserveConnections = (only?: 'apps' | 'models') => Promise<void>;

function createAppReads(
  integrations: AccountWiringServices['integrations'],
  getTrust: AccountWiringServices['getTrust'],
) {
  return {
    accounts: async (client?: import('pg').PoolClient) => {
      const connected = (await integrations.list(ownerId, { refresh: false, client })).filter(
        (account) =>
          account.status === 'connected' &&
          !account.savedLogin &&
          !account.disconnectPending &&
          account.connectionId,
      );
      const accounts = await Promise.all(
        connected.map(async (account) => {
          const binding = await integrations.binding(account.connectionId!, client);
          return binding
            ? {
                connectionId: account.connectionId!,
                binding,
                slug: account.slug,
                name: account.name,
                ...(account.accountEmail ? { email: account.accountEmail } : {}),
              }
            : undefined;
        }),
      );
      return accounts.filter((account) => account !== undefined);
    },
    search: async (account: AppAccount, query: string, signal: AbortSignal, discovery = false) => {
      signal.throwIfAborted();
      if ((await integrations.binding(account.connectionId)) !== account.binding)
        throw new Error('This connected account changed.');
      return integrations.execute(
        ownerId,
        'SEARCH_TOOLS',
        { connectionId: account.connectionId, query },
        undefined,
        signal,
        undefined,
        'background',
        discovery,
      );
    },
    read: async (
      account: AppAccount,
      tool: AppTool,
      args: Record<string, unknown>,
      signal: AbortSignal,
    ) => {
      signal.throwIfAborted();
      integrations.serviceWait('background', tool.action);
      if (
        (await integrations.binding(account.connectionId)) !== account.binding ||
        !(await getTrust().readOnly(
          tool.action,
          args,
          { description: tool.description, inputSchema: tool.schema },
          signal,
        ))
      )
        throw Object.assign(new Error('This action is not a read, so nothing ran.'), {
          refused: true,
        });
      signal.throwIfAborted();
      if ((await integrations.binding(account.connectionId)) !== account.binding)
        throw new Error('This connected account changed.');
      return integrations.execute(
        ownerId,
        tool.action,
        args,
        undefined,
        signal,
        account.binding,
        'background',
      );
    },
    current: async (accounts: AppAccount[], client?: import('pg').PoolClient) => {
      for (const account of accounts)
        if ((await integrations.binding(account.connectionId, client)) !== account.binding)
          return false;
      return true;
    },
  };
}

function createOwnerProfile(integrations: AccountWiringServices['integrations']) {
  return async () => {
    const [connections, preferences] = await Promise.all([
      integrations.list(ownerId, { refresh: false }),
      getPreferences(),
    ]);
    return {
      names: connections.flatMap((connection) =>
        connection.status === 'connected' &&
        connection.accountId &&
        connection.accountName &&
        !connection.accessPaths?.length
          ? [connection.accountName]
          : [],
      ),
      region:
        localeRegion(preferences.locale) ??
        timeZoneRegion(preferences.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone) ??
        undefined,
    };
  };
}

function createDiagnosticsSanitizer(
  secrets: AccountWiringServices['secrets'],
  ownerProfile: ReturnType<typeof createOwnerProfile>,
) {
  let feedbackProfileRead: ReturnType<typeof ownerProfile> | undefined;
  let feedbackRedaction:
    | {
        profile: Awaited<ReturnType<typeof ownerProfile>>;
        redact: ReturnType<typeof createFeedbackRedactor>;
      }
    | undefined;
  const feedbackSecrets = [ownerId, ...secrets];
  const sanitizeDiagnostics = async (value: unknown) => {
    const profile = await (feedbackProfileRead ??= ownerProfile().finally(() => {
      feedbackProfileRead = undefined;
    }));
    for (let index = feedbackSecrets.length - 1; index < secrets.length; index++)
      feedbackSecrets.push(secrets[index]);
    if (
      !feedbackRedaction ||
      feedbackRedaction.profile.region !== profile.region ||
      feedbackRedaction.profile.names.length !== profile.names.length ||
      feedbackRedaction.profile.names.some((name, index) => name !== profile.names[index])
    )
      feedbackRedaction = {
        profile,
        redact: createFeedbackRedactor({ secrets: feedbackSecrets, profile }),
      };
    const { redact } = feedbackRedaction;
    if (!redact.isReady()) throw new Error('Diagnostic redaction unavailable.');
    return redact.value(value);
  };
  return sanitizeDiagnostics;
}

export async function createAccountWiring(
  services: AccountWiringServices,
  assign: { observeConnections(value: ObserveConnections): void },
) {
  const {
    ledger,
    integrations,
    analytics,
    captureAnalytics,
    mailCheck,
    memory,
    adapters,
    secrets,
    diagnostics,
    discovered,
    onboardingCurator,
    closing,
    traceKeyFailure,
    getTrust,
    getChannelSettings,
    getObserveChannels,
  } = services;
  const localAccounts = createAccountStore(pool, { onboard: ledger.onboard });
  const ownerNames = async () =>
    (await integrations.list(ownerId, { refresh: false }))
      .filter(connectedGmail)
      .flatMap((connection) => (connection.accountName ? [connection.accountName] : []));
  await localAccounts.initialize();
  const appReads = createAppReads(integrations, getTrust);
  const onboardingSuggestions = createOnboardingSuggestions({
    ownerId,
    observe: (run) => analytics.withSystemWork(ownerId, 'onboarding', run),
    curator: onboardingCurator,
    timeZone: async () => (await getPreferences()).timeZone,
    quiet: async () => isQuietTime(await getPreferences()),
    paused: async () => Boolean(await ledger.reachedLimit()),
    analytics: captureAnalytics,
    mailCheck,
    connectable: async () => (await integrations.catalog()).map((service) => service.slug),
    answers: async () =>
      (await memory.load()).entries
        .filter((entry) => entry.origin === 'stated' && entry.slug === 'onboarding')
        .map((entry) => entry.text),
    signal: closing.signal,
    discovery: {
      ...appReads,
      search: (account, signal) =>
        appReads.search(
          account,
          `${account.name} recent activity messages events tasks projects documents`,
          signal,
          true,
        ),
    },
    telegram: async () =>
      Boolean(
        (await getChannelSettings()?.status())?.channels.some(
          (channel) => channel.provider === 'telegram' && channel.enabled && channel.allowedUserId,
        ),
      ),
  });
  const localConsent = await localAccounts.readConsent(ownerId);
  analytics.setUsageData(ownerId, localConsent?.enabled ?? false, localConsent?.revision);
  void adapters.models?.setSelectionCheck(
    (model) =>
      onboardingCurator.curate({
        task: 'check',
        instructions: 'Return only {"ok":true}.',
        input: {},
        automatic: false,
        ...(model ? { model } : {}),
      }),
    captureAnalytics,
  );
  const ownerProfile = createOwnerProfile(integrations);
  const sanitizeDiagnostics = createDiagnosticsSanitizer(secrets, ownerProfile);
  diagnostics.log = await createFeedbackLog({ dataRoot, ownerId, sanitize: sanitizeDiagnostics });
  diagnostics.failures = await createFeedbackLog({
    dataRoot,
    ownerId,
    name: 'failures',
    sanitize: sanitizeDiagnostics,
  });
  if (traceKeyFailure !== undefined)
    logFailure('trace_conversation_key_unavailable', traceKeyFailure);
  adapters.traces?.configure({
    enabled: (await localAccounts.read(ownerId)).traces,
    userId: analytics.distinctId,
    secrets,
    profile: ownerProfile,
  });
  let pendingInventory = Promise.resolve();
  const observeConnections = (only?: 'apps' | 'models'): Promise<void> =>
    (pendingInventory = pendingInventory
      .then(() =>
        captureConnectionInventory(
          analytics,
          ownerId,
          async () =>
            only === 'models'
              ? []
              : (
                  await Promise.all([
                    integrations.analyticsConnections(),
                    discovered.analyticsConnections(),
                  ])
                ).flat(),
          () => (only === 'apps' ? [] : (adapters.models?.analyticsConnections() ?? [])),
          only !== 'models',
        ),
      )
      .catch(() => {}));
  assign.observeConnections(observeConnections);
  const stopConnectionInventory = analytics.subscribe(ownerId, (enabled) => {
    if (enabled) {
      void observeConnections?.();
      void getObserveChannels()?.();
    }
  });
  void observeConnections();
  await clearConversationAnalytics(pool, ownerId);
  const accountProfile = async () =>
    runtimeAccount({
      name: null,
      givenName: null,
      email: null,
      preferredName: (await ownerNames())[0] ?? null,
    });
  return {
    localAccounts,
    ownerNames,
    appReads,
    onboardingSuggestions,
    ownerProfile,
    stopConnectionInventory,
    accountProfile,
  };
}
