import { expect } from '@playwright/test';
import { test } from './fixtures/index.ts';
import { ScheduledPage } from './pages/scheduled.ts';

test('stopping one running task leaves the other working until it finishes', async ({
  page,
  nod,
}) => {
  const parcel = 'hold: watch the parcel';
  const train = 'hold: check the train';
  const scheduled = new ScheduledPage(page);
  const parcelCard = scheduled.task(parcel);
  const trainCard = scheduled.task(train);

  const [parcelId, trainId] = await test.step('Both tasks are running', async () => {
    await nod.send(`task: ${parcel}`);
    await nod.send(`task: ${train}`);
    const ids = await Promise.all([nod.runningTaskId(parcel), nod.runningTaskId(train)]);
    await scheduled.open();
    await expect(parcelCard.status).toHaveText('Working');
    await expect(trainCard.status).toHaveText('Working');
    return ids;
  });

  await test.step('Stopping the parcel task leaves the train task working', async () => {
    await parcelCard.stop();
    await scheduled.showFinishedTasks();
    await expect(parcelCard.status).toHaveText('Stopped');
    await expect(trainCard.status).toHaveText('Working');
  });

  await test.step('The train task finishes independently', async () => {
    await nod.release(`task: ${train}`);
    await expect(trainCard.status).toHaveText('Done');
    const tasks = await nod.api<{ id: string; status: string }[]>('GET', '/api/tasks');
    expect(tasks.find((task) => task.id === parcelId)?.status).toBe('cancelled');
    expect(tasks.find((task) => task.id === trainId)?.status).toBe('done');
  });
});
