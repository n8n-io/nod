import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { BrowserStep } from '../ports/agent.ts';
import { BrowserActionError, type BrowserAction } from '../ports/computer.ts';
import { fileBytes } from '../shared/files.ts';
import { actionTarget, objectIds } from './action-presentation.ts';
import type { ApplicationServices } from './application-services.ts';
import { createApprovalTargetVerifier } from './approval-targets.ts';
import { createApprovals, type ApprovalExecutionContext } from './approvals.ts';
import { botAction, botChange, botCreate, botDelete } from './bots.ts';
import { isChromeAction } from './chrome-browser.ts';
import { isComputerAction } from './computer-use.ts';
import { ownerId } from './config.ts';
import { cancellationTransaction, pool } from './db.ts';
import { refresh } from './events.ts';
import { hasWorkspaceFiles, saveIntegrationFiles } from './integration-files.ts';
import { privateEmailResult } from './integration-result.ts';
import { limitsInput } from './ledger.ts';
import { createErrorRedactor } from './redaction.ts';
import { lockThread, withTurnLock } from './thread.ts';
import { afterCommit, transaction } from './transaction.ts';

type ApprovalWiringServices = Pick<
  ApplicationServices,
  | 'computer'
  | 'workspace'
  | 'integrations'
  | 'discovered'
  | 'ledger'
  | 'safeIntegrationFailure'
  | 'chromeBrowser'
  | 'computerUse'
  | 'bots'
  | 'addedSkills'
  | 'personal'
  | 'mailCheck'
  | 'communication'
  | 'captureAnalytics'
  | 'secrets'
  | 'readyDrafts'
> & {
  getTrust(): ApplicationServices['trust'];
  getVaultAccess(): ApplicationServices['vaultAccess'];
};
type ApprovalTargets = ApplicationServices['approvalTargets'];

export const browserStepArgs = ({ step, page, typed, typedEarlier }: BrowserStep) => {
  const {
    timeZone: _timeZone,
    locale: _locale,
    expectOrigin: _expectOrigin,
    readOnly: _readOnly,
    expectUrl: _expectUrl,
    expectTarget: _expectTarget,
    ...command
  } = step as BrowserAction;
  return {
    website: page.origin,
    page: page.url,
    ...(page.target ? { target: page.target } : {}),
    step: step.action,
    ...(page.controls?.length ? { control: page.controls } : {}),
    ...(page.submits ? { submits: page.submits } : {}),
    ...(page.dropTarget?.length ? { dropTarget: page.dropTarget } : {}),
    ...(page.dialog !== undefined ? { dialog: page.dialog } : {}),
    ...(step.action === 'upload' ? { file: basename(step.path) } : {}),
    ...(typed.length ? { typedOnPage: typed } : {}),
    ...(typedEarlier.length ? { typedAtEarlierAddress: typedEarlier } : {}),
    command,
  };
};

const formSent = (value: unknown) => {
  const form = value as { method?: unknown; to?: unknown } | string | undefined;
  return typeof form === 'object' ? `${String(form.method)} ${String(form.to)}` : String(form);
};

async function replayBrowserStep(
  services: ApprovalWiringServices,
  args: Record<string, unknown>,
  provenance: { threadId: string; turnId: string; signal?: AbortSignal },
) {
  const { computer, workspace } = services;
  const command = args.command as Omit<BrowserAction, 'action'> & {
    action: BrowserAction['action'] | 'upload';
    path?: string;
  };
  const expectOrigin = String(args.website);
  const browserId = (
    await pool.query<{ session_id: string }>(
      'SELECT session_id FROM turns WHERE id=$1 AND owner_id=$2',
      [provenance.turnId, ownerId],
    )
  ).rows[0]?.session_id;
  const notRun = () =>
    Object.assign(new BrowserActionError('browser_target_changed'), { notRun: true });
  if (!browserId) throw notRun();
  const current = await computer
    .currentPage(
      browserId,
      command.action === 'upload'
        ? { action: 'click', selector: String(command.selector) }
        : (command as BrowserAction),
    )
    .catch(() => undefined);
  if (
    current?.origin !== expectOrigin ||
    current.url !== args.page ||
    current.dialog !== args.dialog ||
    current.target !== args.target ||
    !isDeepStrictEqual(current.controls?.length ? current.controls : undefined, args.control) ||
    !isDeepStrictEqual(
      current.dropTarget?.length ? current.dropTarget : undefined,
      args.dropTarget,
    ) ||
    formSent(current.submits) !== formSent(args.submits)
  )
    throw notRun();
  if (provenance.signal?.aborted) throw notRun();
  try {
    const page =
      command.action === 'upload'
        ? await computer.upload(
            browserId,
            {
              selector: String(command.selector),
              name: basename(String(command.path)),
              bytes: await workspace.readArtifact(
                provenance.threadId,
                String(command.path),
                fileBytes,
              ),
              expectOrigin,
              expectUrl: String(args.page),
              ...(args.target ? { expectTarget: String(args.target) } : {}),
            },
            provenance.signal,
          )
        : await computer.act(
            browserId,
            {
              ...(command as BrowserAction),
              expectOrigin,
              expectUrl: String(args.page),
              ...(args.target ? { expectTarget: String(args.target) } : {}),
            },
            provenance.signal,
          );
    return { url: page.url, page: page.text };
  } catch (error) {
    if (error instanceof BrowserActionError && error.code === 'browser_target_changed')
      throw notRun();
    throw error;
  }
}

