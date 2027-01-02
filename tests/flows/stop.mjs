import assert from 'node:assert/strict';

export default {
  title: 'Stop a reply and carry on',
  expected: 'Stop ends the turn without an error, and Nod answers the next message.',
  steps: {
    'Start a slow reply': async ({ send, see }) => {
      await send('slow: tidy the notes');
      await see('Still working.');
    },
    'Stop it': async ({ click, nod, rows }) => {
      await click('Stop all work');
      await nod('wait', '[aria-label="Stop all work"]', '--state', 'hidden');
      assert.deepEqual(await rows('SELECT status FROM turns'), [{ status: 'cancelled' }]);
    },
    'Send another message': async ({ send, see }) => {
      await send('are you still there?');
      await see('Scripted reply to: are you still there?');
    },
  },
};
