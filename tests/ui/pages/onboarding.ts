import type { Page } from '@playwright/test';

export class OnboardingPage {
  constructor(private readonly page: Page) {}

  async finish() {
    const button = (name: string) => this.page.getByRole('button', { name, exact: true });
    await button('Get started').click();
    await button('Continue without email').click();
    await button('Mostly personal life').click();
    await button('Student').click();
    await button('Continue').click();
    await button('Manage my calendar').click();
    await button('Continue').click();
    await button('Start chatting').click();
  }
}
