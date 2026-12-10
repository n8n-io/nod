import type { Page } from '@playwright/test';

export class ScheduledPage {
  constructor(private readonly page: Page) {}

  async open() {
    await this.page.goto('/tasks');
  }

  async newSchedule() {
    await this.page.getByRole('button', { name: 'New schedule', exact: true }).click();
  }

  async openPastRun(title: string) {
    await this.page.getByRole('group').getByRole('button', { name: title, exact: true }).click();
  }

  runDetails(title: string) {
    const history = this.page.getByRole('region', { name: `Runs for ${title}`, exact: true });
    return history.getByRole('region');
  }
}
