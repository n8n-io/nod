import type { BotMention } from '../shared/contracts.ts';
import type { ScheduleDefaultKey } from '../shared/morning-brief.ts';
import type { PoolClient } from 'pg';
import { pool } from './db.ts';
import { transaction } from './transaction.ts';
import { withdrawnSql } from './turn-chain.ts';
import { ownerId } from './config.ts';
import { type ArtifactService } from './artifacts.ts';
import { type SpeechService } from './speech.ts';
import type { PreviewImage } from '../ports/link-preview.ts';
import type { Artifact, SpeechReplyMode } from '../shared/contracts.ts';
import type { BrowserStep, RuntimeContext, RuntimeResult } from '../ports/agent.ts';
import { defaultPreferences, isQuietTime } from './preferences.ts';
import { formattingLocale, timeZoneRegion } from '../shared/date-locale.ts';
import type { AgentReactionInput } from './agent-reactions.ts';
import type { WorkConsumers } from './work-admission.ts';
import { type CaptureAnalytics } from './analytics.ts';
import { type MailCheck } from './integration-result.ts';
import { type ModelSelection } from '../shared/models.ts';
import {
  backgroundBoundarySql,
  backgroundVisibilitySql,
  loadConversationLanguage,
} from './communication.ts';
import { httpError, lockThread, type TurnRef } from './turn-records.ts';

export type TurnSource = 'user' | 'schedule' | 'event' | 'resume' | 'task';

export interface ThreadDependencies {
  proactivity?: (turn: TurnRef, signal: AbortSignal) => Promise<RuntimeContext['proactivity']>;
  analytics?: CaptureAnalytics;
  currentModel?: () => { provider: string; name: string; configured: boolean };
  workModel?: (
    turnId: string,
  ) => Promise<{ selection: ModelSelection; provider: string; name: string } | undefined>;
  modelAlternative?: () => string | undefined;
  desktopRuntime?: boolean;
  turnInactivityMs?: number;
  turnMaxWallClockMs?: number;
  present?: (
    threadId: string,
    input:
      | { kind: 'interrupted'; work?: string; outsideAction: boolean }
      | { kind: 'failed'; error: string; next?: string; work?: string },
    signal?: AbortSignal,
    turnId?: string,
  ) => Promise<string>;
  observeTurn?: (
    turnId: string,
    operation: () => Promise<void>,
    sessionId: string,
    analyticsSession?: string,
  ) => Promise<void>;
  taskChecks?: (threadId: string) => Promise<void>;
  taskClassification?: boolean;
  activityLine?: (
    turnId: string,
    input: { text: string; question?: string },
    signal: AbortSignal,
  ) => Promise<string>;
  consumers?: WorkConsumers;
  artifacts?: ArtifactService;
  writeArtifact?: (
    threadId: string,
    path: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ) => Promise<void>;
  readArtifact?: (
    threadId: string,
    path: string,
    maxBytes: number,
    purpose?: 'attachment' | 'publication',
  ) => Promise<Uint8Array>;
  workspaceAvailable?: () => boolean;
  cardImage?: (url: string, signal: AbortSignal) => Promise<PreviewImage | null>;
  mapTile?: (
    zoom: number,
    x: number,
    y: number,
    signal: AbortSignal,
  ) => Promise<PreviewImage | null>;
  mailCheck?: MailCheck;
  executeConfirmation?: (
    turnId: string,
    signal: AbortSignal,
  ) => Promise<{ prompt: string } | undefined>;
  stoppedOutcomes?: (turnId: string) => Promise<string[]>;
  phoneOfferAnswered?: (client: PoolClient, turnId: string) => Promise<void>;
  bindVerificationQuestion?: (
    turnId: string,
    messageId: string,
    client: PoolClient,
  ) => Promise<void>;
  spendingLimit?: () => Promise<{ monthlyUsd: number } | null>;
  checkIn?: (sessionId: string, turnId: string) => Promise<RuntimeContext['checkIn']>;
  scheduleCache?: (turnId: string) => Promise<RuntimeContext['scheduleCache']>;
  scheduleDefault?: (turnId: string) => Promise<ScheduleDefaultKey | undefined>;
  skipTurn?: (sourceId: string) => Promise<boolean>;
  accountProfile?: () => Promise<RuntimeContext['account']>;
  connectedApps?: () => Promise<NonNullable<RuntimeContext['connectedApps']>>;
  localFiles?: boolean;
  computerUse?: boolean;
  chromeBrowser?: boolean;
  mcpServers?: () => Promise<NonNullable<RuntimeContext['mcpServers']>>;
  memoryContext?: () => Promise<RuntimeContext['memory']>;
  recall?: (
    text: string,
    before: Date | undefined,
    exclude: string | null,
    bot: string | null,
  ) => Promise<NonNullable<RuntimeContext['relatedConversation']>>;
  learnedSkills?: () => Promise<RuntimeContext['learnedSkills']>;
  task?: (
    turn: TurnRef,
    input: unknown,
    sourceMessageId: string | null,
    priorMessageId?: string,
    priorHandoff?: boolean,
    sourcePrompt?: string,
  ) => Promise<unknown>;
  taskContext?: (turn: TurnRef) => Promise<RuntimeContext['taskContext']>;
  settleTask?: (turn: TurnRef, result: string, finishMessageId?: string) => Promise<void>;
  taskLedger?: (threadId: string) => Promise<NonNullable<RuntimeContext['tasks']>>;
  startTurn?: (turn: TurnRef) => Promise<void>;
  endTurn?: (turnId: string) => void;
  runTurn: (context: RuntimeContext) => Promise<RuntimeResult>;
  speech: Pick<SpeechService, 'synthesize'> & Partial<Pick<SpeechService, 'configured'>>;
  audioReplies?: () => Promise<SpeechReplyMode>;
  requestCredential: (
    turn: TurnRef,
    input: Parameters<RuntimeContext['requestCredential']>[0],
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ) => ReturnType<RuntimeContext['requestCredential']>;
  requestPayment?: (
    turn: TurnRef,
    input: unknown,
    show: (image: Uint8Array) => Promise<void>,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ) => ReturnType<NonNullable<RuntimeContext['requestPayment']>>;
  integration: (
    turn: TurnRef,
    action: string,
    args: Record<string, unknown>,
    options: { signal: AbortSignal; admit?: (asks: boolean, read?: boolean) => Promise<void> },
  ) => Promise<unknown>;
  connections?: (
    action: 'list' | 'discover' | 'connect' | 'propose',
    service?: string,
    turn?: TurnRef,
    proposal?: unknown,
    newAccount?: boolean,
    query?: string,
    connectionId?: string,
  ) => Promise<unknown>;
  browserStep: (
    turn: TurnRef,
    request: BrowserStep,
    signal: AbortSignal,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ) => ReturnType<NonNullable<RuntimeContext['browserStep']>>;
  reactToMessage?: (
    input: AgentReactionInput,
  ) => ReturnType<NonNullable<RuntimeContext['reactToMessage']>>;
  manage: (
    turn: TurnRef,
    action: string,
    args: Record<string, unknown>,
    provenance: {
      sourceMessageId: string | null;
      signal: AbortSignal;
      admit?: (asks: boolean, read?: boolean) => Promise<void>;
    },
  ) => Promise<unknown>;
}

