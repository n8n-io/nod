import { createHash } from 'node:crypto';
import {
  ContextLimitError,
  ModelRequestError,
  OutputLimitError,
  appConfirmation,
  type BrowserStep,
  type RuntimeContext,
  type RuntimeResult,
} from '../ports/agent.ts';
import { appPages } from '../shared/app-links.ts';
import { isEnterKey } from '../shared/browser-keys.ts';
import type { VaultActivityReason } from '../shared/contracts.ts';
import { untrustedBlock } from '../shared/untrusted.ts';
import { actionTarget } from './action-presentation.ts';
import type { createActivityLog } from './activity-log.ts';
import { createActivityLine, type createActivity } from './activity.ts';
import type { AddedSkills } from './added-skills.ts';
import type { createAgentReactionService } from './agent-reactions.ts';
import type { CaptureAnalytics, createAnalytics } from './analytics.ts';
import type { createApprovalTargetVerifier } from './approval-targets.ts';
import { turnOrigin, type createApprovals } from './approvals.ts';
import type { localArtifacts } from './artifacts.ts';
import { botAction, botCreate, botDelete, type createBots } from './bots.ts';
import type { createChannels } from './channels.ts';
import type { createChatVerification } from './chat-verification.ts';
import type { ChromeBrowser } from './chrome-browser.ts';
import { publicText, type createCommunication } from './communication.ts';
import type { ApplicationAdapters } from './composition.ts';
import type { createComputerUse } from './computer-use.ts';
import { desktopMode, ownerId } from './config.ts';
import { pool } from './db.ts';
import type { createDiscoveredConnections } from './discovered-connections.ts';
import { logFailure } from './failure-log.ts';
import type { registerFeedback } from './feedback.ts';
import type { createIntegrations } from './integrations.ts';
import type { createLearnedSkills } from './learned-skills.ts';
import { spendingLimitReached, type createLedger } from './ledger.ts';
import type { LocalFiles } from './local-files.ts';
import type { createMailCheck } from './mail-check.ts';
import type { createMemoryLearning } from './memory-learning.ts';
import type { createMemoryService } from './memory.ts';
import { validateScheduledInstructions } from './owner-instructions.ts';
import type { createPayments } from './payments.ts';
import type { createPersonalService } from './personal.ts';
import type { createPhoneOffer } from './phone-offer.ts';
import type { createPreferencesStore } from './preferences.ts';
import type { createProactivity } from './proactivity.ts';
import { createTextRedactor, type environmentSecrets } from './redaction.ts';
import type { createSpeech } from './speech.ts';
import type { createTaskClassification } from './task-classification.ts';
import type { createTasks } from './tasks.ts';
import { withTurnLock, workOrigin, type TurnRef } from './thread.ts';
import type { createTriage } from './triage.ts';
import type { TrustBasis } from './trust-basis.ts';
import type { ThreadDependencies } from './turn-context.ts';
import { askedBecause, type createTrust } from './trust.ts';
import { createTurnIntegration } from './turn-integration.ts';
import { createTurnManage } from './turn-manage.ts';
import type { createVaultAccess } from './vault-access.ts';
import { credentialOrigin, credentialOrigins, type createVault } from './vault.ts';
import type { createWorkAdmission, createWorkConsumers } from './work-admission.ts';

