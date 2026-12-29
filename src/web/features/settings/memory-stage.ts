import { type MemoryStatus } from '../../../shared/memory';

export type Stage = MemoryStatus | 'archive' | 'skills';

export const stageLabel: Record<MemoryStatus, string> = {
  tentative: 'Not sure',
  observed: 'Learned',
  stated: 'Confirmed',
};

export const skillStages: Array<{ id: Stage; label: string; hint: string }> = [
  {
    id: 'skills',
    label: 'Active',
    hint: 'How to do a task, written by Nod from what it did and read, by you, or added from another agent. Nod follows them next time.',
  },
  {
    id: 'archive',
    label: 'Disabled',
    hint: 'Skills Nod wrote that moved out when 40 were full. You can bring them back.',
  },
];