export const turnStopped = () => httpError('This turn is no longer active.');

export async function takeQueuedMessages(turnId: string, sessionId: string, channel: string) {
  return transaction(async (client) => {
    const thread = await lockThread(client);
    const { rows } = await client.query(
      `SELECT u.id,u.status,u.source,u.channel,u.message_id,u.prompt,to_jsonb(u)->>'task_id' AS task_id,(to_jsonb(u)->>'task_revision')::integer AS task_revision FROM turns u
       WHERE u.thread_id=$1 AND u.owner_id=$2 AND u.session_id=$4 AND (u.status='queued' OR u.id=$3)
       ORDER BY u.created_at,u.id FOR UPDATE OF u`,
      [thread.id, ownerId, turnId, sessionId],
    );
    if (!rows.some((row) => row.id === turnId && row.status === 'running')) throw turnStopped();
    const queued = rows.filter((row) => row.status === 'queued');
    const end = queued.findIndex(
      (row) => !['user', 'task'].includes(row.source) || row.channel !== channel || !row.message_id,
    );
    const taken = end < 0 ? queued : queued.slice(0, end);
    if (!taken.length) return [];
    const ids = taken.map((row) => row.id);
    await client.query(
      'UPDATE messages SET turn_id=$1 WHERE turn_id=ANY($2::uuid[]) AND owner_id=$3',
      [turnId, ids, ownerId],
    );
    await client.query(
      "UPDATE turns SET status='succeeded',finished_at=now(),parent_turn_id=$2 WHERE id=ANY($1::uuid[]) AND owner_id=$3",
      [ids, turnId, ownerId],
    );
    for (const row of taken) {
      if (row.task_id)
        await client.query(
          `UPDATE tasks SET applied_revision=GREATEST(applied_revision,$2),
           turn_id=CASE WHEN turn_id=ANY($4::uuid[]) THEN $5 ELSE turn_id END WHERE id=$1 AND owner_id=$3`,
          [row.task_id, row.task_revision, ownerId, ids, turnId],
        );
    }
    return taken.map((row) => ({
      id: row.message_id as string,
      text: row.prompt as string,
    }));
  }, pool);
}

