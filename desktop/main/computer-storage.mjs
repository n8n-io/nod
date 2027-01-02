export async function changeComputerDirectoryAction({
  parent,
  options,
  isBusy,
  isQuitting,
  settings,
  dialog,
  validateComputerDirectory,
  removeComputer,
  profileRoot,
  engineRoot,
  quit,
  app,
}) {
  if (isBusy() || isQuitting())
    throw new Error('Wait for the private computer to finish its current task.');

  const current = await settings.computerDirectory();
  const reset = options?.reset === true;
  let directory;
  if (reset) {
    if (!current) return null;
  } else {
    const chosen = await dialog.showOpenDialog(parent, {
      title: 'Choose private-computer storage folder',
      buttonLabel: 'Use this folder',
      defaultPath: current,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (chosen.canceled || !chosen.filePaths[0] || isQuitting()) return current ?? null;
    if (isBusy()) throw new Error('Wait for the private computer to finish its current task.');
    directory = await validateComputerDirectory(chosen.filePaths[0], {
      dataRoot: profileRoot,
      currentDirectory: current,
    });
    if (directory === current) return current;
  }

  const { response } = await dialog.showMessageBox(parent, {
    type: 'warning',
    message: reset
      ? 'Recreate your private computer in the default location?'
      : 'Recreate your private computer in this folder?',
    detail:
      'This is not a move. Nod will permanently delete the existing private computer and create a new one in the ' +
      (reset ? 'default location' : 'selected folder') +
      ". The files in Nod's workspace, the sign-ins and other data in Nod's browser, and tools installed in the workspace will be lost. Your conversations, memories, settings, and model and app connections stay. Nothing changes if you cancel.",
    buttons: ['Recreate private computer', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0 || isQuitting()) return current ?? null;
  if (!reset) {
    directory = await validateComputerDirectory(directory, {
      dataRoot: profileRoot,
      currentDirectory: current,
    });
  }
  if (isBusy()) throw new Error('Wait for the private computer to finish its current task.');
  if (isQuitting()) return current ?? null;

  await quit(async () => {
    await removeComputer({
      dataRoot: profileRoot,
      resourcesPath: engineRoot,
      computerDirectory: current,
    });
    await settings.save({ computerDirectory: reset ? null : directory });
    app.relaunch();
    app.exit();
  }, 'Nod could not change the private-computer storage folder.');
  return directory ?? null;
}

export function registerComputerStorageFolderHandler({
  ipcMain,
  allowLocalRuntime,
  getParent,
  ...dependencies
}) {
  ipcMain.handle('nod:runtime:change-folder', async (event, options) => {
    allowLocalRuntime(event);
    return changeComputerDirectoryAction({
      ...dependencies,
      parent: getParent(event),
      options,
    });
  });
}
