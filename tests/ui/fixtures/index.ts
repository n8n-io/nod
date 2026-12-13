import { nodTest } from './nod.ts';

export const test = nodTest.extend({
  page: async ({ page, nod }, use) => {
    const response = await page.request.post('/api/access', { data: { key: nod.accessKey } });
    if (!response.ok())
      throw new Error(`Browser access failed (${response.status()}): ${await response.text()}`);
    await page.goto('/');
    await use(page);
  },
});