export async function hasQueuedMessages(sessionId: string, channel: string) {
  const { rows } = await pool.query<{ source: string; channel: string; message_id: string | null }>(
    `SELECT u.source,u.channel,u.message_id FROM turns u
     WHERE u.owner_id=$1 AND u.session_id=$2 AND u.status='queued'
     ORDER BY u.created_at,u.id LIMIT 1`,
    [ownerId, sessionId],
  );
  const next = rows[0];
  return Boolean(
    next && ['user', 'task'].includes(next.source) && next.channel === channel && next.message_id,
  );
}

export type StoredAttachment = Partial<Pick<Artifact, 'id' | 'name' | 'mimeType' | 'source'>>;

export async function loadMessage(messageId: string | null) {
  const message = messageId
    ? (
        await pool.query(
          `SELECT s.mentions,s.attachments,s.audio_caption,r.audio_caption AS reply_audio_caption,r.id,r.role,COALESCE(s.reply_quote,r.text) AS text,r.attachments AS reply_attachments,r.presentation,r.answer_choices,
           s.role='user' AND NOT EXISTS (
             SELECT 1 FROM messages earlier WHERE earlier.owner_id=s.owner_id AND earlier.thread_id=s.thread_id
               AND earlier.role='user' AND (earlier.created_at,earlier.id)<(s.created_at,s.id)
           ) AS first_conversation_turn
           FROM messages s LEFT JOIN messages r ON r.id=s.reply_to_message_id AND r.owner_id=s.owner_id AND r.thread_id=s.thread_id AND r.hidden_at IS NULL
           WHERE s.id=$1 AND s.owner_id=$2`,
          [messageId, ownerId],
        )
      ).rows[0]
    : undefined;
  const replyTo = message?.id
    ? {
        id: message.id as string,
        role: message.role as string,
        text: message.text as string,
        ...(typeof message.reply_audio_caption === 'string'
          ? { audioCaption: message.reply_audio_caption }
          : {}),
        attachments: message.reply_attachments,
        presentation: message.presentation,
        answerChoices: message.answer_choices,
      }
    : undefined;
  return {
    mentions: (message?.mentions ?? []) as BotMention[],
    ...(typeof message?.audio_caption === 'string'
      ? { audioCaption: message.audio_caption as string }
      : {}),
    voice: ((message?.attachments ?? []) as StoredAttachment[]).some((file) =>
      file.mimeType?.startsWith('audio/'),
    ),
    firstConversationTurn: message?.first_conversation_turn === true,
    inputAttachments: (message?.attachments ?? []) as StoredAttachment[],
    uploads: [
      ...((message?.attachments ?? []) as StoredAttachment[]),
      ...((replyTo?.attachments ?? []) as StoredAttachment[]),
    ],
    replyTo,
  };
}

