import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import type { MemoryCurator } from '../src/ports/memory-curator.ts';
import { createLearnedSkills } from '../src/server/learned-skills.ts';
import { createMemoryService } from '../src/server/memory.ts';
import { memoryObjectStore } from './fixtures/object-store.ts';

function fixture() {
  const memory = createMemoryService({
    pool: {
      query: async () => ({ rows: [{ now: new Date().toISOString() }] }),
    } as unknown as pg.Pool,
    ownerId: 'skill-owner',
    store: memoryObjectStore(),
  });
  const curator: MemoryCurator = {
    id: 'fixture',
    configured: true,
    curate: async (request) => {
      const draft = (request.input as { draft: { description: string; body: string } }).draft;
      return { skill: { description: draft.description, body: draft.body } };
    },
  };
  const events: Array<{ event: string; properties: Record<string, unknown> }> = [];
  const skills = createLearnedSkills({
    memory,
    curator,
    builtIn: [],
    redact: (text) => text,
    analytics: (event) => events.push(event as (typeof events)[number]),
  });
  const description = 'Use when reading a synthetic portal report.';
  const save = (name: string, body = `Open the ${name} page.`) =>
    skills.learn({ action: 'save', name, description, body }, randomUUID());
  return { memory, skills, events, description, save };
}

test('skills review reports successful uses, consecutive failures and staleness', async () => {
  const { skills, save } = fixture();
  await save('portal-report');
  await save('second-flow');

  let review = await skills.review();
  assert.equal(review.limit, 40);
  assert.deepEqual(
    review.skills.map(({ name, uses, failures, stale, ownerEdited, version }) => ({
      name,
      uses,
      failures,
      stale,
      ownerEdited,
      version,
    })),
    [
      { name: 'portal-report', uses: 0, failures: 0, stale: false, ownerEdited: false, version: 1 },
      { name: 'second-flow', uses: 0, failures: 0, stale: false, ownerEdited: false, version: 1 },
    ],
  );
  assert.equal(review.skills[0]?.lastUsed, null);
  assert.equal(typeof review.skills[0]?.learned, 'string');

  await skills.recordOutcome('portal-report', true);
  await skills.recordOutcome('portal-report', true);
  await skills.recordOutcome('second-flow', true);
  await skills.recordOutcome('portal-report', false);
  review = await skills.review();
  assert.deepEqual(
    review.skills.map(({ name, uses, failures, stale }) => ({ name, uses, failures, stale })),
    [
      { name: 'portal-report', uses: 2, failures: 1, stale: false },
      { name: 'second-flow', uses: 1, failures: 0, stale: false },
    ],
  );
  assert.equal(typeof review.skills[0]?.lastUsed, 'string');

  await skills.recordOutcome('portal-report', false);
  review = await skills.review();
  assert.equal(review.skills[0]?.failures, 2);
  assert.equal(review.skills[0]?.stale, true);
  assert.ok(!(await skills.index()).some(({ name }) => name === 'portal-report'));

  await skills.recordOutcome('portal-report', true);
  review = await skills.review();
  assert.equal(review.skills[0]?.failures, 0);
  assert.equal(review.skills[0]?.stale, false);
  assert.equal(review.skills[0]?.uses, 3);
  assert.ok((await skills.index()).some(({ name }) => name === 'portal-report'));

  await skills.change('second-flow', { body: 'Owner steps.' });
  review = await skills.review();
  assert.equal(review.skills.find(({ name }) => name === 'second-flow')?.ownerEdited, true);
});

test('the agent archives only its own skills and the owner can bring them back', async () => {
  const { memory, skills, events, description, save } = fixture();
  await save('agent-flow', 'Agent steps.');
  await save('owner-edited', 'Agent steps.');
  const ownerCreated = await skills.create({
    title: 'Owner flow',
    description,
    body: 'Owner steps.',
  });
  await skills.change('owner-edited', { body: 'Owner steps.' });
  await skills.recordOutcome('agent-flow', true);

  await assert.rejects(skills.forgetLearned('owner-flow'), /owner wrote or edited/);
  await assert.rejects(skills.forgetLearned('owner-edited'), /owner wrote or edited/);
  assert.ok((await memory.load()).skills.some(({ name }) => name === ownerCreated));
  assert.ok((await memory.load()).skills.some(({ name }) => name === 'owner-edited'));

  assert.deepEqual(await skills.forgetLearned('agent-flow'), {
    status: 'archived',
    name: 'agent-flow',
  });
  const tree = await memory.load();
  assert.ok(!tree.skills.some(({ name }) => name === 'agent-flow'));
  const archived = tree.skillArchive.find(({ name }) => name === 'agent-flow');
  assert.equal(archived?.body, 'Agent steps.');
  assert.equal(archived?.uses, 1);
  assert.equal(typeof archived?.archived, 'string');
  assert.ok(!(await skills.index()).some(({ name }) => name === 'agent-flow'));
  assert.ok(
    events.some(
      (event) =>
        event.event === 'memory_changed' &&
        event.properties.kind === 'skill' &&
        event.properties.operation === 'archive' &&
        event.properties.actor === 'agent',
    ),
  );
  assert.ok(
    events.some(
      (event) =>
        event.event === 'skill_refused' &&
        event.properties.reason === 'owner_edited' &&
        event.properties.actor === 'agent',
    ),
  );

  await assert.rejects(skills.forgetLearned('agent-flow'), /no longer in memory/);
  await assert.rejects(skills.forgetLearned('missing-flow'), /no longer in memory/);

  assert.equal(
    await skills.bringBack({ name: 'agent-flow', archived: archived!.archived }),
    'agent-flow',
  );
  const restored = (await memory.load()).skills.find(({ name }) => name === 'agent-flow');
  assert.equal(restored?.body, 'Agent steps.');
  assert.equal(restored?.uses, 1);
});
