import { appConfirmation } from '../ports/agent.ts';
import type { VaultActivityReason } from '../shared/contracts.ts';
import type { createAccountWiring } from './account-wiring.ts';
import { createActivityLog } from './activity-log.ts';
import { snapshotAnalytics } from './analytics.ts';
import { createConnectionSources } from './app-reads.ts';
import type { ApplicationServices } from './application-services.ts';
import { ownerId } from './config.ts';
import { pool } from './db.ts';
import { refresh } from './events.ts';
import { createObservationSources } from './observation-sources.ts';
import { createPayments } from './payments.ts';
import { createProactivity } from './proactivity.ts';
import { createRedactor, createTextRedactor } from './redaction.ts';
import { createTaskObservations } from './task-observations.ts';
import {
  createUserMessageService,
  reactToAssistantMessage,
  resumeAfterPayment,
  type TurnRef,
} from './thread.ts';
import type { TrustBasis } from './trust-basis.ts';
import { createTrust } from './trust.ts';
import { createVaultAccess } from './vault-access.ts';

type Curator = ReturnType<ApplicationServices['ledger']['curator']>;
type TrustWiringServices = Pick<
  ApplicationServices,
  | 'adapters'
  | 'ledger'
  | 'integrations'
  | 'secrets'
  | 'mailCheck'
  | 'captureAnalytics'
  | 'communication'
  | 'vault'
  | 'computer'
  | 'approvals'
  | 'tasks'
  | 'onboardingSuggestions'
  | 'getChannels'
> & {
  trustCurator: Curator;
  appReads: Awaited<ReturnType<typeof createAccountWiring>>['appReads'];
  preparationBlocked(background?: boolean): Promise<unknown>;
};
type TrustOptions = Parameters<typeof createTrust>[0];
type ProactivityOptions = Parameters<typeof createProactivity>[0];

function createTrustReview(trustCurator: Curator): TrustOptions['review'] {
  return async (instructions, input, signal, question, responseSchema) => {
    if (question) {
      const values = question.choices.map(({ value }) => JSON.stringify(value)).join(', ');
      instructions +=
        question.name === 'retiredReply' || question.name === 'repeatedAction'
          ? `\nReply with only JSON containing exactly two properties: ${JSON.stringify(question.name)} set to one of ${values}, and "probability" set to a number from 0 to 1 expressing confidence in that label.`
          : `\nReply with only JSON with one property, ${JSON.stringify(question.name)}. Its value must be one of: ${values}.`;
    }
    return trustCurator.configured
      ? trustCurator.curate(
          {
            task: 'review',
            instructions,
            input,
            responseSchema,
            varies: !question
              ? 'action'
              : question.name === 'readOnly'
                ? 'action.arguments'
                : undefined,
          },
          signal,
        )
      : undefined;
  };
}

function createSourceRead(
  observations: ReturnType<typeof createObservationSources>,
  ledger: ApplicationServices['ledger'],
  trust: ApplicationServices['trust'],
): ProactivityOptions['read'] {
  return async (turn, input, signal) => {
    const source = (await observations.sources()).find(
      (item) => item.id === input.sourceId && item.readable,
    );
    if (!source) throw new Error('This source has no supported activity reader.');
    const bound = { ...input, revision: source.revision };
    if (source.tools) {
      const result = await observations.read(bound, signal);
      await ledger.action(turn.turnId, 'NOD_read_source', { kind: 'read' });
      return result;
    }
    const verdict = await trust.check(
      turn,
      'NOD_read_source',
      {
        ...bound,
        source: source.label,
        description: source.description,
        operation: 'Read current records from this registered read-only source.',
      },
      signal,
    );
    if (verdict.confirm)
      throw Object.assign(
        new Error(
          verdict.reason === 'rule'
            ? "The owner's rules ask before reading this source, so proactive work skips it."
            : 'The trust check did not allow this read. Proactive work will try again later.',
        ),
        { blocked: verdict.reason === 'rule' },
      );
    const result = await observations.read(bound, signal);
    await ledger.action(turn.turnId, 'NOD_read_source', verdict.basis);
    return result;
  };
}

function createOwnerMessageAccepted(captureAnalytics: ApplicationServices['captureAnalytics']) {
  return () => {
    const capture = snapshotAnalytics(captureAnalytics);
    return (channel: string) => {
      const source = channel.split(':')[0];
      capture?.({
        event: 'owner_message_accepted',
        properties: {
          channel:
            source === 'web' || source === 'telegram' || source === 'whatsapp' ? source : 'other',
        },
      });
    };
  };
}

