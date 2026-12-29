import { z } from 'zod';
import {
  ScheduledAppReadError,
  ScheduledEmailError,
  awaitScheduledReadRetry,
  randomScheduledReadRetryDelayMs,
  refusedBeforeForwarding,
  sendsEmail,
  connectionCode,
  type IntegrationProvider,
} from '../ports/integrations.ts';
import { actionTarget, objectIds } from './action-presentation.ts';
import type { createApprovalTargetVerifier } from './approval-targets.ts';
import { turnOrigin, turnStartedSideEffect, type createApprovals } from './approvals.ts';
import { isChromeAction, type ChromeBrowser } from './chrome-browser.ts';
import { isComputerAction, type createComputerUse } from './computer-use.ts';
import type { createDiscoveredConnections } from './discovered-connections.ts';
import { hasWorkspaceFiles } from './integration-files.ts';
import type { createIntegrations } from './integrations.ts';
import type { createLedger } from './ledger.ts';
import { isLocalFilesAction, type LocalFiles } from './local-files.ts';
import { validateInstructionRevision } from './owner-instructions.ts';
import { runningTurnFence, turnStreamedReply, withTurnLock, type TurnRef } from './thread.ts';
import type { ThreadDependencies } from './turn-context.ts';
import { askedBecause, type createTrust } from './trust.ts';

type ComputerUse = ReturnType<typeof createComputerUse>;
type CallOptions = Parameters<ThreadDependencies['integration']>[3];

interface TurnIntegrationServices {
  ownerId: string;
  adapters: {
    integrations: Pick<IntegrationProvider, 'connectionBackoff'>;
    scheduledReadRetryDelayMs?: () => number;
  };
  getTrust(): ReturnType<typeof createTrust>;
  approvals: Awaited<ReturnType<typeof createApprovals>>;
  approvalTargets: ReturnType<typeof createApprovalTargetVerifier>;
  chromeBrowser: ChromeBrowser;
  computerUse: ComputerUse;
  localFiles: LocalFiles;
  integrations: Awaited<ReturnType<typeof createIntegrations>>;
  discovered: Awaited<ReturnType<typeof createDiscoveredConnections>>;
  ledger: ReturnType<typeof createLedger>;
  safeIntegrationFailure(error: unknown, limit?: number): string;
}

function transientAppFailure(error: unknown): { coded: boolean } | undefined {
  const failure = z
    .object({
      upstreamStatus: z.number().optional(),
      status: z.number().optional(),
      code: z.string().optional(),
      reason: z.string().optional(),
    })
    .safeParse(error);
  if (!failure.success) return undefined;
  const status = failure.data.upstreamStatus ?? failure.data.status;
  const transient =
    status === undefined
      ? failure.data.reason === 'timeout' || failure.data.reason === 'unavailable'
      : status === 429 || (status >= 500 && status <= 599);
  if (!transient) return undefined;
  return { coded: connectionCode(failure.data.code) !== undefined };
}

function emailNotSent(error: unknown) {
  const failure = z
    .object({
      upstreamStatus: z.number().optional(),
      status: z.number().optional(),
      code: z.string().optional(),
      notRun: z.boolean().optional(),
    })
    .safeParse(error);
  if (!failure.success) return false;
  const status = failure.data.upstreamStatus ?? failure.data.status;
  return (
    failure.data.notRun === true ||
    refusedBeforeForwarding(failure.data.code) ||
    (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 409)
  );
}

async function chromeAction(
  { approvals, chromeBrowser, getTrust, ledger }: TurnIntegrationServices,
  turn: TurnRef,
  action: Parameters<ChromeBrowser['needsCheck']>[0],
  args: Record<string, unknown>,
  options: CallOptions,
) {
  const trust = getTrust();
  const prepared = await chromeBrowser.prepare(turn, action, args, options.signal);
  if (!chromeBrowser.needsCheck(action)) {
    await options.admit?.(false, true);
    return chromeBrowser.execute(turn, action, prepared, options.signal);
  }
  const verdict = await trust.check(
    turn,
    action,
    chromeBrowser.checked(action, prepared),
    options.signal,
  );
  await options.admit?.(verdict.confirm);
  return approvals.request(turn, action, prepared, {
    allowed: !verdict.confirm,
    signal: options.signal,
    run: async () => {
      const result = await chromeBrowser.execute(turn, action, prepared, options.signal);
      await ledger.action(
        turn.turnId,
        action,
        verdict.confirm ? { kind: 'approved' } : verdict.basis,
        actionTarget(action, prepared),
      );
      return result;
    },
    details: verdict.confirm ? askedBecause(verdict) : {},
  });
}

