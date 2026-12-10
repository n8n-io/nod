import { expect } from '@playwright/test';
import { test } from './fixtures/index.ts';
import { ChatPage } from './pages/chat.ts';

test('a reply arrives in the open chat and persists once after reload', async ({ page }) => {
  const chat = new ChatPage(page);
  await chat.send('Plan the week');
  const reply = chat.assistantMessage('Answer: Plan the week');
  await expect(reply).toBeVisible();
  await page.reload();
  await expect(reply).toBeVisible();
  await expect(reply).toHaveCount(1);
});

test('Stop cancels the running turn and the next message gets a reply', async ({ page, nod }) => {
  const chat = new ChatPage(page);
  const held = 'hold: plan the week';
  await chat.send(held);
  const turnId = await nod.running(held);
  await chat.stop();
  await expect
    .poll(async () => (await nod.state()).turns.find((turn) => turn.id === turnId)?.status)
    .toBe('cancelled');
  await nod.release(held);
  await chat.send('Plan tomorrow');
  await expect(chat.assistantMessage('Answer: Plan tomorrow')).toBeVisible();
  await nod.settle();
  const replies = (await nod.state()).messages.filter(
    (message) => message.turnId === turnId && message.role === 'assistant',
  );
  expect(replies.some((message) => message.text.includes(`Answer: ${held}`))).toBe(false);
});
