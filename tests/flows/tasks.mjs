import assert from 'node:assert/strict';

const title = 'SELECT title FROM tasks';
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const focused = (name) => `document.activeElement.ariaLabel === '${name}'`;

export default {
  title: 'Find a task in the chat and rename it',
  expected: 'Show in chat closes the task. A new name is saved, and focus returns to it.',
  steps: {
    'Start a task': async ({ send, see }) => {
      await send(
        "call: tools.task({ action: 'list' }).then((open) => JSON.stringify(open).includes('garden') ? 'Started' : tools.task({ action: 'start', title: 'Plan the garden', doneWhen: 'A plan exists', message: 'On it.' }))",
      );
      await see('Result: "Started"');
    },
    'Show it in the chat': async ({ nod, click, see }) => {
      await see('See all');
      await click('See all');
      await nod('wait', '.work-row');
      await nod('click', '.work-row');
      await nod('wait', '.work-dialog-task');
      await click('Show in chat');
      await nod('wait', '[role=dialog]', '--state', 'hidden');
    },
    'Rename it': async ({ nod, click, rows }) => {
      await nod('open', '/tasks');
      await nod('wait', '.schedule-inactive summary');
      await nod('click', '.schedule-inactive summary');
      await nod('click', '.task-preview-head');
      await nod('wait', '.task-preview-disclosure[data-open=true]');
      await click('Edit task title: Plan the garden');
      await nod('wait', '--fn', focused('task title'));
      await nod('press', `${mod}+a`);
      await nod('keyboard', 'type', 'Plan the balcony');
      await nod('press', 'Enter');
      await nod('wait', '--fn', focused('Edit task title: Plan the balcony'));
      assert.deepEqual(await rows(title), [{ title: 'Plan the balcony' }]);
    },
    'Cancel a second rename': async ({ nod, rows }) => {
      await nod('press', 'Enter');
      await nod('wait', '--fn', focused('task title'));
      await nod('keyboard', 'type', 'Something else');
      await nod('press', 'Escape');
      await nod('wait', '--fn', focused('Edit task title: Plan the balcony'));
      assert.deepEqual(await rows(title), [{ title: 'Plan the balcony' }]);
    },
  },
};
