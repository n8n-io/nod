import type { Page } from '@playwright/test';

export class ChatPage {
  constructor(private readonly page: Page) {}

  async send(text: string) {
    await this.page.getByRole('textbox', { name: 'Message Nod' }).fill(text);
    await this.page.getByRole('button', { name: 'Send message', exact: true }).click();
  }

  async stop() {
    await this.page.getByRole('button', { name: 'Stop all work' }).click();
  }

  approvalCard(messageId: string) {
    const card = this.page.locator(`article[data-message-id="${messageId}"]`).getByRole('region');
    return {
      pause: card.getByRole('button', { name: /pause/i }),
      skip: card.getByRole('button', { name: /skip this step/i }),
      answer: card.getByRole('group', { name: 'Your answer' }),
    };
  }

  get streamingReply() {
    return this.page.getByRole('article', { name: 'Nod is responding', exact: true });
  }

  assistantMessage(text: string) {
    return this.page.getByRole('article', { name: 'Nod', exact: true }).filter({ hasText: text });
  }
}