export async function loadTurnContext(turn: any, dependencies: ThreadDependencies) {
  const threadId = turn.thread_id as string;
  const sourceMessageId: string | null = turn.message_id ?? null;
  const [
    source,
    history,
    previous,
    preferences,
    account,
    memory,
    learnedSkills,
    connectedApps,
    mcpServers,
    confirmedActions,
    restarted,
    language,
    team,
    approvals,
  ] = await Promise.all([
    loadMessage(sourceMessageId),
    pool.query(
      `WITH seen AS (SELECT max(started_at) AS at FROM turns
         WHERE owner_id=$1 AND thread_id=$2 AND session_id=$6 AND id<>$4),
       ${backgroundBoundarySql('$1', '$2', '$4')}
       SELECT id,role,text,audio_caption AS "audioCaption",created_at AS "createdAt",reaction,attachments,presentation,answer_choices AS "answerChoices",unseen,turn_id AS "turnId" FROM (
       SELECT m.role,m.text,m.audio_caption,m.created_at,m.id,m.reaction,m.attachments,m.presentation,m.answer_choices,m.turn_id,
       COALESCE(u.background AND m.created_at > COALESCE(seen.at,'-infinity'),false) AS unseen
       FROM messages m JOIN threads th ON th.id=m.thread_id CROSS JOIN seen CROSS JOIN boundary
       LEFT JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
       WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.hidden_at IS NULL AND m.id IS DISTINCT FROM $3::uuid
       AND m.approval_answer IS NULL AND NOT (m.role='user' AND ${withdrawnSql('m')})
       AND NOT (m.role='user' AND u.status='queued')
       AND ($6::uuid<>$2::uuid OR m.created_at>COALESCE(th.chat_restarted_at,'-infinity'))
       AND (NOT $5::boolean OR ${backgroundVisibilitySql('$6')})
       AND m.bot_id IS NOT DISTINCT FROM (SELECT cur.bot_id FROM turns cur WHERE cur.id=$4 AND cur.owner_id=$1)
       ORDER BY m.created_at DESC,m.id DESC LIMIT 30) m ORDER BY created_at,id`,
      [ownerId, threadId, sourceMessageId, turn.id, Boolean(turn.background), turn.session_id],
    ),
    pool.query<{ status: string; error: string | null; withdrawn: boolean }>(
      `SELECT status,error,withdrawn FROM turns WHERE owner_id=$1 AND session_id=$2 AND id<>$3 AND started_at IS NOT NULL
         AND (created_at,id)<(SELECT created_at,id FROM turns WHERE id=$3)
         ORDER BY created_at DESC,id DESC LIMIT 1`,
      [ownerId, turn.session_id, turn.id],
    ),
    pool.query(
      'SELECT time_zone,locale,hour_cycle,notification_rule,rules,quiet_hours_enabled,quiet_start,quiet_end,computer_use,chrome_browser FROM preferences WHERE owner_id=$1',
      [ownerId],
    ),
    dependencies.accountProfile?.().catch(() => undefined),
    dependencies.memoryContext?.().catch(() => ''),
    dependencies.learnedSkills?.().catch(() => undefined),
    turn.background
      ? dependencies.connectedApps?.()
      : dependencies.connectedApps?.().catch(() => undefined),
    dependencies.mcpServers?.().catch(() => undefined),
    dependencies.stoppedOutcomes?.(turn.id),
    turn.session_id === threadId
      ? pool.query<{ at: Date | null }>(
          'SELECT chat_restarted_at AS at FROM threads WHERE id=$1 AND owner_id=$2',
          [threadId, ownerId],
        )
      : turn.bot_id && turn.session_id === turn.bot_id
        ? pool.query<{ at: Date | null }>(
            `SELECT th.created_at AS at FROM threads th JOIN bots b ON b.owner_id=th.owner_id AND b.id=$3
             WHERE th.id=$1 AND th.owner_id=$2 AND th.created_at>b.created_at`,
            [threadId, ownerId, turn.bot_id],
          )
        : undefined,
    loadConversationLanguage(
      pool,
      ownerId,
      threadId,
      undefined,
      turn.background ? { turnId: turn.id, sessionId: turn.session_id } : undefined,
      turn.bot_id ?? null,
    ),
    pool.query<{ id: string; uid: number; name: string; job: string; instructions: string }>(
      'SELECT id,uid,name,job,instructions FROM bots WHERE owner_id=$1 AND archived_at IS NULL ORDER BY created_at,id',
      [ownerId],
    ),
    pool.query<{ title: string; status: string; createdAt: Date }>(
      `SELECT COALESCE(a.title,a.action) AS title,a.status,a.created_at AS "createdAt" FROM approvals a
         LEFT JOIN turns t ON t.id=a.turn_id AND t.owner_id=a.owner_id
         WHERE a.owner_id=$1 AND a.thread_id=$2 AND a.created_at>now()-interval '24 hours'
           AND t.bot_id IS NOT DISTINCT FROM $3::uuid
         ORDER BY a.created_at DESC,a.id DESC LIMIT 10`,
      [ownerId, threadId, turn.bot_id ?? null],
    ),
  ]);
  const preference = preferences.rows[0];
  const bot = team.rows.find((row) => row.id === turn.bot_id);
  if (turn.bot_id && !bot) throw turnStopped();
  const related =
    !turn.background && sourceMessageId && dependencies.recall
      ? await dependencies
          .recall(
            String(turn.prompt ?? ''),
            history.rows[0]?.createdAt,
            sourceMessageId,
            turn.bot_id ?? null,
          )
          .catch(() => [])
      : [];
  const timeZone: string | undefined = preference?.time_zone || undefined;
  return {
    sourceMessageId,
    ...source,
    history: history.rows,
    context: {
      ...(restarted?.rows[0]?.at ? { contextRestart: restarted.rows[0].at.toISOString() } : {}),
      firstConversationTurn: source.firstConversationTurn,
      timeZone,
      locale: preference?.locale || formattingLocale(timeZone ? timeZoneRegion(timeZone) : null),
      hourCycle: preference?.hour_cycle || defaultPreferences.hourCycle,
      notificationRule: preference?.notification_rule ?? defaultPreferences.notificationRule,
      rules: preference?.rules ?? defaultPreferences.rules,
      quietHours: isQuietTime({
        ...defaultPreferences,
        timeZone: timeZone ?? null,
        quietHoursEnabled: preference?.quiet_hours_enabled ?? defaultPreferences.quietHoursEnabled,
        quietStart: preference?.quiet_start ?? defaultPreferences.quietStart,
        quietEnd: preference?.quiet_end ?? defaultPreferences.quietEnd,
      }),
      ...(account ? { account } : {}),
      memory: memory ?? '',
      ...(previous.rows[0]?.status === 'failed' && previous.rows[0].error
        ? { previousFailure: previous.rows[0].error }
        : {}),
      ...(previous.rows[0]?.withdrawn
        ? {
            withdrawnRequest:
              previous.rows[0].status === 'failed' ? ('failed' as const) : ('stopped' as const),
          }
        : {}),
      ...(confirmedActions?.length ? { confirmedActions } : {}),
      ...(approvals.rows.length
        ? {
            approvals: approvals.rows.map(({ title, status, createdAt }) => ({
              title,
              status,
              createdAt: createdAt.toISOString(),
            })),
          }
        : {}),
      ...(related.length ? { relatedConversation: related } : {}),
      conversationLanguage: language,
      ...(learnedSkills?.length ? { learnedSkills } : {}),
      ...(connectedApps ? { connectedApps } : {}),
      ...(dependencies.localFiles ? { localFiles: true } : {}),
      ...(dependencies.computerUse
        ? preference?.computer_use
          ? { computerUse: true }
          : { computerUseOff: true }
        : {}),
      ...(dependencies.chromeBrowser
        ? preference?.chrome_browser
          ? { chromeBrowser: true }
          : { chromeBrowserOff: true }
        : {}),
      ...(mcpServers?.length ? { mcpServers } : {}),
      ...(bot ? { bot } : {}),
      mentions: source.mentions.flatMap((pin) =>
        team.rows
          .filter((b) => b.id === pin.botId)
          .map(({ id, name, job }) => ({ id, name, job, label: pin.name })),
      ),
      bots: team.rows.map(({ id, name, job }) => ({ id, name, job })),
    },
  };
}

