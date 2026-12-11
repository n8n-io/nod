import { expect } from '@playwright/test';
import { test } from './fixtures/index.ts';
import { ChatPage } from './pages/chat.ts';
import { OnboardingPage } from './pages/onboarding.ts';

test.use({ freshOwner: true, reducedMotion: 'reduce', permissions: [] });

test('a new owner finishes setup, receives a first reply, and returns to chat after reload', async ({
  page,
}) => {
  await new OnboardingPage(page).finish();
  const chat = new ChatPage(page);
  await chat.send('Plan my first day');
  const reply = chat.assistantMessage('Answer: Plan my first day');
  await expect(reply).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL('/');
  await expect(reply).toBeVisible();
});
