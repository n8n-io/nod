import { expect, type Page } from '@playwright/test';
import type { startNod } from '../e2e-harness.ts';
import { test } from './fixtures/index.ts';
import { ChatPage } from './pages/chat.ts';

async function requestSchedulePause(page: Page, nod: Awaited<ReturnType<typeof startNod>>) {
  const schedule = await nod.api<{ id: string; revision: number }>('POST', '/api/schedules', {
    title: 'Synthetic delta',
    prompt: 'Check Synthetic delta.',
    kind: 'recurring',
    cron: '0 9 * * *',
    timeZone: 'UTC',
  });
  const readSchedule = () =>
    nod.query('SELECT enabled,revision FROM schedules WHERE id=$1', [schedule.id]);
  const chat = new ChatPage(page);
  await chat.send('task: pause-all go ahead');
  const approval = await nod.until(
    async () =>
      (
        await nod.query<{ id: string; confirmation_message_id: string }>(
          "SELECT id, confirmation_message_id FROM approvals WHERE action='NOD_schedule_pause' AND status='pending'",
        )
      )[0],
  );
  const card = chat.approvalCard(approval.confirmation_message_id);
  await expect(card.pause).toBeVisible();
  expect(await readSchedule()).toEqual([{ enabled: true, revision: schedule.revision }]);
  const readStatus = () => nod.query('SELECT status FROM approvals WHERE id=$1', [approval.id]);
  return { card, readStatus, readSchedule, revision: schedule.revision };
}

test('approving a pause changes the schedule once across reloads', async ({ page, nod }) => {
  const { card, readStatus, readSchedule, revision } = await requestSchedulePause(page, nod);

  await test.step('The pending card can be approved after reload', async () => {
    await page.reload();
    await card.pause.click();
    await expect(card.answer).toBeVisible();
    await expect.poll(readStatus).toEqual([{ status: 'completed' }]);
    await nod.settle();
  });

  await test.step('The completed card stays settled and the schedule changed once', async () => {
    await page.reload();
    await expect(card.answer).toContainText('Done');
    await expect(card.pause).toHaveCount(0);
    await expect(card.skip).toHaveCount(0);
    expect(await readSchedule()).toEqual([{ enabled: false, revision: revision + 1 }]);
  });
});

test('skipping a pause preserves the schedule', async ({ page, nod }) => {
  const { card, readStatus, readSchedule, revision } = await requestSchedulePause(page, nod);
  await card.skip.click();
  await expect(card.answer).toBeVisible();
  await expect.poll(readStatus).toEqual([{ status: 'declined' }]);
  await nod.settle();
  expect(await readSchedule()).toEqual([{ enabled: true, revision }]);
});
