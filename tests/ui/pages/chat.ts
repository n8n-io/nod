import type { Page } from '@playwright/test';

export class ChatPage {
  constructor(private readonly page: Page) {}

  async send(text: string) {
    await this.page.getByRole('textbox', { name: 'Message Nod' }).fill(text);
    const [response] = await Promise.all([
      this.page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/api/messages',
      ),
      this.page.getByRole('button', { name: 'Send message', exact: true }).click(),
    ]);
    if (!response.ok())
      throw new Error(
        `Sending a chat message failed (${response.status()}): ${await response.text()}`,
      );
  }

  async stop() {
    await this.page.getByRole('button', { name: 'Stop all work' }).click();
  }

  approvalCard(messageId: string) {
    const card = this.page.getByTestId(messageId).getByRole('region');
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
