import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  calendarEventTarget,
  gmailDraftTarget,
  gmailLabelChange,
  gmailLabelTarget,
  gmailMessageArgs,
  gmailTrashTarget,
  gmailMessageTarget,
  isCalendarEventChange,
  objectIds,
  recordedTitle,
} from './action-presentation.ts';
import { turnOrigin, type ApprovalExecutionContext } from './approvals.ts';
import {
  cedarCalendarCreateAction,
  cedarCalendarCreateProposal,
  cedarCalendarCurrentDetail,
  cedarCalendarDetailField,
  cedarCalendarSavedDetail,
  cedarGmailLabelAction,
  cedarGmailRestoreAction,
  isCedarEmailAction,
  isCedarGmailTrashAction,
} from './cedar-approvals.ts';
import type { createDiscoveredConnections } from './discovered-connections.ts';
import type { createIntegrations } from './integrations.ts';
import type { createLedger } from './ledger.ts';
import {
  validateInstructionRevision,
  validateScheduledInstructions,
  type InstructionRevision,
} from './owner-instructions.ts';
import { lockThread, withTurnLock, type TurnRef } from './thread.ts';
import { transaction } from './transaction.ts';
import type { createTrust } from './trust.ts';

type TrustService = ReturnType<typeof createTrust>;
type IntegrationsService = Awaited<ReturnType<typeof createIntegrations>>;
type LedgerService = ReturnType<typeof createLedger>;
type DiscoveredService = Awaited<ReturnType<typeof createDiscoveredConnections>>;

const verifiedInstructionSchema = z
  .object({
    rules: z.string(),
    standingInstruction: z.string().optional(),
    chat: z
      .object({ threadId: z.uuid(), id: z.uuid(), sessionId: z.uuid().optional() })
      .strict()
      .optional(),
    task: z.object({ id: z.uuid(), revision: z.number().int().nonnegative() }).strict().optional(),
  })
  .strict();

