import type { Locator, Page } from '@playwright/test';

class TaskCard {
  constructor(
    private readonly row: Locator,
    private readonly detail: Locator,
  ) {}

  get listStatus() {
    return this.row.locator('[data-status]');
  }

  get status() {
    return this.detail.locator('header [data-status]');
  }

  async open() {
    await this.row.click();
  }

  async stop() {
    await this.detail.getByRole('button', { name: 'Stop this task', exact: true }).click();
  }
}

export class TasksPage {
  constructor(private readonly page: Page) {}

  async openPanel() {
    await this.page.getByRole('button', { name: 'Nod', exact: true }).click();
  }

  async showAllTasks() {
    await this.page
      .getByRole('region', { name: 'Tasks', exact: true })
      .getByRole('button', { name: 'See all' })
      .click();
  }

  task(title: string) {
    const dialog = this.page.getByRole('dialog');
    const row = dialog
      .getByRole('region', { name: 'Open', exact: true })
      .getByRole('button')
      .filter({ hasText: title });
    const detail = this.page.getByRole('dialog', { name: title, exact: true });
    return new TaskCard(row, detail);
  }

  async back() {
    await this.page.getByRole('dialog').getByRole('button', { name: 'Back', exact: true }).click();
  }
}
