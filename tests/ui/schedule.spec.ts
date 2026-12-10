import { expect } from '@playwright/test';
import { test } from './fixtures/index.ts';
import { ScheduledPage } from './pages/scheduled.ts';

test('a one-time schedule shows its completed result in its run history', async ({ page, nod }) => {
  const title = 'Synthetic stretch reminder';
  const prompt = 'Remind me to stretch';
  await nod.api('POST', '/api/schedules', {
    title,
    prompt,
    kind: 'once',
    runAt: new Date(Date.now() + 5_000).toISOString(),
    timeZone: 'UTC',
  });
  const scheduled = new ScheduledPage(page);
  await scheduled.open();
  await scheduled.openPastRun(title);
  const run = scheduled.runDetails(title);
  await expect(run).toContainText('Done', { timeout: 30_000 });
  await expect(run).toContainText(/Answer:.*Remind me to stretch/s);
});