async function runAppAction(
  services: ApprovalWiringServices,
  approvalTargets: ApprovalTargets,
  action: string,
  args: Record<string, unknown>,
  provenance: ApprovalExecutionContext,
) {
  const { integrations, ledger, workspace, mailCheck } = services;
  integrations.serviceWait('action', action);
  const turn = {
    threadId: provenance.threadId,
    turnId: provenance.turnId,
  };
  const { verifiedBinding, validateCalendar } = await approvalTargets.verifyConfirmedTarget(
    action,
    args,
    provenance,
  );
  const ready = hasWorkspaceFiles(args)
    ? await integrations
        .prepare(ownerId, action, args, turn, provenance.signal)
        .catch((error: unknown) => {
          throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
            notRun: true,
          });
        })
    : args;
  const result = await integrations.executeApproved(
    ownerId,
    action,
    ready,
    turn,
    provenance.signal,
    verifiedBinding,
    validateCalendar,
  );
  await ledger.action(
    provenance.turnId,
    action,
    provenance.basis ?? { kind: 'approved' },
    actionTarget(action, args, provenance.details),
    objectIds(result),
  );
  return privateEmailResult(
    (
      await saveIntegrationFiles(result, async (file) => {
        const name = `${randomUUID()}-${basename(file.name)}`;
        await workspace.writeArtifact(provenance.threadId, name, file.bytes);
        return `/workspace/${provenance.threadId}/${name}`;
      })
    ).value,
    mailCheck,
  );
}

async function executeApproved(
  services: ApprovalWiringServices,
  approvalTargets: ApprovalTargets,
  action: string,
  args: Record<string, unknown>,
  provenance: ApprovalExecutionContext,
) {
  const {
    chromeBrowser,
    ledger,
    computerUse,
    bots,
    readyDrafts,
    addedSkills,
    personal,
    getVaultAccess,
  } = services;
  if (
    action !== 'NOD_read_source' &&
    (
      await pool.query('SELECT proactive FROM turns WHERE id=$1 AND owner_id=$2', [
        provenance.turnId,
        ownerId,
      ])
    ).rows[0]?.proactive
  )
    throw Object.assign(
      new Error(
        'This background session can only read and prepare private work. Start an ordinary request to take this action.',
      ),
      { notRun: true },
    );
  if (isChromeAction(action)) {
    const result = await chromeBrowser.execute(
      { threadId: provenance.threadId, turnId: provenance.turnId },
      action,
      args,
      provenance.signal,
    );
    await ledger.action(
      provenance.turnId,
      action,
      provenance.basis ?? { kind: 'approved' },
      actionTarget(action, args, provenance.details),
    );
    return result;
  }
  if (isComputerAction(action)) {
    const result = await computerUse.execute(
      { threadId: provenance.threadId, turnId: provenance.turnId },
      action,
      args,
      provenance.signal,
    );
    await ledger.action(
      provenance.turnId,
      action,
      provenance.basis ?? { kind: 'approved' },
      actionTarget(action, args, provenance.details),
    );
    return result;
  }
  const turnLock = provenance.signal
    ? { turnId: provenance.turnId, signal: provenance.signal }
    : provenance.turnId;
  const scheduleWrite = [
    'NOD_schedule_pause',
    'NOD_schedule_cancel',
    'NOD_schedule_create',
    'NOD_schedule_update',
  ].includes(action);
  const botWrite = action === 'NOD_bot_create' || action === 'NOD_bot_update';
  const lockedWrite =
    action === 'NOD_limits_update' ||
    action === 'NOD_model_select' ||
    action.startsWith('NOD_memory_') ||
    action === 'NOD_notification_preferences_update';
  const result = await (action === 'NOD_bot_delete'
    ? cancellationTransaction(async (client) => {
        const id = botDelete.parse(args).id;
        const bot = await bots.get(client, id).catch(() => undefined);
        if (!bot) throw Object.assign(new Error('This bot was already removed.'), { notRun: true });
        await client.query('SELECT 1 FROM schedules WHERE owner_id=$1 AND bot_id=$2 FOR UPDATE', [
          ownerId,
          id,
        ]);
        const thread = await lockThread(client);
        if (thread.id !== provenance.threadId)
          throw Object.assign(new Error('The instruction conversation is no longer active.'), {
            notRun: true,
          });
        return withTurnLock(
          turnLock,
          async (locked) => {
            await bots.remove(locked, thread.id, id, 'agent');
            afterCommit(locked, refresh);
            return { id, name: bot.name, deleted: true };
          },
          client,
        );
      }, pool)
    : botWrite
      ? transaction(
          async (client) => {
            if ((await lockThread(client)).id !== provenance.threadId)
              throw Object.assign(new Error('The instruction conversation is no longer active.'), {
                notRun: true,
              });
            return withTurnLock(
              turnLock,
              async (locked) => {
                if (action === 'NOD_bot_create') {
                  const id = await bots.create(locked, botCreate.parse(args), 'chat');
                  afterCommit(locked, refresh);
                  return { id, name: (await bots.get(locked, id)).name };
                }
                const id = z.uuid().parse(args.id);
                const { id: _id, ...change } = args;
                await bots.update(locked, id, botChange.parse(change));
                afterCommit(locked, refresh);
                const { avatar: _avatar, ...updated } = await bots.get(locked, id);
                return updated;
              },
              client,
            );
          },
          pool,
          provenance.signal,
        )
      : action === 'NOD_browser'
        ? replayBrowserStep(services, args, provenance)
        : action === 'NOD_vault_allow'
          ? getVaultAccess().allow(args)
          : action === 'NOD_bug_report_send'
            ? readyDrafts().sendDraft(
                String(args.draftId),
                null,
                () => provenance.signal?.aborted === true,
              )
            : action === 'NOD_limits_update'
              ? withTurnLock(turnLock, (client) => ledger.setLimits(args, 'agent', client))
              : action === 'NOD_skill_add'
                ? withTurnLock(turnLock, (client) => addedSkills.addDraft(args, client))
                : scheduleWrite
                  ? transaction(
                      async (client) => {
                        if ((await lockThread(client)).id !== provenance.threadId)
                          throw Object.assign(
                            new Error('The instruction conversation is no longer active.'),
                            { notRun: true },
                          );
                        return withTurnLock(
                          turnLock,
                          (locked) =>
                            personal.manage(action.slice('NOD_'.length), args, provenance, {
                              client: locked,
                            }),
                          client,
                        );
                      },
                      pool,
                      provenance.signal,
                    )
                  : lockedWrite
                    ? withTurnLock(turnLock, (client) =>
                        personal.manage(action.slice('NOD_'.length), args, provenance, {
                          client,
                          ...(provenance.details?.currentNotificationRule === undefined
                            ? {}
                            : {
                                expectedNotificationRule: String(
                                  provenance.details.currentNotificationRule,
                                ),
                              }),
                          ...(provenance.details?.currentRules === undefined
                            ? {}
                            : { expectedRules: String(provenance.details.currentRules) }),
                        }),
                      )
                    : action.startsWith('NOD_')
                      ? personal.manage(action.slice('NOD_'.length), args, provenance)
                      : runAppAction(services, approvalTargets, action, args, provenance));
  if (action.startsWith('NOD_') && action !== 'NOD_vault_allow')
    await ledger.action(
      provenance.turnId,
      action,
      provenance.basis ?? { kind: 'approved' },
      actionTarget(action, args, provenance.details),
    );
  return result;
}

