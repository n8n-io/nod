import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { cedarBugReportReview } from '../src/server/cedar-bug-report.ts';

const scope = { messageId: randomUUID(), threadId: randomUUID(), chatClearedAt: null };
const draft = {
  id: randomUUID(),
  summary: 'Opening an empty task list returns an error.\n\nThe list stays blank.',
};

test('a Cedar feedback review binds the complete plain summary to its recipient, draft, and conversation', () => {
  const build = cedarBugReportReview;
  const original = build('generation', scope, draft, 'feedback.example.test:8443');
  assert.ok(original);
  assert.deepEqual(original, {
    ...scope,
    recipient: 'feedback.example.test:8443',
    summary: draft.summary,
    digest: original.digest,
  });
  assert.match(original.digest, /^[a-f0-9]{64}$/);
  assert.equal(build('generation', scope, draft, original.recipient)?.digest, original.digest);
  for (const changed of [
    build('new instance', scope, draft, original.recipient),
    build('generation', { ...scope, messageId: randomUUID() }, draft, original.recipient),
    build('generation', { ...scope, threadId: randomUUID() }, draft, original.recipient),
    build(
      'generation',
      { ...scope, chatClearedAt: '2026-11-29 10:30:00.123456+00' },
      draft,
      original.recipient,
    ),
    build('generation', scope, { ...draft, id: randomUUID() }, original.recipient),
    build(
      'generation',
      scope,
      { ...draft, summary: `${draft.summary} One more line.` },
      original.recipient,
    ),
    build('generation', scope, draft, 'n8n'),
  ]) {
    assert.ok(changed);
    assert.notEqual(changed.digest, original.digest);
  }
});

test('Cedar defers summaries it cannot display verbatim, and hides collector configuration details', () => {
  const unicode = '例'.repeat(4000);
  assert.equal(
    cedarBugReportReview('generation', scope, { ...draft, summary: unicode }, 'n8n')?.summary,
    unicode,
  );
  for (const summary of [
    '',
    ' Needs trim ',
    'Content\r\nwith a control',
    'Direction \u202e override',
    'Hold\0',
    'The synthetic output was:\nAuthorization:\nopaque-synthetic-value',
    'The synthetic output was:\nBearer\nopaque-synthetic-value',
    'Check /payments/synthetic',
    'See https://nod.example.test/vault/example',
    'See %2fvault%2fexample',
    'Look at [View](/browser)',
    'é'.repeat(4001),
  ]) {
    assert.equal(
      cedarBugReportReview('generation', scope, { ...draft, summary }, 'n8n'),
      undefined,
    );
  }
  for (const recipient of [
    null,
    'https://feedback.example.test',
    'collector.example.test/handle',
    'a@b',
    'a?secret',
  ]) {
    assert.equal(cedarBugReportReview('generation', scope, draft, recipient), undefined);
  }
});