export async function analyticsWork(turn: any) {
  const chain = await pool.query<{
    source: TurnSource;
    background: boolean;
    session_id: string;
    depth: number;
    owner_requested: boolean;
  }>(
    `WITH RECURSIVE chain AS (
      SELECT u.id,u.parent_turn_id,u.source,u.background,u.session_id,u.message_id,0 AS depth,ARRAY[u.id] AS path
      FROM turns u WHERE u.id=$1 AND u.owner_id=$2 AND u.thread_id=$3
      UNION ALL
      SELECT u.id,u.parent_turn_id,u.source,u.background,u.session_id,u.message_id,c.depth+1,c.path||u.id
      FROM chain c JOIN turns u ON u.id=c.parent_turn_id AND u.owner_id=$2 AND u.thread_id=$3
      WHERE NOT u.id=ANY(c.path)
    ) SELECT source,background,session_id,depth,
      source='user' OR (source IN ('task','resume') AND EXISTS (
        SELECT 1 FROM messages m WHERE m.id=chain.message_id AND m.owner_id=$2 AND m.thread_id=$3 AND m.role='user'
      )) AS owner_requested
      FROM chain WHERE session_id=$4 ORDER BY depth`,
    [turn.id, ownerId, turn.thread_id, turn.session_id],
  );
  const root = chain.rows.at(-1) ?? turn;
  const request = chain.rows.find((row) => row.source !== 'resume' || row.owner_requested);
  return {
    work_type: (root.source === 'schedule'
      ? 'scheduled'
      : root.background || root.source === 'event' || root.source === 'task'
        ? 'background'
        : 'immediate') as 'immediate' | 'scheduled' | 'background',
    owner_requested: request?.owner_requested ?? turn.source === 'user',
  };
}
