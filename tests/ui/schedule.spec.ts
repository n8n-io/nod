import { expect } from '@playwright/test';
import { test } from './fixtures/index.ts';
import { ChatPage } from './pages/chat.ts';
import { ScheduledPage } from './pages/scheduled.ts';

test.use({ checker: true });

test('an owner creates a one-time schedule and sees its completed run', async ({ page }) => {
  const title = 'Remind me to stretch';
  const scheduled = new ScheduledPage(page);
  const chat = new ChatPage(page);

  await test.step('The owner starts a new schedule and gives Nod the reminder in chat', async () => {
    await scheduled.open();
    await scheduled.newSchedule();
    await expect(chat.assistantMessage('What would you like to schedule?')).toBeVisible();
    await chat.send(`schedule: ${title}`);
    await expect(chat.assistantMessage(`Scheduled ${title}`)).toBeVisible();
  });

  await test.step('The completed reminder appears in the schedule’s run history', async () => {
    await scheduled.open();
    await scheduled.openPastRun(title);
    const run = scheduled.runDetails(title);
    await expect(run).toContainText('Done', { timeout: 30_000 });
    await expect(run).toContainText(/Answer:.*Remind me to stretch/s);
  });
});
