import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base } from '@playwright/test';

export const databaseTest = base.extend<Record<never, never>, { databaseURL: string }>({
  databaseURL: [
    async ({ browserName }, use) => {
      if (process.env.TEST_DATABASE_URL) {
        await use(process.env.TEST_DATABASE_URL);
        return;
      }
      const directory = await mkdtemp(join(tmpdir(), `nod-ui-${browserName}-`));
      try {
        const { copyPostgres } = await import(
          '../../../desktop/scripts/postgres-binaries.mjs' as string
        );
        const { openDatabase } = await import('../../../desktop/runtime/database.mjs' as string);
        await copyPostgres({ target: directory });
        const database = await openDatabase({ dataRoot: directory, resourcesPath: directory });
        try {
          await use(database.url);
        } finally {
          await database.close();
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
});
