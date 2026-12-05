import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Fastify from 'fastify';
import pg from 'pg';
import type { Goal } from '../src/shared/goals.ts';

test(
  'goals stay owner-scoped, agent goals need owner approval, completion is checked and writes need a live turn',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async (t) => {
    const schema = `test_goals_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    const db = await import('../src/server/db.ts');
    const { createGoals } = await import('../src/server/goals.ts');
    const ownerId = 'local-development';
    t.after(async () => {
      await db.pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    await db.initializeDatabase();
    const goals = createGoals({ pool: db.pool, ownerId });
    const other = createGoals({ pool: db.pool, ownerId: 'someone-else' });
    await goals.initialize();
    const app = Fastify();
    goals.registerRoutes(app);
    const otherApp = Fastify();
    other.registerRoutes(otherApp);

    const threadId = randomUUID();
    await db.pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
    const turn = async (status: string) => {
      const id = randomUUID();
      await db.pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status) VALUES($1,$2,$3,$3,'user','x',$4)`,
        [id, ownerId, threadId, status],
      );
      return { threadId, turnId: id };
    };
    const running = await turn('running');
    const agent = (input: Record<string, unknown>, owner: string | null = randomUUID()) =>
      goals.execute(running, input, owner) as Promise<Record<string, any>>;

    const created = await app.inject({
      method: 'POST',
      url: '/api/goals',
      payload: {
        title: 'Read every file',
        doneWhen: '167 files have notes',
        priority: 1,
        milestones: ['List', 'Read'],
      },
    });
    assert.equal(created.statusCode, 201);
    const owned = created.json() as Goal;
    assert.equal(owned.state, 'active');

    assert.deepEqual((await otherApp.inject({ method: 'GET', url: '/api/goals' })).json(), []);
    for (const request of [
      { method: 'PATCH' as const, url: `/api/goals/${owned.id}`, payload: { priority: 4 } },
      { method: 'POST' as const, url: `/api/goals/${owned.id}/complete`, payload: {} },
      { method: 'DELETE' as const, url: `/api/goals/${owned.id}` },
    ])
      assert.equal((await otherApp.inject(request)).statusCode, 404);

    const proposal = (
      await agent(
        {
          action: 'create',
          title: 'Post daily',
          doneWhen: '30 posts',
          kind: 'routine',
          ownerAsked: true,
        },
        null,
      )
    ).goal as Goal;
    assert.equal(proposal.state, 'proposed');
    assert.equal(proposal.checkIn, 'daily');
    const unasked = (await agent({ action: 'create', title: 'Tidy inbox', doneWhen: 'Inbox zero' }))
      .goal as Goal;
    assert.equal(unasked.state, 'proposed');
    const asked = (
      await agent({
        action: 'create',
        title: 'Plan diet',
        doneWhen: 'Plan approved',
        ownerAsked: true,
      })
    ).goal as Goal;
    assert.equal(asked.state, 'active');
    await assert.rejects(
      agent({ action: 'update', id: proposal.id, state: 'active' }),
      /Only the owner/,
    );
    await assert.rejects(
      agent({ action: 'complete', id: proposal.id, evidence: 'done' }),
      /not approved/,
    );

    const ledger = await goals.ledger();
    assert.deepEqual(
      ledger.active.map((goal) => goal.title),
      ['Read every file', 'Plan diet'],
    );
    assert.equal(ledger.proposed, 2);
    assert.deepEqual(ledger.active[0]!.openMilestones, ['List', 'Read']);

    const unfinished = await agent({ action: 'check', id: owned.id });
    assert.equal(unfinished.complete, false);
    await assert.rejects(
      agent({ action: 'complete', id: owned.id, evidence: 'Read some' }),
      /not finished/,
    );
    await agent({
      action: 'update',
      id: owned.id,
      completeMilestones: ['List', owned.milestones[1]!.id],
      note: '167/167 read',
    });
    assert.equal((await agent({ action: 'check', id: owned.id })).complete, true);
    const done = (
      await agent({ action: 'complete', id: owned.id, evidence: '167 notes, summary.md shared' })
    ).goal as Goal;
    assert.equal(done.state, 'done');
    await assert.rejects(agent({ action: 'update', id: owned.id, priority: 3 }), /finished/);

    const stopped = await turn('cancelled');
    await assert.rejects(
      goals.execute(
        stopped,
        { action: 'create', title: 'Late', doneWhen: 'x', ownerAsked: true },
        randomUUID(),
      ),
      /no longer active/,
    );
    assert.equal(
      (await goals.list()).some((goal) => goal.title === 'Late'),
      false,
    );
    const approved = await app.inject({
      method: 'PATCH',
      url: `/api/goals/${proposal.id}`,
      payload: { state: 'active' },
    });
    assert.equal((approved.json() as Goal).state, 'active');
  },
);