async function computerAction(
  { approvals, computerUse, getTrust, ledger }: TurnIntegrationServices,
  turn: TurnRef,
  action: Parameters<ComputerUse['needsCheck']>[0],
  args: Record<string, unknown>,
  options: CallOptions,
) {
  const trust = getTrust();
  if (action === 'COMPUTER_KEEP_OUT') {
    await options.admit?.(false);
    return withTurnLock({ turnId: turn.turnId, signal: options.signal }, async (client) => ({
      keptOut: await computerUse.keepOut(turn, String(args.bundle ?? ''), client),
    }));
  }
  const prepared = await computerUse.prepare(turn, action, args, options.signal);
  if (!computerUse.needsCheck(action, prepared)) {
    await options.admit?.(false, action !== 'COMPUTER_FOCUS');
    return computerUse.execute(turn, action, prepared, options.signal);
  }
  const verdict = await trust.check(
    turn,
    action,
    computerUse.checked(action, prepared),
    options.signal,
  );
  await options.admit?.(verdict.confirm);
  return approvals.request(turn, action, prepared, {
    allowed: !verdict.confirm,
    signal: options.signal,
    run: async () => {
      const result = await computerUse.execute(turn, action, prepared, options.signal);
      await ledger.action(
        turn.turnId,
        action,
        verdict.confirm ? { kind: 'approved' } : verdict.basis,
        actionTarget(action, prepared),
      );
      return result;
    },
    details: verdict.confirm ? askedBecause(verdict) : {},
  });
}