export function createApprovalTargetVerifier(options: {
  pool: Pool;
  ownerId: string;
  getTrust(): TrustService;
  integrations: IntegrationsService;
  discovered: DiscoveredService;
  ledger: LedgerService;
  safeIntegrationFailure(error: unknown): string;
}) {
  const { pool, ownerId, getTrust, integrations, discovered, ledger, safeIntegrationFailure } =
    options;

  async function readGmailMessageMetadata(
    turn: TurnRef,
    args: ReturnType<typeof gmailMessageArgs.parse>,
    binding: string,
    signal: AbortSignal | undefined,
    work: 'read' | 'background',
  ) {
    const action = 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID';
    const { connectionId, message_id, user_id } = args;
    const readArgs = {
      connectionId,
      message_id,
      ...(user_id ? { user_id } : {}),
      format: 'metadata',
    };
    const verdict = await getTrust().check(turn, action, readArgs, signal);
    if (verdict.confirm) return;
    let observed: unknown;
    try {
      observed = await integrations.execute(ownerId, action, readArgs, turn, signal, binding, work);
    } catch (error) {
      signal?.throwIfAborted();
      throw new Error(`Nod could not verify the Gmail message: ${safeIntegrationFailure(error)}`, {
        cause: error,
      });
    }
    await ledger.action(turn.turnId, action, verdict.basis);
    signal?.throwIfAborted();
    return observed;
  }

  function gmailLabelFailure(stage: 'recheck' | 'write', error: unknown) {
    const source = stage === 'recheck' && error instanceof Error ? (error.cause ?? error) : error;
    const httpStatus = z.number().int().min(400).max(599).optional().catch(undefined);
    const response = z
      .object({
        upstreamStatus: httpStatus,
        statusCode: httpStatus,
        status: httpStatus,
      })
      .safeParse(source);
    const code =
      response.data?.upstreamStatus ?? response.data?.statusCode ?? response.data?.status;
    const status = code === undefined ? '' : ` (HTTP ${code})`;
    const operation = stage === 'recheck' ? 'recheck the message' : 'confirm the label change';
    const failure = new Error(`Gmail could not ${operation}${status}.`);
    const didNotRun =
      stage === 'recheck' || (error instanceof Error && 'notRun' in error && error.notRun === true);
    return didNotRun ? Object.assign(failure, { notRun: true }) : failure;
  }

  async function readCalendarTarget(
    turn: TurnRef,
    args: Record<string, unknown>,
    binding: string,
    signal: AbortSignal | undefined,
    work: 'read' | 'background',
    detailField?: ReturnType<typeof cedarCalendarDetailField>,
  ) {
    const eventId = args.event_id;
    const calendarId = args.calendar_id ?? 'primary';
    if (
      typeof eventId !== 'string' ||
      !eventId.trim() ||
      typeof calendarId !== 'string' ||
      !calendarId.trim()
    )
      throw new Error('Nod cannot identify the Calendar event proposed for change.');
    const readAction = 'GOOGLECALENDAR_EVENTS_GET';
    const readArgs = {
      connectionId: args.connectionId,
      calendar_id: calendarId,
      event_id: eventId,
      max_attendees: 1,
    };
    await integrations.assertOffered(ownerId, readAction, signal);
    const verdict = await getTrust().check(turn, readAction, readArgs, signal);
    if (verdict.confirm)
      throw new Error(
        verdict.reason === 'rule'
          ? 'Your rules require confirmation before reading this Calendar event, so Nod did not identify it or propose a change.'
          : 'Nod could not authorize the Calendar read needed to identify this event, so it did not propose a change.',
      );
    let observed: unknown;
    try {
      observed = await integrations.execute(
        ownerId,
        readAction,
        readArgs,
        turn,
        signal,
        binding,
        work,
      );
    } catch (error) {
      signal?.throwIfAborted();
      throw new Error(
        `The Calendar event read failed: ${safeIntegrationFailure(error)} Nod did not change the event.`,
      );
    }
    if ((await integrations.binding(String(args.connectionId ?? ''))) !== binding)
      throw new Error('The selected Calendar account changed while Nod read the event.');
    const target = calendarEventTarget(observed, eventId);
    if (!target)
      throw new Error(
        'Nod cannot verify the Calendar event, its dates and its version, so it did not propose or make a change.',
      );
    await ledger.action(turn.turnId, readAction, verdict.basis);
    signal?.throwIfAborted();
    return {
      ...target,
      detail:
        detailField && target.target.scope !== 'series'
          ? cedarCalendarCurrentDetail(observed, detailField)
          : undefined,
    };
  }
  async function verifyConfirmedTarget(
    action: string,
    args: Record<string, unknown>,
    provenance: ApprovalExecutionContext,
  ): Promise<{
    verifiedBinding?: string;
    validateCalendar?: () => Promise<void>;
    verifiedGmailLabel: boolean;
  }> {
    const turnLock = provenance.signal
      ? { turnId: provenance.turnId, signal: provenance.signal }
      : provenance.turnId;
    const savedBinding = provenance.details?.verifiedBinding;
    const verifiedBinding = typeof savedBinding === 'string' ? savedBinding : undefined;
    if ((action === 'CONNECTED_HTTP' || action === 'CONNECTED_MCP_CALL') && !verifiedBinding)
      throw Object.assign(
        new Error(
          'The connected app confirmation has no saved account binding. Ask for this action again.',
        ),
        { notRun: true },
      );
    if (action === 'GMAIL_DELETE_MESSAGE' || action === 'GMAIL_DELETE_DRAFT') {
      const currentBinding = await integrations
        .binding(String(args.connectionId ?? ''))
        .catch((error: unknown) => {
          throw Object.assign(
            new Error(
              `Nod could not check the selected Gmail account for deletion: ${safeIntegrationFailure(error)}`,
            ),
            { notRun: true },
          );
        });
      if (!verifiedBinding || currentBinding !== verifiedBinding)
        throw Object.assign(new Error('The selected Gmail account changed after confirmation.'), {
          notRun: true,
        });
      if (action === 'GMAIL_DELETE_DRAFT') {
        const draftId = args.draft_id;
        const savedMessageId = provenance.details?.verifiedDraftMessageId;
        if (
          typeof draftId !== 'string' ||
          !draftId.trim() ||
          typeof savedMessageId !== 'string' ||
          !savedMessageId.trim()
        )
          throw Object.assign(
            new Error('The Gmail draft confirmation is missing its verified target.'),
            { notRun: true },
          );
        const readArgs = {
          connectionId: args.connectionId,
          draft_id: draftId,
          format: 'metadata',
          ...(typeof args.user_id === 'string' ? { user_id: args.user_id } : {}),
        };
        const readVerdict = await getTrust()
          .check(
            { threadId: provenance.threadId, turnId: provenance.turnId },
            'GMAIL_GET_DRAFT',
            readArgs,
            provenance.signal,
          )
          .catch((error: unknown) => {
            throw Object.assign(
              new Error(
                `Nod could not recheck permission to read the Gmail draft before deletion: ${safeIntegrationFailure(error)}`,
              ),
              { notRun: true },
            );
          });
        if (readVerdict.confirm)
          throw Object.assign(
            new Error('Nod could not authorize a fresh Gmail draft read before deletion.'),
            { notRun: true },
          );
        const current = await integrations
          .execute(
            ownerId,
            'GMAIL_GET_DRAFT',
            readArgs,
            { threadId: provenance.threadId, turnId: provenance.turnId },
            provenance.signal,
            verifiedBinding,
            'read',
          )
          .catch((error: unknown) => {
            throw Object.assign(
              new Error(
                `Nod could not recheck the Gmail draft before deletion: ${safeIntegrationFailure(error)}`,
              ),
              { notRun: true },
            );
          });
        await ledger
          .action(provenance.turnId, 'GMAIL_GET_DRAFT', readVerdict.basis)
          .catch((error: unknown) => {
            throw Object.assign(
              new Error(
                `Nod could not record the Gmail draft read before deletion: ${safeIntegrationFailure(error)}`,
              ),
              { notRun: true },
            );
          });
        const currentTarget = gmailDraftTarget(current, draftId);
        if (!currentTarget)
          throw Object.assign(
            new Error(
              'Nod could not verify the Gmail draft before deletion. Ask again before deleting it.',
            ),
            { notRun: true },
          );
        if (currentTarget.messageId !== savedMessageId)
          throw Object.assign(
            new Error('The Gmail draft changed after confirmation. Ask again before deleting it.'),
            { notRun: true },
          );
      }
    }
    const turn = { threadId: provenance.threadId, turnId: provenance.turnId };
    if (isCedarGmailTrashAction(action) && provenance.details?.verifiedGmailTrash === true) {
      try {
        const parsed = gmailMessageArgs.safeParse(args);
        if (!parsed.success || !verifiedBinding)
          throw new Error('This Gmail confirmation has no verified message.');
        const observed = await readGmailMessageMetadata(
          turn,
          parsed.data,
          verifiedBinding,
          provenance.signal,
          'read',
        );
        const current = gmailTrashTarget(observed, parsed.data.message_id);
        if (
          !current ||
          current.inTrash !== (action === cedarGmailRestoreAction) ||
          !isDeepStrictEqual(current, provenance.details.target)
        )
          throw new Error(
            'The Gmail message or its Trash status changed after confirmation. Ask again before changing it.',
          );
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
          notRun: true,
        });
      }
    }
    const verifiedGmailLabel =
      action === cedarGmailLabelAction && provenance.details?.verifiedGmailLabel === true;
    if (verifiedGmailLabel) {
      try {
        const change = gmailLabelChange(args);
        if (!change || !verifiedBinding)
          throw new Error('This Gmail confirmation has no verified label change.');
        const { input, label, hadLabel } = change;
        const observed = await readGmailMessageMetadata(
          turn,
          input,
          verifiedBinding,
          provenance.signal,
          'read',
        ).catch((error: unknown) => {
          throw gmailLabelFailure('recheck', error);
        });
        const current = gmailLabelTarget(observed, input.message_id, label);
        if (
          !current ||
          current.hadLabel !== hadLabel ||
          !isDeepStrictEqual(current, provenance.details?.target)
        )
          throw new Error(
            'The Gmail message or its label status changed after confirmation. Ask again before changing it.',
          );
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
          notRun: true,
        });
      }
    }
    let validateCalendar: (() => Promise<void>) | undefined;
    const calendarCreation =
      action === cedarCalendarCreateAction && provenance.details?.verifiedCalendarCreation === true;
    if (isCalendarEventChange(action) || calendarCreation) {
      const origin = await turnOrigin(provenance.turnId);
      const saved = provenance.details?.target;
      const revision = provenance.details?.verifiedCalendarRevision;
      const offeredDetail = provenance.details?.verifiedCalendarDetail;
      const savedDetail =
        offeredDetail === undefined
          ? undefined
          : cedarCalendarSavedDetail(action, args, offeredDetail);
      const instruction = verifiedInstructionSchema.safeParse(
        provenance.details?.verifiedInstructionRevision,
      );
      if (
        !origin ||
        !verifiedBinding ||
        !instruction.success ||
        (offeredDetail !== undefined && !savedDetail) ||
        (origin.source === 'event' && instruction.data.standingInstruction === undefined) ||
        (origin.source === 'schedule' && !origin.scheduleInstruction) ||
        (calendarCreation
          ? !isDeepStrictEqual(cedarCalendarCreateProposal(args)?.input, args)
          : typeof revision !== 'string' ||
            !/^[a-f0-9]{64}$/.test(revision) ||
            !saved ||
            typeof saved !== 'object' ||
            Array.isArray(saved) ||
            (saved as Record<string, unknown>).eventId !== args.event_id)
      )
        throw Object.assign(
          new Error(
            calendarCreation
              ? 'This Calendar confirmation has no verified event details. Ask again before creating it.'
              : 'This Calendar confirmation has no verified event. Ask again before changing it.',
          ),
          { notRun: true },
        );
      try {
        validateCalendar = () =>
          transaction(
            async (client) => {
              if ((await lockThread(client)).id !== provenance.threadId)
                throw Object.assign(new Error('This Calendar conversation is no longer active.'), {
                  notRun: true,
                });
              await withTurnLock(
                turnLock,
                async () => {
                  if (origin.source === 'schedule')
                    validateScheduledInstructions(origin.scheduleInstruction);
                  await validateInstructionRevision(client, ownerId, instruction.data);
                  if (
                    (await integrations.binding(String(args.connectionId), client)) !==
                    verifiedBinding
                  )
                    throw Object.assign(
                      new Error('The selected Calendar account changed after confirmation.'),
                      { notRun: true },
                    );
                },
                client,
              );
            },
            pool,
            provenance.signal,
          );
        await validateCalendar();
        if (!calendarCreation) {
          const current = await readCalendarTarget(
            turn,
            args,
            verifiedBinding,
            provenance.signal,
            origin.source === 'user' ? 'read' : 'background',
            savedDetail?.field,
          );
          if (
            current.revision !== revision ||
            !isDeepStrictEqual(current.target, saved) ||
            !isDeepStrictEqual(current.detail, savedDetail)
          )
            throw new Error(
              'The Calendar event changed after confirmation. Ask again before changing it.',
            );
          await validateCalendar();
        }
      } catch (error) {
        const failed = provenance.signal?.aborted ? provenance.signal.reason : error;
        throw Object.assign(failed instanceof Error ? failed : new Error(String(failed)), {
          notRun: true,
        });
      }
    }
    return {
      verifiedBinding:
        action === 'GMAIL_DELETE_MESSAGE' ||
        action === 'GMAIL_DELETE_DRAFT' ||
        action === 'CONNECTED_MCP_CALL' ||
        action === 'CONNECTED_HTTP' ||
        isCedarEmailAction(action) ||
        isCedarGmailTrashAction(action) ||
        verifiedGmailLabel ||
        calendarCreation ||
        isCalendarEventChange(action)
          ? verifiedBinding
          : undefined,
      validateCalendar,
      verifiedGmailLabel,
    };
  }

  function createConfirmationSession(params: {
    turn: TurnRef;
    action: string;
    prepared: Record<string, unknown>;
    verdict: Awaited<ReturnType<TrustService['check']>>;
    readWork: 'read' | 'background';
    signal?: AbortSignal;
    cedarOrigin: boolean;
    directCedarOrigin: boolean;
    calendarProposal: ReturnType<typeof cedarCalendarCreateProposal>;
    httpDetails?: Awaited<ReturnType<DiscoveredService['approvalDetails']>>;
  }) {
    let connected = params.httpDetails;
    let targetBinding: string | undefined;
    let verifiedCalendarRevision: string | undefined;
    let verifiedInstructionRevision: InstructionRevision | undefined;

    const prepareConfirmation = async () => {
      const { turn, action, prepared, verdict, readWork, signal, cedarOrigin, calendarProposal } =
        params;
      connected ??=
        action === 'CONNECTED_MCP_CALL'
          ? await discovered.approvalDetails(action, prepared, signal)
          : undefined;
      const account =
        !connected && typeof prepared.connectionId === 'string'
          ? (await integrations.list(ownerId, { refresh: false })).find(
              (item) => item.connectionId === prepared.connectionId,
            )
          : undefined;
      const path = account?.accessPaths?.find((item) => item.id === prepared.pathId);
      let target:
        | ReturnType<typeof gmailMessageTarget>
        | ReturnType<typeof gmailTrashTarget>
        | ReturnType<typeof gmailLabelTarget>
        | NonNullable<ReturnType<typeof calendarEventTarget>>['target']
        | {
            draftId: string;
            subject?: string;
            from?: string;
            to?: string;
            cc?: string;
            bcc?: string;
          };
      let verifiedDraftMessageId: string | undefined;
      let verifiedGmailTrash = false;
      let verifiedGmailLabel = false;
      let verifiedCalendarCreation = false;
      let verifiedCalendarDetail: ReturnType<typeof cedarCalendarCurrentDetail>;
      const deletingDraft = action === 'GMAIL_DELETE_DRAFT';
      if (action === 'GMAIL_DELETE_MESSAGE' || deletingDraft) {
        const itemId = deletingDraft ? prepared.draft_id : prepared.message_id;
        const item = deletingDraft ? 'draft' : 'message';
        const connectionId = prepared.connectionId;
        if (typeof itemId !== 'string' || !itemId.trim() || typeof connectionId !== 'string')
          throw new Error(`Nod cannot identify the Gmail ${item} proposed for deletion.`);
        targetBinding = await integrations.binding(connectionId);
        if (!targetBinding)
          throw new Error('The selected Gmail account is no longer available for deletion.');
        let boundAccountId: unknown;
        try {
          boundAccountId = JSON.parse(targetBinding)[0];
        } catch {}
        if (!account?.accountId || account.accountId !== boundAccountId)
          throw new Error('The selected Gmail account changed before deletion was proposed.');
        const readAction = deletingDraft ? 'GMAIL_GET_DRAFT' : 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID';
        const metadataArgs = {
          connectionId,
          format: 'metadata',
          ...(deletingDraft ? { draft_id: itemId } : { message_id: itemId }),
          ...(typeof prepared.user_id === 'string' ? { user_id: prepared.user_id } : {}),
        };
        const readVerdict = await getTrust().check(turn, readAction, metadataArgs, signal);
        if (readVerdict.confirm)
          throw new Error(
            readVerdict.reason === 'rule'
              ? `Your rules require confirmation before reading this Gmail ${item}, so Nod did not identify it or propose deletion. Allow this read in your rules before asking to delete it.`
              : deletingDraft
                ? 'Nod could not authorize the Gmail draft read needed to identify this draft, so it did not propose deletion.'
                : 'Nod could not authorize the Gmail metadata read needed to identify this message, so it did not propose deletion.',
          );
        let observed: unknown;
        try {
          observed = await integrations.execute(
            ownerId,
            readAction,
            metadataArgs,
            turn,
            signal,
            targetBinding,
            readWork,
          );
        } catch (error) {
          signal?.throwIfAborted();
          throw new Error(
            `The Gmail ${deletingDraft ? 'draft' : 'metadata'} read failed: ${safeIntegrationFailure(error)} Nod did not ask for approval or delete the ${item}.`,
          );
        }
        await ledger.action(turn.turnId, readAction, readVerdict.basis);
        if (deletingDraft) {
          const draft = gmailDraftTarget(observed, itemId);
          if (draft) {
            const { messageId, ...visible } = draft;
            verifiedDraftMessageId = messageId;
            target = visible;
          }
        } else target = gmailMessageTarget(observed, itemId);
        if (!target)
          throw new Error(
            `Nod cannot verify which Gmail ${item} this would delete, so it did not ask for approval or delete it.`,
          );
      }
      if (
        isCedarEmailAction(action) &&
        params.directCedarOrigin &&
        typeof prepared.connectionId === 'string' &&
        account?.accountEmail &&
        account.accountId
      ) {
        const binding = await integrations.binding(prepared.connectionId);
        if (binding && JSON.parse(binding)[0] === account.accountId) targetBinding = binding;
      }
      if (
        isCedarGmailTrashAction(action) &&
        params.directCedarOrigin &&
        account?.accountEmail &&
        account.accountId
      ) {
        const parsed = gmailMessageArgs.safeParse(prepared);
        if (parsed.success) {
          const binding = await integrations.binding(parsed.data.connectionId);
          if (binding && JSON.parse(binding)[0] === account.accountId) {
            const observed = await readGmailMessageMetadata(
              turn,
              parsed.data,
              binding,
              signal,
              readWork,
            );
            const current = gmailTrashTarget(observed, parsed.data.message_id);
            if (current && current.inTrash === (action === cedarGmailRestoreAction)) {
              target = current;
              targetBinding = binding;
              verifiedGmailTrash = true;
            }
          }
        }
      }
      if (
        action === cedarGmailLabelAction &&
        params.directCedarOrigin &&
        account?.accountEmail &&
        account.accountId
      ) {
        const change = gmailLabelChange(prepared);
        if (change) {
          const { input, label, hadLabel } = change;
          const binding = await integrations.binding(input.connectionId);
          if (binding && JSON.parse(binding)[0] === account.accountId) {
            const observed = await readGmailMessageMetadata(
              turn,
              input,
              binding,
              signal,
              readWork,
            ).catch(() => {
              signal?.throwIfAborted();
              return undefined;
            });
            const current = gmailLabelTarget(observed, input.message_id, label);
            if (current?.hadLabel === hadLabel) {
              target = current;
              targetBinding = binding;
              verifiedGmailLabel = true;
            }
          }
        }
      }
      if (isCalendarEventChange(action)) {
        const connectionId = prepared.connectionId;
        if (typeof connectionId !== 'string')
          throw new Error('Nod cannot identify the Calendar account proposed for change.');
        targetBinding = await integrations.binding(connectionId);
        let boundAccountId: unknown;
        try {
          boundAccountId = targetBinding && JSON.parse(targetBinding)[0];
        } catch {}
        if (!targetBinding || !account?.accountId || account.accountId !== boundAccountId)
          throw new Error('The selected Calendar account changed before the change was proposed.');
        const current = await readCalendarTarget(
          turn,
          prepared,
          targetBinding,
          signal,
          readWork,
          cedarOrigin ? cedarCalendarDetailField(action, prepared) : undefined,
        );
        target = current.target;
        verifiedCalendarRevision = current.revision;
        verifiedInstructionRevision = verdict.instructionRevision;
        if (current.detail && prepared[current.detail.field] !== current.detail.current)
          verifiedCalendarDetail = current.detail;
      }
      if (calendarProposal && account?.accountEmail && account.accountId) {
        const binding = await integrations.binding(calendarProposal.input.connectionId);
        if (binding && JSON.parse(binding)[0] === account.accountId) {
          targetBinding = binding;
          verifiedInstructionRevision = verdict.instructionRevision;
          verifiedCalendarCreation = true;
        }
      }
      const earlierActions = await ledger.earlierActions(turn.threadId, objectIds(prepared, ''));
      return {
        ...(earlierActions.length
          ? {
              earlierActions: earlierActions.map((earlier) => ({
                action: recordedTitle(earlier.action),
                target: earlier.target,
              })),
            }
          : {}),
        ...(verdict.confirm ? { reason: verdict.reason } : {}),
        ...(account
          ? {
              account: {
                name: account.name,
                identity: account.accountEmail ?? account.accountName,
                ...(path ? { method: path.kind, endpoint: path.endpoint } : {}),
              },
            }
          : {}),
        ...(connected ?? {}),
        ...(target ? { target } : {}),
        ...(targetBinding ? { verifiedBinding: targetBinding } : {}),
        ...(verifiedCalendarRevision ? { verifiedCalendarRevision } : {}),
        ...(verifiedCalendarDetail ? { verifiedCalendarDetail } : {}),
        ...(verifiedCalendarCreation ? { verifiedCalendarCreation } : {}),
        ...(verifiedInstructionRevision ? { verifiedInstructionRevision } : {}),
        ...(verifiedDraftMessageId ? { verifiedDraftMessageId } : {}),
        ...(verifiedGmailTrash ? { verifiedGmailTrash } : {}),
        ...(verifiedGmailLabel ? { verifiedGmailLabel } : {}),
      };
    };
    return {
      prepareConfirmation,
      get executionBinding() {
        return connected?.verifiedBinding ?? targetBinding;
      },
      get verifiedInstructionRevision() {
        return verifiedInstructionRevision;
      },
      get connected() {
        return connected;
      },
    };
  }

  return {
    gmailLabelFailure,
    verifyConfirmedTarget,
    createConfirmationSession,
  };
}