interface ThreadDependencyServices {
  adapters: Pick<
    ApplicationAdapters,
    | 'model'
    | 'models'
    | 'classificationCurator'
    | 'traces'
    | 'integrations'
    | 'scheduledReadRetryDelayMs'
  >;
  alternativeModel(models: ApplicationAdapters['models']): { label: string } | undefined;
  communication: ReturnType<typeof createCommunication>;
  tasks: ReturnType<typeof createTasks>;
  captureAnalytics: CaptureAnalytics;
  ledger: ReturnType<typeof createLedger>;
  secrets: ReturnType<typeof environmentSecrets>;
  analytics: Awaited<ReturnType<typeof createAnalytics>>;
  admission: ReturnType<typeof createWorkAdmission>;
  taskClassification: ReturnType<typeof createTaskClassification>;
  proactivity: ReturnType<typeof createProactivity>;
  consumers: ReturnType<typeof createWorkConsumers>;
  artifacts: typeof localArtifacts;
  workspace: ApplicationAdapters['workspace'];
  previews: ApplicationAdapters['linkPreviews'];
  mailCheck: ReturnType<typeof createMailCheck>;
  approvals: Awaited<ReturnType<typeof createApprovals>>;
  phoneOffer: ReturnType<typeof createPhoneOffer>;
  chatVerification: Awaited<ReturnType<typeof createChatVerification>>;
  reactions: ReturnType<typeof createAgentReactionService>;
  runtime: { runTurn(context: RuntimeContext): Promise<RuntimeResult> };
  turnUsedSkills: Map<string, Set<string>>;
  learnedSkills: ReturnType<typeof createLearnedSkills>;
  personal: ReturnType<typeof createPersonalService>;
  accountProfile: NonNullable<ThreadDependencies['accountProfile']>;
  integrations: Awaited<ReturnType<typeof createIntegrations>>;
  discovered: Awaited<ReturnType<typeof createDiscoveredConnections>>;
  memory: ReturnType<typeof createMemoryService>;
  trust: ReturnType<typeof createTrust>;
  describeModelChoice(input: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;
  browserStepArgs(request: BrowserStep): Record<string, unknown>;
  computer: ApplicationAdapters['computer'];
  speech: ReturnType<typeof createSpeech>;
  speechPreferences: ReturnType<typeof createPreferencesStore>;
  readyDrafts(): Awaited<ReturnType<typeof registerFeedback>>;
  triage: ReturnType<typeof createTriage>;
  addedSkills: AddedSkills;
  learning: ReturnType<typeof createMemoryLearning>;
  getChannels(): Awaited<ReturnType<typeof createChannels>> | undefined;
  activityLog: ReturnType<typeof createActivityLog>;
  bots: ReturnType<typeof createBots>;
  activity: ReturnType<typeof createActivity>;
  payments: Awaited<ReturnType<typeof createPayments>>;
  vault: Awaited<ReturnType<typeof createVault>>;
  permitVault(
    turn: TurnRef,
    target: { origin: string; kind: 'sign_in'; account?: string; itemId?: string },
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ): Promise<{ reason: VaultActivityReason; basis?: TrustBasis } | { question: string }>;
  vaultAccess: Awaited<ReturnType<typeof createVaultAccess>>;
  localFiles: LocalFiles;
  computerUse: ReturnType<typeof createComputerUse>;
  chromeBrowser: ChromeBrowser;
  approvalTargets: ReturnType<typeof createApprovalTargetVerifier>;
  safeIntegrationFailure(error: unknown, limit?: number): string;
}

function createObserveTurn(
  services: ThreadDependencyServices,
): NonNullable<ThreadDependencies['observeTurn']> {
  const { analytics, admission, ledger, taskClassification, proactivity, adapters } = services;
  return (turnId, operation, sessionId, analyticsSession) => {
    const observe = (ids?: { thread_id: string; turn_id: string }) =>
      analytics
        .withRun(
          ownerId,
          async () => {
            try {
              await operation();
            } finally {
              const consent = analytics.currentRun(ownerId)?.consent;
              void admission
                .run(() => ledger.withTurn(turnId, () => taskClassification.run(turnId, consent)))
                ?.catch(() => {});
            }
          },
          { traceIds: ids, session: analyticsSession },
        )
        .finally(() => {
          const due = () => proactivity.due();
          void admission
            .run(() => (adapters.traces ? adapters.traces.outsideTurn(due) : due()))
            ?.catch((error) => logFailure('proactivity_wake', error));
        });
    const traces = adapters.traces;
    return traces
      ? traces.captureTurn(turnId, () => traces.withTurn({ turnId, sessionId }, observe))
      : observe();
  };
}

function createRunTurn(services: ThreadDependencyServices): ThreadDependencies['runTurn'] {
  const { adapters, ledger, runtime, turnUsedSkills, learnedSkills, proactivity } = services;
  return async (context) => {
    const automaticWork =
      !context.currentMessageId &&
      (Boolean(context.proactivity) ||
        Boolean(
          (
            await pool.query(
              'SELECT 1 FROM tasks WHERE owner_id=$1 AND session_id=$2 AND activity_key IS NOT NULL',
              [ownerId, context.sessionId],
            )
          ).rowCount,
        ));
    const origin = adapters.models && (await workOrigin(context.turnId));
    const follows = origin ? adapters.models!.workModel(origin).follows : 'chat';
    const modelChosen = follows !== 'chat' && follows !== 'light';
    const delegateModel = modelChosen ? undefined : (adapters.models?.light() ?? undefined);
    const run = () =>
      ledger.withTurn(
        context.turnId,
        () =>
          runtime
            .runTurn({
              ...context,
              ...(modelChosen ? { modelChosen } : {}),
              ...(delegateModel ? { delegateModel } : {}),
              runtimeHost: desktopMode ? 'desktop' : 'server',
            })
            .then(
              (result) => {
                const used = turnUsedSkills.get(context.turnId);
                if (used?.size) {
                  turnUsedSkills.delete(context.turnId);
                  for (const name of used) void learnedSkills.recordOutcome(name, true);
                }
                return result;
              },
              (error) => {
                const used = turnUsedSkills.get(context.turnId);
                if (used?.size) {
                  turnUsedSkills.delete(context.turnId);
                  const transient =
                    context.signal?.aborted ||
                    error instanceof ModelRequestError ||
                    error instanceof ContextLimitError ||
                    error instanceof OutputLimitError ||
                    (error instanceof Error &&
                      (error.name === 'AbortError' || error.message === spendingLimitReached));
                  if (!transient)
                    for (const name of used) void learnedSkills.recordOutcome(name, false);
                }
                throw error;
              },
            )
            .finally(() => proactivity.release(context.turnId)),
        Boolean(context.spendingLimitReached),
        Boolean(context.automatic),
      );
    return automaticWork ? ledger.withPreparation(context.turnId, run) : run();
  };
}

function createTask(services: ThreadDependencyServices): NonNullable<ThreadDependencies['task']> {
  const { personal, trust, describeModelChoice, tasks } = services;
  return async (turn, raw, sourceMessageId, priorMessageId, priorHandoff, sourcePrompt) => {
    const request = raw as { action?: unknown; model?: unknown } | undefined;
    if (request?.action === 'start' && request.model) {
      const current = (
        await pool.query<{ proactive: boolean; chat: boolean }>(
          'SELECT proactive,session_id IN (thread_id,bot_id) AS chat FROM turns WHERE id=$1 AND owner_id=$2',
          [turn.turnId, ownerId],
        )
      ).rows[0];
      if (!current?.chat || current.proactive)
        throw new Error('Only a task the owner starts from chat can have its own model.');
      const choice = await personal.validateReview('model_select', {
        scope: 'chat',
        ...(request.model as Record<string, unknown>),
      });
      const verdict = await trust.check(turn, 'NOD_model_select', {
        ...choice,
        scope: 'task',
        targetModel: await describeModelChoice({ ...choice, scope: 'task' }),
      });
      if (verdict.confirm)
        throw new Error(
          'The owner did not ask for a model for this task. Start it without model, or ask the owner first.',
        );
      const { connectionId, modelId, effort } = choice as Record<string, unknown>;
      return tasks.execute(
        turn,
        { ...(raw as object), model: { connectionId, modelId, effort } },
        sourceMessageId,
        priorMessageId,
        priorHandoff,
        sourcePrompt,
      );
    }
    return tasks.execute(turn, raw, sourceMessageId, priorMessageId, priorHandoff, sourcePrompt);
  };
}

function createConnections(
  services: ThreadDependencyServices,
): NonNullable<ThreadDependencies['connections']> {
  const { integrations, communication } = services;
  return async (...args) => {
    const result = await integrations.manageConnections(...args);
    if (!('url' in result) || !('name' in result) || typeof result.name !== 'string') return result;
    const turn = args[2];
    try {
      if (!turn) throw new Error('The connection needs an active conversation.');
      const message = await communication.present(
        turn.threadId,
        {
          kind: 'connection',
          app: result.name,
          operation: 'operation' in result ? result.operation : 'connect',
          ...('account' in result ? { account: result.account } : {}),
          next: 'complete_private_sign_in',
        },
        undefined,
        turn.turnId,
      );
      return { ...result, message };
    } catch (error) {
      await integrations
        .abandonSetup(
          createHash('sha256').update(new URL(result.url).href).digest('hex'),
          'unknown',
        )
        .catch((cleanup) => logFailure('connection_abandon', cleanup));
      throw error;
    }
  };
}

function createBrowserStep(services: ThreadDependencyServices): ThreadDependencies['browserStep'] {
  const { browserStepArgs, trust, computer, ledger, approvals } = services;
  return async (turn, request, signal, admit) => {
    const args = browserStepArgs(request);
    const verdict = await trust.check(turn, 'NOD_browser', args, signal);
    const prepareConfirmation = async () => {
      const control = request.page.controls?.[0];
      const namedControl =
        control?.name.trim() && !['RootWebArea', 'WebArea', 'document'].includes(control.role);
      const form = request.page.submits;
      const knownForm = typeof form === 'object' && form.method.trim() && form.to.trim();
      const enter =
        (request.step.action === 'press' && isEnterKey(request.step.key)) ||
        (request.step.action === 'type' && /[\r\n]/.test(request.step.text ?? ''));
      if (
        !namedControl &&
        ((request.step.action === 'click' &&
          (request.step.x !== undefined ||
            request.step.y !== undefined ||
            request.step.points !== undefined ||
            !knownForm)) ||
          (enter && !knownForm))
      ) {
        const action =
          request.step.action === 'click'
            ? 'click'
            : request.step.action === 'type'
              ? 'typed line break'
              : 'Enter press';
        throw new Error(
          `The ${action} target is not identified. Inspect a fresh snapshot or screenshot and choose the actual control. Do not ask the owner to approve an unidentified ${action}.`,
        );
      }
      const visible =
        turn.browserId &&
        (await computer
          .act(
            turn.browserId,
            {
              action: 'evaluate',
              script: 'document.body.innerText',
              readOnly: true,
              expectOrigin: request.page.origin,
              expectUrl: request.page.url,
            },
            signal,
          )
          .then(
            (page) => {
              try {
                return JSON.parse(page.text.slice(page.text.indexOf('\n') + 1)) as unknown;
              } catch {
                return undefined;
              }
            },
            () => undefined,
          ));
      return typeof visible === 'string' && visible.trim()
        ? { pageText: publicText(visible.slice(0, 20_000)) }
        : {};
    };
    if (!verdict.confirm) {
      if (verdict.basis.kind === 'read') return 'run';
      const basis = verdict.basis;
      const allowed = {
        record: () =>
          ledger.action(turn.turnId, 'NOD_browser', basis, actionTarget('NOD_browser', args)),
      };
      const handoff = await approvals.request(turn, 'NOD_browser', args, {
        allowed: true,
        prepareConfirmation,
        admit: async (asks, read) => {
          if (asks && request.subagent) throw new Error('A subagent cannot ask the owner.');
          await admit?.(asks, read);
        },
        signal,
        run: async () => 'run',
      });
      return handoff === 'run'
        ? allowed
        : handoff && typeof handoff === 'object' && appConfirmation in handoff
          ? handoff
          : { result: handoff };
    }
    if (request.subagent) return 'refused';
    const result = await approvals.request(turn, 'NOD_browser', args, {
      signal,
      admit,
      details: askedBecause(verdict),
      prepareConfirmation,
    });
    return result && typeof result === 'object' && appConfirmation in result ? result : { result };
  };
}

function createManage(services: ThreadDependencyServices): ThreadDependencies['manage'] {
  const {
    approvals,
    trust,
    proactivity,
    readyDrafts,
    ledger,
    personal,
    triage,
    describeModelChoice,
    learnedSkills,
    addedSkills,
    turnUsedSkills,
    learning,
    getChannels,
    activityLog,
    adapters,
    bots,
    activity,
  } = services;

  const baseManage = createTurnManage({
    ownerId,
    getApprovals: () => approvals,
    getTrust: () => trust,
    getProactivity: () => proactivity,
    readyDrafts,
    ledger,
    personal,
    triage,
    describeModelChoice,
    learnedSkills,
    addedSkills,
    turnUsedSkills,
    learning,
    getChannels,
    activityLog,
  });
  return async (turn, action, args, input) => {
    const { admit, signal, ...provenance } = input;
    if (action === 'bot_list') {
      const view = adapters.models?.view();
      const team = {
        bots: await (async () => {
          const [owned, live] = await Promise.all([bots.work(), activity.current()]);
          return (await bots.list()).map(
            ({ avatar: _avatar, latestReply: _latest, lastMessage: _last, ...bot }) => {
              const now = live.find((item) => item.botId === bot.id && !item.background);
              return {
                ...bot,
                now: now?.step ?? now?.title ?? null,
                note: `team/${bot.id}.md`,
                ...owned(bot.id),
              };
            },
          );
        })(),
        models: (view?.connections ?? [])
          .filter((connection) => connection.status === 'connected')
          .flatMap((connection) =>
            connection.models
              .filter((model) => !model.audio)
              .map((model) => ({
                connectionId: connection.id,
                modelId: model.id,
                name: model.name,
                efforts: model.efforts,
              })),
          ),
        nodModel: view?.selection ?? null,
      };
      return untrustedBlock('bot list', JSON.stringify(team));
    }
    if (action === 'bot_create' || action === 'bot_update') {
      const update = action === 'bot_update' ? botAction.parse(args) : undefined;
      const caller = turn.chat ?? null;
      const target = update ?? botCreate.parse(args);
      const botName = update ? (await bots.get(pool, update.id)).name : undefined;
      const verdict = await trust.check(
        turn,
        `NOD_${action}`,
        {
          ...target,
          ...(botName ? { botName } : {}),
          ...(update && caller && update.id === caller ? { askedIn: `${botName}'s own chat` } : {}),
        },
        signal,
      );
      return approvals.request(turn, `NOD_${action}`, target, {
        ...provenance,
        signal,
        allowed: !verdict.confirm,
        ...(verdict.confirm ? {} : { basis: verdict.basis }),
        admit,
        details: {
          ...(botName ? { botName } : {}),
          ...(verdict.confirm ? askedBecause(verdict) : {}),
        },
      });
    }
    if (action === 'bot_delete') {
      const target = botDelete.parse(args);
      const botName = (await bots.get(pool, target.id)).name;
      return approvals.request(turn, 'NOD_bot_delete', target, {
        ...provenance,
        signal,
        allowed: false,
        admit,
        details: {
          botName,
          reason: 'Deleting a bot always requires the owner to confirm first.',
        },
      });
    }
    if (
      [
        'notification_preferences_update',
        'model_select',
        'schedule_create',
        'schedule_update',
        'schedule_pause',
      ].includes(action)
    ) {
      await personal.assertOwnTarget(action, args, turn.turnId);
    }
    if (action === 'memory_learn') {
      await admit?.(false);
      const origin = await turnOrigin(turn.turnId);
      if (!origin || !['user', 'task'].includes(origin.source))
        throw new Error('Only work the owner started, in chat or a task, can save to memory.');
      const turnLock = signal ? { turnId: turn.turnId, signal } : turn.turnId;
      return learning.remember(
        args,
        provenance.sourceMessageId,
        (write) => withTurnLock(turnLock, write),
        signal,
        turn.chat ?? null,
      );
    }
    return baseManage(turn, action, args, input);
  };
}

function createRequestCredential(
  services: ThreadDependencyServices,
): ThreadDependencies['requestCredential'] {
  const { vault, permitVault, vaultAccess } = services;
  return async (turn, { savedLoginId, ...request }, admit) => {
    const origin = credentialOrigin(request.origin);
    const saved = async () =>
      (await vault.list(ownerId)).filter((entry) =>
        credentialOrigins(origin).includes(entry.origin),
      );
    const login =
      request.kind === 'otp'
        ? await vault.authenticatorLogin(turn, ownerId, origin, savedLoginId)
        : await saved().then((entries) =>
            savedLoginId !== undefined
              ? entries.find((entry) => entry.id === savedLoginId)
              : entries.length === 1
                ? entries[0]
                : undefined,
          );
    const handoff = async () => {
      await admit?.(true);
      return { handoff: true as const };
    };
    if (!login) return handoff();
    const access = await permitVault(
      turn,
      {
        origin,
        kind: 'sign_in',
        itemId: login.id,
        account: [login.label, login.usernameHint].filter(Boolean).join(' · '),
      },
      admit,
    );
    if ('question' in access) return { [appConfirmation]: access.question };
    if (!(await vault.fill(turn, ownerId, login.id, request))) return handoff();
    await vaultAccess.record(turn, {
      action: request.kind === 'otp' ? 'code' : 'sign_in',
      origin,
      reason: access.reason,
      itemId: login.id,
      itemKind: 'login',
      ...(access.basis ? { basis: access.basis } : {}),
    });
    return { filled: true as const };
  };
}

export function createThreadDependencies(services: ThreadDependencyServices): ThreadDependencies {
  const {
    communication,
    tasks,
    captureAnalytics,
    adapters,
    alternativeModel,
    ledger,
    secrets,
    consumers,
    artifacts,
    workspace,
    previews,
    mailCheck,
    approvals,
    phoneOffer,
    chatVerification,
    reactions,
    proactivity,
    personal,
    accountProfile,
    integrations,
    discovered,
    memory,
    learnedSkills,
    speech,
    speechPreferences,
    payments,
    localFiles,
    computerUse,
    chromeBrowser,
    trust,
    approvalTargets,
    safeIntegrationFailure,
  } = services;
  return {
    present: communication.present,
    taskChecks: tasks.resumeDue,
    analytics: captureAnalytics,
    currentModel: () => adapters.model,
    ...(adapters.models
      ? {
          workModel: async (turnId: string) => {
            const origin = await workOrigin(turnId);
            if (!origin) return undefined;
            const { selection } = adapters.models!.workModel(origin);
            const { provider, name } = adapters.models!.describe(selection);
            return { selection, provider, name };
          },
        }
      : {}),
    modelAlternative: () => {
      const other = alternativeModel(adapters.models);
      return other
        ? `Your ${other.label} connection is also set up: you can switch to it in ${appPages['/settings/models']}.`
        : undefined;
    },
    desktopRuntime: desktopMode,
    taskClassification: true,
    ...(adapters.classificationCurator
      ? {
          activityLine: (() => {
            const line = createActivityLine(
              ledger.curator(adapters.classificationCurator),
              createTextRedactor(secrets),
            );
            return (
              turnId: string,
              input: { text: string; question?: string },
              signal: AbortSignal,
            ) => ledger.withTurn(turnId, () => line(input, signal));
          })(),
        }
      : {}),
    observeTurn: createObserveTurn(services),
    consumers,
    artifacts,
    writeArtifact: workspace.writeArtifact.bind(workspace),
    workspaceAvailable: () => workspace.available?.() !== false,
    readArtifact: workspace.readArtifact.bind(workspace),
    cardImage: previews?.image ? (url, signal) => previews.image!(url, signal) : undefined,
    mapTile: previews?.mapTile
      ? (zoom, x, y, signal) => previews.mapTile!(zoom, x, y, signal)
      : undefined,
    mailCheck,
    executeConfirmation: approvals.executeConfirmed,
    stoppedOutcomes: approvals.stoppedOutcomes,
    phoneOfferAnswered: phoneOffer.answered,
    bindVerificationQuestion: chatVerification.bindQuestion,
    reactToMessage: reactions.react,
    proactivity: proactivity.context,
    runTurn: createRunTurn(services),
    spendingLimit: ledger.reachedLimit,
    checkIn: ledger.checkIn,
    scheduleCache: personal.scheduleCache,
    scheduleDefault: personal.scheduleDefault,
    skipTurn: async (sourceId) =>
      sourceId.startsWith('proactivity:') && !(await proactivity.canRun()),
    accountProfile,
    connectedApps: integrations.connectedApps,
    mcpServers: discovered.servers,
    memoryContext: memory.context,
    recall: personal.recall,
    learnedSkills: learnedSkills.index,
    taskContext: tasks.context,
    settleTask: tasks.settle,
    taskLedger: tasks.read,
    task: createTask(services),
    startTurn: async (turn) => {
      const origin = await turnOrigin(turn.turnId);
      if (origin?.source === 'schedule') validateScheduledInstructions(origin.scheduleInstruction);
      await tasks.inherit(turn);
    },
    connections: createConnections(services),
    browserStep: createBrowserStep(services),
    speech,
    audioReplies: async () => (await speechPreferences.get()).speechReply,
    manage: createManage(services),
    requestPayment: async (turn, input, show, admit) => {
      await admit?.(true);
      const { image, ...result } = await payments.request(turn, input);
      await show(image);
      return result;
    },
    requestCredential: createRequestCredential(services),
    localFiles: localFiles.available,
    computerUse: computerUse.available,
    chromeBrowser: chromeBrowser.available,
    endTurn: (turnId) => chromeBrowser.endTurn(turnId),
    integration: createTurnIntegration({
      ownerId,
      adapters,
      getTrust: () => trust,
      approvals,
      approvalTargets,
      chromeBrowser,
      computerUse,
      localFiles,
      integrations,
      discovered,
      ledger,
      safeIntegrationFailure,
    }),
  };
}
