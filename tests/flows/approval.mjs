import assert from 'node:assert/strict';

const schedules = 'SELECT title FROM schedules';

export default {
  title: 'Approve a schedule before Nod saves it',
  expected: 'Nod asks first. It saves the schedule once, and only after the owner confirms.',
  steps: {
    'Ask for a schedule': async ({ send, see, rows }) => {
      await send(
        "ask: tools.nod({ action: 'schedule_create', args: { title: 'Water the plants', prompt: 'Remind me to water the plants', kind: 'recurring', cron: '0 9 * * *', timeZone: 'UTC' } })",
      );
      await see('Scripted question: should Nod run this action?');
      assert.deepEqual(await rows(schedules), []);
    },
    'Confirm it': async ({ click, see, rows }) => {
      await click('Confirm');
      await see('See schedule');
      assert.deepEqual(await rows(schedules), [{ title: 'Water the plants' }]);
    },
    'Find it in Scheduled': async ({ nod, see }) => {
      await nod('open', '/tasks');
      await see('Water the plants');
    },
  },
};
