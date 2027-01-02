import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { withLocalDatabase } from '../scripts/local-database.ts';

test('external DATABASE_URL skips local database credential setup', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-external-database-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const source = 'NOD_POSTGRES_PASSWORD=\nDATABASE_URL=\n';
  await writeFile(join(directory, '.env.example'), source);
  const configured = [
    'NOD_POSTGRES_PASSWORD=',
    'DATABASE_URL=postgresql://owner:secret@postgres.example.test:5432/nod',
    '',
  ].join('\n');
  await writeFile(join(directory, '.env'), configured);

  const database = await withLocalDatabase(
    directory,
    async (localDatabase) => localDatabase,
    {},
  );

  assert.equal(database, null);
  assert.equal(await readFile(join(directory, '.env'), 'utf8'), configured);
});