function appExecution(
  { adapters, getTrust, integrations, ownerId, safeIntegrationFailure }: TurnIntegrationServices,
  turn: TurnRef,
  action: string,
  options: CallOptions,
  scheduled: boolean,
) {
  const trust = getTrust();
  const confirmReadRetryIsReadOnly = async (
    input: Record<string, unknown>,
    signal: AbortSignal,
    requireSchema: boolean,
  ) => {
    if (action === 'SEARCH_TOOLS') return true;
    const schema = integrations.toolSchema(action);
    if (requireSchema && (!schema || Object.keys(schema).length === 0)) return false;
    try {
      return await trust.readOnly(action, input, schema ?? {}, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      return false;
    }
  };
  const isComposioAction =
    !isLocalFilesAction(action) &&
    action !== 'CONNECTED_HTTP' &&
    action !== 'CONNECTED_MCP_CALL' &&
    action !== 'CONNECTED_CLI';
  const composioPaused = () =>
    isComposioAction && Boolean(adapters.integrations.connectionBackoff?.());
  const turnAlreadyCommitted = async () =>
    turnStreamedReply(turn.turnId) || (await turnStartedSideEffect(turn.turnId));
  const scheduledRunActed = () => turnStartedSideEffect(turn.turnId, false);
  const executeApp = async (
    input: Record<string, unknown>,
    binding: string | undefined,
    work: 'read' | 'background' | 'action',
    validate?: (client: import('pg').PoolClient) => Promise<void>,
  ) => {
    try {
      return await integrations.execute(
        ownerId,
        action,
        input,
        turn,
        options.signal,
        binding,
        work,
      );
    } catch (error) {
      if (scheduled && work === 'action' && sendsEmail(action)) {
        if (options.signal?.aborted) throw error;
        const emailFailure = (cause: unknown) =>
          new ScheduledEmailError(
            safeIntegrationFailure(cause, 2_000),
            emailNotSent(cause),
            Boolean(transientAppFailure(cause)),
          );
        const fenceToken = runningTurnFence(turn.turnId);
        if (!emailNotSent(error) || !transientAppFailure(error) || fenceToken === undefined)
          throw emailFailure(error);
        await awaitScheduledReadRetry(
          adapters.scheduledReadRetryDelayMs?.() ?? randomScheduledReadRetryDelayMs(),
          options.signal,
        );
        try {
          return await integrations.execute(
            ownerId,
            action,
            input,
            turn,
            options.signal,
            binding,
            'read',
            false,
            () =>
              withTurnLock(
                { turnId: turn.turnId, signal: options.signal, fenceToken },
                async (client) => {
                  await validate?.(client);
                },
              ),
          );
        } catch (resent) {
          throw options.signal?.aborted ? resent : emailFailure(resent);
        }
      }
      const interactiveFailure =
        work === 'read' && action !== 'SEARCH_TOOLS' ? transientAppFailure(error) : undefined;
      if (
        interactiveFailure &&
        !interactiveFailure.coded &&
        !hasWorkspaceFiles(input) &&
        !composioPaused() &&
        !(await turnAlreadyCommitted()) &&
        (await confirmReadRetryIsReadOnly(input, options.signal, true))
      ) {
        const retryMs = adapters.scheduledReadRetryDelayMs?.() ?? 350;
        await awaitScheduledReadRetry(Math.min(retryMs, 2000), options.signal);
        const fenceToken = runningTurnFence(turn.turnId);
        if (fenceToken === undefined) throw error;
        const verifyBeforeRetryDispatch = async () => {
          if (composioPaused()) throw error;
          await withTurnLock(
            { turnId: turn.turnId, signal: options.signal, fenceToken },
            async () => {
              if (await turnAlreadyCommitted()) throw error;
            },
          );
        };
        await verifyBeforeRetryDispatch();
        return integrations.execute(
          ownerId,
          action,
          input,
          turn,
          options.signal,
          binding,
          work,
          false,
          verifyBeforeRetryDispatch,
        );
      }
      const scheduledRead = scheduled && work === 'background';
      const readFailure = (cause: unknown) => {
        const transient = transientAppFailure(cause);
        const refused = Boolean(transient && (transient.coded || composioPaused()));
        return new ScheduledAppReadError(
          safeIntegrationFailure(cause, refused ? undefined : 2_000),
          refused,
          Boolean(transient),
        );
      };
      const failure = scheduledRead ? transientAppFailure(error) : undefined;
      if (!failure) throw scheduledRead && !options.signal?.aborted ? readFailure(error) : error;
      const paused = () => !failure.coded && composioPaused();
      if (
        paused() ||
        hasWorkspaceFiles(input) ||
        (await scheduledRunActed()) ||
        !(await confirmReadRetryIsReadOnly(input, options.signal, !failure.coded))
      )
        throw readFailure(error);
      await awaitScheduledReadRetry(
        adapters.scheduledReadRetryDelayMs?.() ?? randomScheduledReadRetryDelayMs(),
        options.signal,
      );
      const scheduledFence = runningTurnFence(turn.turnId);
      let retryStopped: ScheduledAppReadError | undefined;
      const verifyBeforeScheduledRetry = async () => {
        if (scheduledFence === undefined || paused()) {
          retryStopped = readFailure(error);
          throw retryStopped;
        }
        await withTurnLock(
          { turnId: turn.turnId, signal: options.signal, fenceToken: scheduledFence },
          async () => {
            if (await scheduledRunActed()) {
              retryStopped = readFailure(error);
              throw retryStopped;
            }
          },
        );
      };
      await verifyBeforeScheduledRetry();
      try {
        return await integrations.execute(
          ownerId,
          action,
          input,
          turn,
          options.signal,
          binding,
          'read',
          false,
          verifyBeforeScheduledRetry,
        );
      } catch (retried) {
        if (retryStopped) throw retryStopped;
        throw options.signal?.aborted || retried instanceof ScheduledAppReadError
          ? retried
          : readFailure(retried);
      }
    }
  };
  return executeApp;
}

export function createTurnIntegration(
  services: TurnIntegrationServices,
): ThreadDependencies['integration'] {
  const {
    approvals,
    approvalTargets,
    discovered,
    getTrust,
    integrations,
    ledger,
    localFiles,
    ownerId,
  } = services;
  return async (turn, action, args, options) => {
    if (action === 'CONNECTED_HTTP') args = structuredClone(args);
    if (isChromeAction(action)) return chromeAction(services, turn, action, args, options);
    if (isComputerAction(action)) return computerAction(services, turn, action, args, options);
    const trust = getTrust();
    if (action === 'LOCAL_FILES_KEEP_OUT') {
      await options.admit?.(false);
      return withTurnLock({ turnId: turn.turnId, signal: options.signal }, async (client) => ({
        keptOut: await localFiles.keepOut(turn, String(args.path ?? ''), client),
      }));
    }
    const origin = await turnOrigin(turn.turnId);
    const readWork = origin?.source === 'user' ? 'read' : 'background';
    const scheduled = origin?.source === 'schedule';
    const executeApp = appExecution(services, turn, action, options, scheduled);
    if (action === 'SEARCH_TOOLS') {
      await options.admit?.(false, true);
      return executeApp(args, undefined, readWork);
    }
    if (isLocalFilesAction(action) && localFiles.available && !(await localFiles.enabled())) {
      await localFiles.assertStartedByOwner(turn);
      const input = { localFilesEnabled: true };
      const verdict = await trust.check(turn, 'NOD_notification_preferences_update', input);
      return approvals.request(turn, 'NOD_notification_preferences_update', input, {
        allowed: !verdict.confirm,
        ...(verdict.confirm ? {} : { basis: verdict.basis }),
        signal: options.signal,
        admit: options.admit,
        details: {
          ...(verdict.confirm ? askedBecause(verdict) : {}),
          ...(typeof args.path === 'string' ? { requestedPath: args.path } : {}),
          accessScope:
            'Enable local file access in the home folder and external drives for work the owner starts. Hidden files, secrets, private system folders and kept-out folders stay blocked. This enables the setting only; the requested file action has not run.',
        },
      });
    }
    await integrations.assertOffered(ownerId, action, options.signal);
    const prepare = async () => {
      if (hasWorkspaceFiles(args)) {
        const ref = options.signal ? { turnId: turn.turnId, signal: options.signal } : turn.turnId;
        await withTurnLock(ref, async () => {});
        const result = await integrations.prepare(
          ownerId,
          action,
          args,
          turn,
          options.signal,
          true,
        );
        await withTurnLock(ref, async () => {});
        return result;
      }
      return isLocalFilesAction(action)
        ? integrations.prepare(ownerId, action, args, turn, options.signal)
        : integrations.prepare(ownerId, action, args);
    };
    const resolved =
      isLocalFilesAction(action) || action === 'CONNECTED_HTTP' || action === 'CONNECTED_MCP_CALL'
        ? await prepare()
        : undefined;
    const connectedDetails =
      action === 'CONNECTED_HTTP' || action === 'CONNECTED_MCP_CALL'
        ? await discovered.approvalDetails(action, resolved!, options.signal)
        : undefined;
    const rawTrustArgs = resolved ?? args;
    const {
      account: _account,
      request: _request,
      mcpTool: _mcpTool,
      ...cleanTrustArgs
    } = rawTrustArgs;
    const trustArgs = connectedDetails
      ? {
          ...cleanTrustArgs,
          account: connectedDetails.account,
          ...('request' in connectedDetails ? { request: connectedDetails.request } : {}),
          ...('tool' in connectedDetails ? { mcpTool: connectedDetails.tool } : {}),
        }
      : rawTrustArgs;
    const verdict = await trust.check(turn, action, trustArgs, options.signal);
    const prepared = resolved ?? (await prepare());
    const confirmationSession = approvalTargets.createConfirmationSession({
      turn,
      action,
      prepared,
      verdict,
      readWork,
      signal: options.signal,
      httpDetails: connectedDetails,
    });
    const validate = async (client: import('pg').PoolClient) => {
      if (confirmationSession.verifiedInstructionRevision)
        await validateInstructionRevision(
          client,
          ownerId,
          confirmationSession.verifiedInstructionRevision,
        );
      if (
        confirmationSession.connected &&
        (await discovered.binding(String(prepared.connectionId), client)) !==
          confirmationSession.connected.verifiedBinding
      )
        throw Object.assign(
          new Error(
            `This connected account changed before ${verdict.confirm ? 'confirmation' : 'execution'}.`,
          ),
          { notRun: true },
        );
    };
    const result = await approvals.request(turn, action, prepared, {
      allowed: !verdict.confirm,
      ...(verdict.confirm ? {} : { basis: verdict.basis }),
      admit: options.admit,
      signal: options.signal,
      validate,
      run: async () => {
        const result = await executeApp(
          prepared,
          confirmationSession.executionBinding,
          !verdict.confirm && verdict.basis.kind === 'read' ? readWork : 'action',
          validate,
        );
        await ledger.action(
          turn.turnId,
          action,
          verdict.confirm ? { kind: 'approved' } : verdict.basis,
          actionTarget(action, prepared),
          objectIds(result),
        );
        return result;
      },
      details: verdict.confirm ? askedBecause(verdict) : {},
      prepareConfirmation: confirmationSession.prepareConfirmation,
    });
    return result;
  };
}
