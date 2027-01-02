import assert from 'node:assert/strict';

const leave = () => {
  const event = new Event('beforeunload', { cancelable: true });
  dispatchEvent(event);
  return event.defaultPrevented;
};
const warned = async (nod) => JSON.parse(await nod('eval', `(${leave})()`));

export default {
  title: 'Add a note to memory and change it',
  expected:
    'Nod warns only while a change is unsaved, and the saved change is there after a reload.',
  steps: {
    'Add a note': async ({ nod, click, see }) => {
      await nod('open', '/settings/memory');
      await click('Open');
      await click('Add');
      await nod('wait', '--fn', "document.activeElement.matches('[role=dialog] textarea')");
      await nod('keyboard', 'type', 'I prefer an aisle seat');
      await click('Add note');
      await nod('wait', '.memory-detail');
      await see('I prefer an aisle seat');
      assert.equal(await warned(nod), false);
    },
    'Change it without saving': async ({ nod, click }) => {
      await click('Edit');
      await nod('wait', '--fn', "document.activeElement.matches('.memory-detail textarea')");
      await nod('keyboard', 'type', 'On trains, ');
      await nod('wait', '.settings-save-bar');
      assert.equal(await warned(nod), true);
    },
    'Save it': async ({ nod, click, see }) => {
      await click('Save');
      await see('On trains, I prefer an aisle seat');
      await nod('wait', '.settings-save-bar', '--state', 'hidden');
      assert.equal(await warned(nod), false);
    },
    'Find it after a reload': async ({ nod, click, see }) => {
      await nod('reload');
      await nod('wait', '.settings-memory button');
      await click('Open');
      await see('On trains, I prefer an aisle seat');
    },
  },
};
