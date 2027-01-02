import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changeComputerDirectoryAction,
  registerComputerStorageFolderHandler,
} from '../main/computer-storage.mjs';

function harness({ current = '/Volumes/Old Computer', choose, confirm = 0, afterOpen, afterConfirm, failRevalidation = false, canonicalDirectory = null } = {}) {
  const state = { busy: false, quitting: false };
  const calls = {
    events: [],
    open: 0,
    confirm: 0,
    validated: [],
    removed: [],
    saved: [],
    relaunched: 0,
    exited: 0,
  };
  const settings = {
    async computerDirectory() {
      return current;
    },
    async save(value) {
      calls.events.push('save');
      calls.saved.push(value);
    },
  };
  const dialog = {
    async showOpenDialog(_parent, options) {
      calls.open += 1;
      calls.openOptions = options;
      afterOpen?.(state);
      return choose ?? { canceled: false, filePaths: ['/Volumes/New Computer'] };
    },
    async showMessageBox(_parent, options) {
      calls.confirm += 1;
      calls.confirmOptions = options;
      afterConfirm?.(state);
      calls.events.push('confirm');
      return { response: confirm };
    },
  };
  const dependencies = {
    parent: {},
    options: {},
    isBusy: () => state.busy,
    isQuitting: () => state.quitting,
    settings,
    dialog,
    profileRoot: '/profiles/default',
    engineRoot: '/app/engine',
    async validateComputerDirectory(value, options) {
      calls.validated.push({ value, options });
      calls.events.push('validate');
      if (failRevalidation && calls.validated.length > 1) {
        throw new Error('selected folder is unavailable');
      }
      return canonicalDirectory ?? value;
    },
    async removeComputer(options) {
      calls.events.push('remove');
      calls.removed.push(options);
    },
    async quit(callback, message) {
      calls.quitMessage = message;
      await callback();
    },
    app: {
      relaunch() {
        calls.events.push('relaunch');
        calls.relaunched += 1;
      },
      exit() {
        calls.events.push('exit');
        calls.exited += 1;
      },
    },
  };
  return { dependencies, calls, state };
}

test('changing the private-computer folder validates and confirms before deleting the old computer', async () => {
  const canonicalDirectory = '/Volumes/Canonical Computer';
  const { dependencies, calls } = harness({ canonicalDirectory });
  const result = await changeComputerDirectoryAction(dependencies);

  assert.equal(result, canonicalDirectory);
  assert.deepEqual(calls.validated, [
    {
      value: '/Volumes/New Computer',
      options: { dataRoot: '/profiles/default', currentDirectory: '/Volumes/Old Computer' },
    },
    {
      value: canonicalDirectory,
      options: { dataRoot: '/profiles/default', currentDirectory: '/Volumes/Old Computer' },
    },
  ]);
  assert.deepEqual(calls.removed, [{
    dataRoot: '/profiles/default',
    resourcesPath: '/app/engine',
    computerDirectory: '/Volumes/Old Computer',
  }]);
  assert.deepEqual(calls.saved, [{ computerDirectory: canonicalDirectory }]);
  assert.equal(calls.relaunched, 1);
  assert.equal(calls.exited, 1);
  assert.deepEqual(calls.events, ['validate', 'confirm', 'validate', 'remove', 'save', 'relaunch', 'exit']);
});

test('revalidates the selected folder after confirmation before deleting the old computer', async () => {
  const { dependencies, calls } = harness({ failRevalidation: true });

  await assert.rejects(
    changeComputerDirectoryAction(dependencies),
    /selected folder is unavailable/,
  );

  assert.equal(calls.validated.length, 2);
  assert.equal(calls.confirm, 1);
  assert.equal(calls.removed.length, 0);
  assert.equal(calls.saved.length, 0);
  assert.equal(calls.relaunched, 0);
  assert.equal(calls.exited, 0);
  assert.deepEqual(calls.events, ['validate', 'confirm', 'validate']);
});

test('cancelling the folder picker preserves the current storage setting', async () => {
  const { dependencies, calls } = harness({
    choose: { canceled: true, filePaths: [] },
  });
  const result = await changeComputerDirectoryAction(dependencies);

  assert.equal(result, '/Volumes/Old Computer');
  assert.equal(calls.confirm, 0);
  assert.equal(calls.validated.length, 0);
  assert.equal(calls.removed.length, 0);
  assert.equal(calls.saved.length, 0);
  assert.equal(calls.relaunched, 0);
  assert.equal(calls.exited, 0);
});

test('cancelling the recreation confirmation preserves the current storage setting', async () => {
  const { dependencies, calls } = harness({ confirm: 1 });
  const result = await changeComputerDirectoryAction(dependencies);

  assert.equal(result, '/Volumes/Old Computer');
  assert.equal(calls.confirm, 1);
  assert.equal(calls.removed.length, 0);
  assert.equal(calls.saved.length, 0);
  assert.equal(calls.relaunched, 0);
  assert.equal(calls.exited, 0);
});