export async function createTrustWiring(
  services: TrustWiringServices,
  assign: {
    trust(value: ApplicationServices['trust']): void;
    proactivity(value: ApplicationServices['proactivity']): void;
    privateReady(value: boolean): void;
    vaultAccess(value: ApplicationServices['vaultAccess']): void;
    payments(value: ApplicationServices['payments']): void;
  },
) {
  const {
    adapters,
    ledger,
    integrations,
    secrets,
    mailCheck,
    captureAnalytics,
    communication,
    vault,
    computer,
    approvals,
    tasks,
    onboardingSuggestions,
    getChannels,
    trustCurator,
    appReads,
    preparationBlocked,
  } = services;
  async function permitVault(
    turn: TurnRef,
    target: {
      origin: string;
      kind: 'sign_in';
      account?: string;
      itemId?: string;
    },
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ): Promise<{ reason: VaultActivityReason; basis?: TrustBasis } | { question: string }> {
    const access = await vaultAccess.authorize(turn, target, admit);
    if (access.ok)
      return { reason: access.reason, ...(access.basis ? { basis: access.basis } : {}) };
    const result = await approvals.request(turn, 'NOD_vault_allow', access.args, {
      admit,
      details: access.details,
    });
    if (result && typeof result === 'object' && appConfirmation in result)
      return { question: result[appConfirmation] };
    return { reason: 'allowed', basis: { kind: 'approved' } };
  }
  const trust = createTrust({
    pool,
    ownerId,
    review: createTrustReview(trustCurator),
    ...(adapters.trustModel === 'decision' && adapters.trustDecisions
      ? { decisions: ledger.decisions(adapters.trustDecisions) }
      : {}),
  });
  assign.trust(trust);
  const observations = createObservationSources(
    [
      createConnectionSources({
        recorded: integrations.activitySources,
        readRecorded: (connectionId, input, signal) =>
          integrations.readActivity({ connectionId, ...input }, signal),
        ...appReads,
      }),
      createTaskObservations(pool, ownerId, createRedactor(secrets)),
      ...(adapters.observations ?? []),
    ],
    { secrets, check: mailCheck, analytics: captureAnalytics },
  );
  const proactivity = createProactivity({
    pool,
    ownerId,
    curator: adapters.classificationCurator && ledger.curator(adapters.classificationCurator),
    analytics: captureAnalytics,
    modelAvailable: async () =>
      !(await preparationBlocked(true)) &&
      (adapters.models
        ? await adapters.models.automaticRequestsAllowed({ kind: 'background' }, true)
        : adapters.model.configured),
    redact: createTextRedactor(secrets),
    ownerChannel: (client) => getChannels()?.ownerChannel(client) ?? Promise.resolve('web'),
    sources: (client) => observations.sources(client),
    read: createSourceRead(observations, ledger, trust),
  });
  assign.proactivity(proactivity);
  await proactivity.initialize();
  assign.privateReady(true);
  const vaultAccess = await createVaultAccess(pool, {
    ownerId,
    check: trust.check,
    refresh,
  });
  assign.vaultAccess(vaultAccess);
  const activityLog = createActivityLog({
    bounds: ledger.bounds,
    within: ledger.within,
    chunk: ledger.chunk,
    vault: vaultAccess.within,
    steps: (turnIds, page) => ledger.steps(turnIds, page),
    vaultPage: vaultAccess.ascending,
  });
  const payments = await createPayments(pool, {
    ownerId,
    analytics: captureAnalytics,
    present: (turn, input) =>
      communication.presentPayment(turn.threadId, input, undefined, turn.turnId),
    uses: vault.uses,
    page: (threadId) => computer.currentPage(threadId),
    destinations: (threadId, fields) => computer.cardDestinations(threadId, fields),
    capture: (threadId) => computer.checkoutImage(threadId),
    cards: () => vault.paymentCards(),
    card: (id, version, client) => vault.paymentCard(id, version, client),
    fill: (input, signal) => computer.fillCard(input, signal),
    resume: resumeAfterPayment,
    record: (turn, entry, client) => vaultAccess.record(turn, entry, client),
  });
  assign.payments(payments);
  const ownerMessageAccepted = createOwnerMessageAccepted(captureAnalytics);
  const submittedMessages = createUserMessageService({
    confirmAction: approvals.chat,
    taskReply: tasks.resolveReply,
    accepted: ownerMessageAccepted,
  });
  const userMessages = {
    ...submittedMessages,
    submit: (...args: Parameters<typeof submittedMessages.submit>) => {
      onboardingSuggestions.cancel();
      return submittedMessages.submit(...args);
    },
  };
  const reactToMessage = (
    messageId: string,
    reaction: Parameters<typeof reactToAssistantMessage>[1],
    wake = adapters.model.configured,
    replyChannel?: string,
  ) => reactToAssistantMessage(messageId, reaction, wake, userMessages, replyChannel);
  return {
    permitVault,
    observations,
    activityLog,
    ownerMessageAccepted,
    userMessages,
    reactToMessage,
  };
}
