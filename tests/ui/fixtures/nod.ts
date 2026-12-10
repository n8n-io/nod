import { fileURLToPath } from 'node:url';
import { startNod } from '../../e2e-harness.ts';
import { databaseTest } from './database.ts';

export const nodTest = databaseTest.extend<{
  freshOwner: boolean;
  nod: Awaited<ReturnType<typeof startNod>>;
}>({
  freshOwner: [false, { option: true }],
  nod: async ({ databaseURL, freshOwner }, use) => {
    const webRoot = fileURLToPath(new URL('../../../dist/web/', import.meta.url));
    const nod = await startNod({ webRoot, databaseURL, freshOwner });
    try {
      await use(nod);
    } finally {
      await nod.close();
    }
  },
  baseURL: async ({ nod }, use) => use(nod.url),
});