test('resetting to the default skips the folder picker and clears the custom setting after confirmation', async () => {
  const { dependencies, calls } = harness();
  dependencies.options = { reset: true };
  const result = await changeComputerDirectoryAction(dependencies);

  assert.equal(result, null);
  assert.equal(calls.open, 0);
  assert.equal(calls.confirm, 1);
  assert.deepEqual(calls.removed, [{
    dataRoot: '/profiles/default',
    resourcesPath: '/app/engine',
    computerDirectory: '/Volumes/Old Computer',
  }]);
  assert.deepEqual(calls.saved, [{ computerDirectory: null }]);
  assert.equal(calls.relaunched, 1);
  assert.equal(calls.exited, 1);
});

test('the action is blocked while the private computer is busy', async () => {
  const { dependencies, calls } = harness();
  dependencies.isBusy = () => true;

  await assert.rejects(
    changeComputerDirectoryAction(dependencies),
    /finish its current task/,
  );
  assert.equal(calls.open, 0);
  assert.equal(calls.confirm, 0);
  assert.equal(calls.removed.length, 0);
});


test('the nod:runtime:change-folder IPC handler authorizes the sender and routes folder options', async () => {
  const registered = new Map();
  const calls = [];
  const event = { sender: { id: 42 } };
  const marker = '/Volumes/New Computer';
  registerComputerStorageFolderHandler({
    ipcMain: {
      handle(channel, handler) {
        registered.set(channel, handler);
      },
    },
    allowLocalRuntime(value) {
      calls.push(['authorize', value]);
    },
    getParent(value) {
      calls.push(['parent', value]);
      return 'settings-window';
    },
    isBusy: () => false,
    isQuitting: () => false,
    settings: {
      async computerDirectory() {
        return '/Volumes/Old Computer';
      },
      async save(value) {
        calls.push(['save', value]);
      },
    },
    dialog: {
      async showOpenDialog(parent, options) {
        calls.push(['open', parent, options]);
        return { canceled: false, filePaths: [marker] };
      },
      async showMessageBox(parent, options) {
        calls.push(['confirm', parent, options]);
        return { response: 0 };
      },
    },
    validateComputerDirectory: async (value) => value,
    removeComputer: async (options) => {
      calls.push(['remove', options]);
    },
    profileRoot: '/profiles/default',
    engineRoot: '/app/engine',
    async quit(callback) {
      await callback();
    },
    app: {
      relaunch() {},
      exit() {},
    },
  });

  const handler = registered.get('nod:runtime:change-folder');
  assert.equal(typeof handler, 'function');
  assert.equal(await handler(event, {}), marker);
  assert.deepEqual(calls[0], ['authorize', event]);
  assert.deepEqual(calls[1], ['parent', event]);
  assert.ok(calls.some(([kind]) => kind === 'open'));
  assert.ok(calls.some(([kind]) => kind === 'confirm'));
  assert.ok(calls.some(([kind, options]) => kind === 'save' && options.computerDirectory === marker));
});

test('the nod:runtime:change-folder IPC handler rejects unauthorized senders before opening dialogs', async () => {
  const registered = new Map();
  const event = { sender: { id: 99 } };
  registerComputerStorageFolderHandler({
    ipcMain: { handle(channel, handler) { registered.set(channel, handler); } },
    allowLocalRuntime() { throw new Error('This action is unavailable.'); },
    getParent() { throw new Error('parent should not be read'); },
    isBusy: () => false,
    isQuitting: () => false,
    settings: { async computerDirectory() { return '/Volumes/Old Computer'; } },
    dialog: {
      async showOpenDialog() { throw new Error('dialog should not open'); },
      async showMessageBox() { throw new Error('dialog should not open'); },
    },
  });

  await assert.rejects(
    registered.get('nod:runtime:change-folder')(event, {}),
    /This action is unavailable/,
  );
});


test('the action aborts when shutdown starts while the folder picker is open', async () => {
  const { dependencies, calls } = harness({
    afterOpen(state) {
      state.quitting = true;
    },
  });
  const result = await changeComputerDirectoryAction(dependencies);

  assert.equal(result, '/Volumes/Old Computer');
  assert.equal(calls.confirm, 0);
  assert.equal(calls.removed.length, 0);
  assert.equal(calls.saved.length, 0);
  assert.equal(calls.relaunched, 0);
  assert.equal(calls.exited, 0);
});

test('the action aborts when shutdown starts while confirmation is open', async () => {
  const { dependencies, calls } = harness({
    afterConfirm(state) {
      state.quitting = true;
    },
  });
  const result = await changeComputerDirectoryAction(dependencies);

  assert.equal(result, '/Volumes/Old Computer');
  assert.equal(calls.confirm, 1);
  assert.equal(calls.removed.length, 0);
  assert.equal(calls.saved.length, 0);
  assert.equal(calls.relaunched, 0);
  assert.equal(calls.exited, 0);
});

test('the action aborts when another task starts while the picker is open', async () => {
  const { dependencies, calls } = harness({
    afterOpen(state) {
      state.busy = true;
    },
  });

  await assert.rejects(
    changeComputerDirectoryAction(dependencies),
    /finish its current task/,
  );
  assert.equal(calls.confirm, 0);
  assert.equal(calls.removed.length, 0);
  assert.equal(calls.saved.length, 0);
  assert.equal(calls.relaunched, 0);
  assert.equal(calls.exited, 0);
});
