export const savedDataMissing = (folder) =>
  Object.assign(
    new Error(
      `Your conversations are still in Nod’s earlier private computer in ${folder}, and that computer is gone. Put the folder back, for example from a backup. Nod continues by itself.`,
    ),
    { code: 'NOD_DATABASE_MOVE_FAILED' },
  );

export async function settleComputer({ saved, save, onNote }) {
  const { notice } = saved;
  delete saved.notice;
  delete saved.unproven;
  delete saved.refused;
  saved.used = true;
  await save();
  if (notice) onNote?.(notice);
  return notice;
}