async function checkBeforeApproval(
  services: ApprovalWiringServices,
  action: string,
  args: Record<string, unknown>,
  expectedRevision?: number,
  client?: PoolClient,
) {
  const { bots, addedSkills, personal, integrations } = services;
  if (
    ['NOD_browser', 'NOD_vault_allow', 'NOD_bug_report_send', 'NOD_workspace_command'].includes(
      action,
    ) ||
    isComputerAction(action) ||
    isChromeAction(action)
  )
    return;
  if (action === 'NOD_limits_update') limitsInput.parse(args);
  else if (action === 'NOD_bot_create') botCreate.parse(args);
  else if (action === 'NOD_bot_update') await bots.get(client ?? pool, botAction.parse(args).id);
  else if (action === 'NOD_bot_delete') await bots.get(client ?? pool, botDelete.parse(args).id);
  else if (action === 'NOD_skill_add') await addedSkills.checkDraft(args, client);
  else if (action.startsWith('NOD_')) {
    if (
      ['NOD_schedule_update', 'NOD_schedule_pause', 'NOD_schedule_cancel'].includes(action) &&
      expectedRevision === undefined
    )
      throw Object.assign(new Error('This schedule needs a fresh approval.'), {
        statusCode: 409,
      });
    await personal.validateReview(action.slice('NOD_'.length), args, expectedRevision, client);
  } else await integrations.prepare(ownerId, action, args, undefined, undefined, false, client);
}

export async function createApprovalWiring(services: ApprovalWiringServices) {
  const {
    integrations,
    discovered,
    ledger,
    safeIntegrationFailure,
    communication,
    captureAnalytics,
    secrets,
    getTrust,
  } = services;
  const approvalTargets = createApprovalTargetVerifier({
    pool,
    ownerId,
    getTrust,
    integrations,
    discovered,
    ledger,
    safeIntegrationFailure,
  });
  const approvals = await createApprovals(
    (action, args, provenance) =>
      executeApproved(services, approvalTargets, action, args, provenance),
    (action, args, expectedRevision, client) =>
      checkBeforeApproval(services, action, args, expectedRevision, client),
    (reply, signal) => ledger.forOwner(() => getTrust().answer(reply, signal)),
    communication.describe,
    captureAnalytics,
    createErrorRedactor(secrets),
    (input, signal) => ledger.forOwner(() => getTrust().classifyRepeatedAction(input, signal)),
  );
  return { approvalTargets, approvals };
}
