import { expect } from '@playwright/test';
import { test } from './fixtures/index.ts';
import { TasksPage } from './pages/tasks.ts';

test('stopping one running task leaves the other working until it finishes', async ({
  page,
  nod,
}) => {
  const parcel = 'hold: watch the parcel';
  const train = 'hold: check the train';
  const tasksPage = new TasksPage(page);
  const parcelCard = tasksPage.task(parcel);
  const trainCard = tasksPage.task(train);

  const [parcelId, trainId] = await test.step('Both tasks are running', async () => {
    await tasksPage.openPanel();
    await nod.send(`task: ${parcel}`);
    await nod.send(`task: ${train}`);
    const ids = await Promise.all([nod.runningTaskId(parcel), nod.runningTaskId(train)]);
    await tasksPage.showAllTasks();
    await expect(parcelCard.listStatus).toHaveText('Working');
    await expect(trainCard.listStatus).toHaveText('Working');
    return ids;
  });

  await test.step('Stopping the parcel task leaves the train task working', async () => {
    await parcelCard.open();
    await parcelCard.stop();
    await expect(parcelCard.status).toHaveText('Stopped');
    await tasksPage.back();
    await expect(trainCard.listStatus).toHaveText('Working');
  });

  await test.step('The train task finishes independently', async () => {
    await trainCard.open();
    await nod.release(`task: ${train}`);
    await expect(trainCard.status).toHaveText('Done');
    const tasks = await nod.api<{ id: string; status: string }[]>('GET', '/api/tasks');
    expect(tasks.find((task) => task.id === parcelId)?.status).toBe('cancelled');
    expect(tasks.find((task) => task.id === trainId)?.status).toBe('done');
  });
});
