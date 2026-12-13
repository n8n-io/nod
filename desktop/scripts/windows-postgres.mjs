import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeWindowsPostgresInventory(directory, installerChecks) {
  const files = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(?:exe|dll)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  if (
    !files.length ||
    files.length > 512 ||
    files.some((name) => !/^[a-z0-9_-][a-z0-9_.-]{0,95}\.(?:exe|dll)$/i.test(name)) ||
    ['initdb.exe', 'pg_ctl.exe', 'postgres.exe', 'vcruntime140.dll', 'msvcp140.dll'].some(
      (name) => !files.includes(name),
    )
  )
    throw new Error('The Windows PostgreSQL runtime files are incomplete.');
  await writeFile(join(directory, 'runtime-files.json'), `${JSON.stringify(files)}\n`);
  await writeFile(
    installerChecks,
    [
      'IfFileExists "$INSTDIR\\resources\\engine\\postgres\\bin\\runtime-files.json" 0 install_failed',
      ...files.map(
        (name) =>
          `IfFileExists "$INSTDIR\\resources\\engine\\postgres\\bin\\${name}" 0 install_failed`,
      ),
    ].join('\n') + '\n',
  );
}
