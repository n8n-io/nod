import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  goalCheckIns,
  goalKinds,
  goalStates,
  openMilestones,
  type Goal,
  type GoalLedger,
  type GoalLogEntry,
  type GoalMilestone,
} from '../shared/goals.ts';
import { transaction } from './transaction.ts';
import { withTurnLock, type TurnRef } from './thread.ts';

const logLimit = 100;
const ledgerLimit = 12;

const title = z.string().trim().min(1).max(200);
const doneWhen = z.string().trim().min(1).max(1000);
const details = z.string().trim().max(4000);
const priority = z.number().int().min(1).max(4);
const deadline = z.iso.date().nullable();
const milestoneTitles = z.array(z.string().trim().min(1).max(300)).max(50);
const note = z.string().trim().min(1).max(1000);
const evidence = z.string().trim().min(1).max(4000);

const createFields = {
  title,
  doneWhen,
  details: details.optional(),
  kind: z.enum(goalKinds).optional(),
  priority: priority.optional(),
  deadline: deadline.optional(),
  checkIn: z.enum(goalCheckIns).optional(),
  milestones: milestoneTitles.optional(),
};

const editFields = {
  title: title.optional(),
  doneWhen: doneWhen.optional(),
  details: details.optional(),
  kind: z.enum(goalKinds).optional(),
  priority: priority.optional(),
  deadline: deadline.optional(),
  checkIn: z.enum(goalCheckIns).optional(),
  addMilestones: milestoneTitles.optional(),
  completeMilestones: z.array(z.string().min(1).max(300)).max(50).optional(),
  reopenMilestones: z.array(z.string().min(1).max(300)).max(50).optional(),
  note: note.optional(),
};

const agentInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), state: z.enum(goalStates).optional() }).strict(),
  z
    .object({ action: z.literal('create'), ...createFields, ownerAsked: z.boolean().optional() })
    .strict(),
  z
    .object({
      action: z.literal('update'),
      id: z.uuid(),
      ...editFields,
      state: z.enum(['active', 'paused', 'dropped']).optional(),
    })
    .strict(),
  z.object({ action: z.literal('check'), id: z.uuid() }).strict(),
  z.object({ action: z.literal('complete'), id: z.uuid(), evidence }).strict(),
]);

const ownerCreate = z.object(createFields).strict();
const ownerUpdate = z
  .object({ ...editFields, state: z.enum(['proposed', 'active', 'paused', 'dropped']).optional() })
  .strict();
const ownerComplete = z.object({ evidence: evidence.optional() }).strict();

type Row = {
  id: string;
  title: string;
  done_when: string;
  details: string;
  kind: Goal['kind'];
  priority: Goal['priority'];
  state: Goal['state'];
  created_by: Goal['createdBy'];
  deadline: string | null;
  check_in: Goal['checkIn'];
  milestones: GoalMilestone[];
  log: GoalLogEntry[];
  evidence: string | null;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
};

type Edit = z.infer<typeof ownerUpdate>;
type Actor = GoalLogEntry['by'];

