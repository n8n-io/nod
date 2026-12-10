import type { Locator, Page } from '@playwright/test';

class TaskCard {
  constructor(private readonly card: Locator) {}

  get status() {
    return this.card.getByRole('heading').locator('[data-status]');
  }

  async stop() {
    const toggle = this.card.getByRole('heading').getByRole('button');
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await this.card.getByRole('button', { name: 'Stop this task', exact: true }).click();
  }
}

export class ScheduledPage {
  constructor(private readonly page: Page) {}

  async open() {
    await this.page.getByRole('link', { name: 'Scheduled', exact: true }).click();
  }

  task(title: string) {
    return new TaskCard(this.page.getByRole('article', { name: title, exact: true }));
  }

  async showFinishedTasks() {
    await this.page.getByText(/^Finished \d+$/).click();
  }

  runDetails(title: string) {
    const history = this.page.getByRole('region', { name: `Runs for ${title}`, exact: true });
    return history.getByRole('region');
  }
}
