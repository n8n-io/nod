import assert from 'node:assert/strict';
import test from 'node:test';
import { decide, template } from './release-exploration.mjs';

const paths = ['desktop/package.json', 'desktop/release.json', 'desktop/CHANGELOG.md'];
const commit = 'ab12'.repeat(10);
const record = (findings, { named = '0.11.5', explored = commit } = {}) =>
  [
    'Merge this PR after review and CI.',
    '',
    '## Exploration',
    '',
    `- Explored commit: ${explored}`,
    `- Version: ${named}`,
    '- Flows walked: onboarding, chat-reply, chat-stop, usage, memory, bots, schedules',
    '- Flows not walked, and why: artifacts, vault, approvals (tests only, no Runtime pack)',
    findings,
    '',
    '## Fixed in this release',
    '',
    '- Schedules open again after an update.',
  ].join('\n');
const state = (body, version = '0.11.5') => decide({ paths, body, version }).state;

test('a release pull request passes only with a record of its own version and commit', () => {
  assert.equal(state(record('- Findings: No bugs found')), 'success');
  assert.equal(state(null), 'failure');
  assert.equal(state(`Merge this PR after review and CI.\n\n${template}`), 'failure');
  assert.equal(state(record('- Findings: No bugs found', { named: '0.11.4' })), 'failure');
  assert.equal(state(record('- Findings: No bugs found', { named: '0.11.50' })), 'failure');
  assert.equal(decide({ paths, body: record('- Findings: No bugs found') }).state, 'failure');
  assert.equal(state(record('- Findings: No bugs found', { explored: 'ab12ab1' })), 'failure');
  assert.equal(state(record('- Findings: No bugs found', { explored: '' })), 'failure');
  assert.equal(
    state(record('- Findings: No bugs found').replace('## Exploration', '## Notes')),
    'failure',
  );
  assert.equal(
    state(
      `## Exploration\n\n## Notes\n\n- Explored commit: ${commit}\n- Version: 0.11.5\nNo bugs found`,
    ),
    'failure',
  );
});

test('a release passes only with "No bugs found" or a Linear issue on every finding', () => {
  const filed = [
    '### Finding 1: NOD-412 schedules: "See schedule" opens an empty page',
    '1. Send "remind me". 2. Select "See schedule". Screenshot: /tmp/explore/schedules-3.png',
    '- Finding: https://linear.app/n8n/issue/NOD-413/usage-total-is-blank usage: the total is blank',
  ].join('\n');
  assert.equal(state(record(filed)), 'success');
  assert.equal(state(record('- Findings:')), 'failure');
  assert.equal(state(record('<!--\n- Findings: No bugs found\n-->')), 'failure');
  assert.equal(state(record('- Findings: No bugs found in onboarding so far')), 'failure');
  assert.equal(
    state(record(`${filed}\n- Finding: memory: a note with UTF-8 text is cut`)),
    'failure',
  );
  assert.equal(
    state(record('- Findings: No bugs found\n- Finding: bots: the list is empty after a reload')),
    'failure',
  );
});