function failure(message: string, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

const columns = `id,title,done_when,details,kind,priority,state,created_by,deadline::text AS deadline,
  check_in,milestones,log,evidence,created_at,updated_at,completed_at`;

const order = `CASE state WHEN 'active' THEN 0 WHEN 'proposed' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END,
  priority,deadline NULLS LAST,created_at`;

function goal(row: Row): Goal {
  return {
    id: row.id,
    title: row.title,
    doneWhen: row.done_when,
    details: row.details,
    kind: row.kind,
    priority: row.priority,
    state: row.state,
    createdBy: row.created_by,
    deadline: row.deadline,
    checkIn: row.check_in,
    milestones: row.milestones,
    log: row.log,
    evidence: row.evidence,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
  };
}

function entry(by: Actor, text: string): GoalLogEntry {
  return { at: new Date().toISOString(), by, text };
}

function appendLog(log: GoalLogEntry[], next: GoalLogEntry) {
  return [...log, next].slice(-logLimit);
}

function findMilestone(milestones: GoalMilestone[], key: string, id: string) {
  const match = milestones.find((milestone) => milestone.id === key || milestone.title === key);
  if (!match) throw failure(`Goal ${id} has no milestone "${key}".`);
  return match;
}

function check(current: Goal) {
  const open = openMilestones(current);
  const reasons = [
    ...(current.state === 'proposed'
      ? ['The owner has not approved this goal yet.']
      : current.state !== 'active'
        ? [`The goal is ${current.state}.`]
        : []),
    ...(open.length
      ? [`Open milestones: ${open.map((milestone) => milestone.title).join('; ')}.`]
      : []),
  ];
  return {
    id: current.id,
    title: current.title,
    doneWhen: current.doneWhen,
    complete: reasons.length === 0,
    reasons,
    next: reasons.length
      ? current.state === 'active'
        ? 'Not finished. Keep working on the open milestones, or log progress with update and continue later.'
        : 'Do not work on this goal now.'
      : 'Check the doneWhen condition against real evidence, then call complete with that evidence.',
  };
}

export function createGoals(options: { pool: Pool; ownerId: string; refresh?: () => void }) {
  const { pool, ownerId } = options;
  const refresh = options.refresh ?? (() => {});

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS goals (
        id uuid PRIMARY KEY, owner_id text NOT NULL,
        title text NOT NULL, done_when text NOT NULL, details text NOT NULL DEFAULT '',
        kind text NOT NULL DEFAULT 'one_time' CHECK (kind IN ('one_time','ongoing','routine')),
        priority smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),
        state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','active','paused','done','dropped')),
        created_by text NOT NULL CHECK (created_by IN ('owner','nod')),
        deadline date,
        check_in text NOT NULL DEFAULT 'none' CHECK (check_in IN ('none','hourly','daily','weekly')),
        milestones jsonb NOT NULL DEFAULT '[]', log jsonb NOT NULL DEFAULT '[]', evidence text,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS goals_owner ON goals(owner_id,state,priority);
    `);
  }

  async function list(client: Pick<PoolClient, 'query'> = pool, state?: Goal['state']) {
    const { rows } = await client.query<Row>(
      `SELECT ${columns} FROM goals WHERE owner_id=$1 AND ($2::text IS NULL OR state=$2) ORDER BY ${order}`,
      [ownerId, state ?? null],
    );
    return rows.map(goal);
  }

  async function locked(client: PoolClient, id: string) {
    const row = (
      await client.query<Row>(
        `SELECT ${columns} FROM goals WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
        [id, ownerId],
      )
    ).rows[0];
    if (!row) throw failure('Goal not found.', 404);
    return goal(row);
  }

  async function save(client: PoolClient, next: Goal) {
    await client.query(
      `UPDATE goals SET title=$3,done_when=$4,details=$5,kind=$6,priority=$7,state=$8,deadline=$9,
        check_in=$10,milestones=$11,log=$12,evidence=$13,completed_at=$14,updated_at=now()
       WHERE id=$1 AND owner_id=$2`,
      [
        next.id,
        ownerId,
        next.title,
        next.doneWhen,
        next.details,
        next.kind,
        next.priority,
        next.state,
        next.deadline,
        next.checkIn,
        JSON.stringify(next.milestones),
        JSON.stringify(next.log),
        next.evidence,
        next.completedAt,
      ],
    );
    return { ...next, updatedAt: new Date().toISOString() };
  }

  async function create(
    client: PoolClient,
    input: z.infer<typeof ownerCreate>,
    by: Actor,
    state: Goal['state'],
  ) {
    const kind = input.kind ?? 'one_time';
    const id = randomUUID();
    const milestones = (input.milestones ?? []).map((text) => ({
      id: randomUUID().slice(0, 8),
      title: text,
      done: false,
    }));
    const log = [
      entry(
        by,
        by === 'owner'
          ? 'Created.'
          : state === 'active'
            ? 'Created at the owner’s request.'
            : 'Proposed by Nod.',
      ),
    ];
    const { rows } = await client.query<Row>(
      `INSERT INTO goals(id,owner_id,title,done_when,details,kind,priority,state,created_by,deadline,check_in,milestones,log)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING ${columns}`,
      [
        id,
        ownerId,
        input.title,
        input.doneWhen,
        input.details ?? '',
        kind,
        input.priority ?? 2,
        state,
        by,
        input.deadline ?? null,
        input.checkIn ?? (kind === 'one_time' ? 'none' : 'daily'),
        JSON.stringify(milestones),
        JSON.stringify(log),
      ],
    );
    return goal(rows[0]!);
  }

  function edit(current: Goal, input: Edit, by: Actor) {
    const next: Goal = { ...current, milestones: current.milestones.map((m) => ({ ...m })) };
    const changes: string[] = [];
    if (input.title !== undefined) next.title = input.title;
    if (input.doneWhen !== undefined) next.doneWhen = input.doneWhen;
    if (input.details !== undefined) next.details = input.details;
    if (input.kind !== undefined) next.kind = input.kind;
    if (input.deadline !== undefined) next.deadline = input.deadline;
    if (input.checkIn !== undefined) next.checkIn = input.checkIn;
    if (input.priority !== undefined && input.priority !== current.priority) {
      next.priority = input.priority as Goal['priority'];
      changes.push(`Priority P${current.priority} → P${input.priority}.`);
    }
    if (input.state !== undefined && input.state !== current.state) {
      if (current.state === 'done')
        throw failure('Reopen a finished goal before changing it.', 409);
      next.state = input.state;
      changes.push(
        current.state === 'proposed' && input.state === 'active'
          ? 'Approved.'
          : `${current.state} → ${input.state}.`,
      );
    }
    for (const text of input.addMilestones ?? []) {
      next.milestones.push({ id: randomUUID().slice(0, 8), title: text, done: false });
      changes.push(`Milestone added: ${text}.`);
    }
    for (const key of input.completeMilestones ?? []) {
      const milestone = findMilestone(next.milestones, key, current.id);
      if (!milestone.done) changes.push(`Milestone done: ${milestone.title}.`);
      milestone.done = true;
    }
    for (const key of input.reopenMilestones ?? []) {
      const milestone = findMilestone(next.milestones, key, current.id);
      if (milestone.done) changes.push(`Milestone reopened: ${milestone.title}.`);
      milestone.done = false;
    }
    if (input.note) changes.push(input.note);
    next.log = appendLog(next.log, entry(by, changes.length ? changes.join(' ') : 'Edited.'));
    return next;
  }

  function finish(current: Goal, proof: string, by: Actor) {
    const result = check(current);
    if (!result.complete)
      throw failure(`“${current.title}” is not finished: ${result.reasons.join(' ')}`, 409);
    return {
      ...current,
      state: 'done' as const,
      evidence: proof,
      completedAt: new Date().toISOString(),
      log: appendLog(current.log, entry(by, `Completed. ${proof}`)),
    };
  }

  async function act(client: PoolClient, raw: unknown, ownerAsked: boolean) {
    const input = agentInput.parse(raw);
    if (input.action === 'list') return { goals: await list(client, input.state) };
    if (input.action === 'create') {
      const { action: _, ownerAsked: asked, ...fields } = input;
      const created = await create(
        client,
        fields,
        'nod',
        asked && ownerAsked ? 'active' : 'proposed',
      );
      return {
        goal: created,
        message:
          created.state === 'proposed'
            ? 'Saved as a proposal. The owner approves it on the Goals page before you work on it.'
            : 'Saved as an active goal.',
      };
    }
    const current = await locked(client, input.id);
    if (input.action === 'check') return check(current);
    if (input.action === 'complete')
      return { goal: await save(client, finish(current, input.evidence, 'nod')) };
    const { action: _, id: __, ...fields } = input;
    if (current.state === 'proposed' && fields.state === 'active')
      throw failure('Only the owner can approve a proposed goal, on the Goals page.', 403);
    if (current.state === 'done')
      throw failure('This goal is finished. The owner can reopen it on the Goals page.', 409);
    return { goal: await save(client, edit(current, fields, 'nod')) };
  }

  async function execute(turn: TurnRef, raw: unknown, sourceMessageId: string | null) {
    const result = await withTurnLock(turn.turnId, (client) =>
      act(client, raw, Boolean(sourceMessageId)),
    );
    refresh();
    return result;
  }

  async function ledger(): Promise<GoalLedger> {
    const { rows } = await pool.query<Row>(
      `SELECT ${columns} FROM goals WHERE owner_id=$1 AND state IN ('active','proposed') ORDER BY ${order}`,
      [ownerId],
    );
    const active = rows.filter((row) => row.state === 'active').map(goal);
    return {
      active: active.slice(0, ledgerLimit).map((item) => ({
        id: item.id,
        title: item.title,
        priority: item.priority,
        kind: item.kind,
        doneWhen: item.doneWhen,
        deadline: item.deadline,
        checkIn: item.checkIn,
        openMilestones: openMilestones(item).map((milestone) => milestone.title),
      })),
      moreActive: Math.max(active.length - ledgerLimit, 0),
      proposed: rows.length - active.length,
    };
  }

  async function ownerChange(id: string, change: (current: Goal) => Goal) {
    const result = await transaction(
      async (client) => save(client, change(await locked(client, id))),
      pool,
    );
    refresh();
    return result;
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/goals', () => list());
    app.post('/api/goals', async (request, reply) => {
      const input = ownerCreate.parse(request.body);
      const created = await transaction((client) => create(client, input, 'owner', 'active'), pool);
      refresh();
      reply.code(201);
      return created;
    });
    app.patch<{ Params: { id: string } }>('/api/goals/:id', (request) => {
      const id = z.uuid().parse(request.params.id);
      const input = ownerUpdate.parse(request.body);
      return ownerChange(id, (current) => edit(current, input, 'owner'));
    });
    app.post<{ Params: { id: string } }>('/api/goals/:id/complete', (request) => {
      const id = z.uuid().parse(request.params.id);
      const input = ownerComplete.parse(request.body ?? {});
      return ownerChange(id, (current) =>
        finish(
          current.state === 'proposed' ? { ...current, state: 'active' } : current,
          input.evidence ?? 'Marked done by the owner.',
          'owner',
        ),
      );
    });
    app.post<{ Params: { id: string } }>('/api/goals/:id/reopen', (request) => {
      const id = z.uuid().parse(request.params.id);
      return ownerChange(id, (current) => ({
        ...current,
        state: 'active',
        completedAt: null,
        log: appendLog(current.log, entry('owner', 'Reopened.')),
      }));
    });
    app.delete<{ Params: { id: string } }>('/api/goals/:id', async (request) => {
      const id = z.uuid().parse(request.params.id);
      const { rowCount } = await pool.query('DELETE FROM goals WHERE id=$1 AND owner_id=$2', [
        id,
        ownerId,
      ]);
      if (!rowCount) throw failure('Goal not found.', 404);
      refresh();
      return { ok: true };
    });
  }

  return { initialize, execute, ledger, list: () => list(), registerRoutes };
}
