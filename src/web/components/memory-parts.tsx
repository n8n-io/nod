import { createContext } from 'react';
import { clsx as cn } from 'clsx';
import type { MemoryArchived, MemoryStatus } from '../../shared/memory';

export type Stage = MemoryStatus | 'archive' | 'skills';

export const BackLabel = createContext('Memory');

export const stageLabel: Record<MemoryStatus, string> = {
  tentative: 'Not sure',
  observed: 'Learned',
  stated: 'Confirmed',
};

export const reasons: Record<MemoryArchived['reason'], string> = {
  superseded: 'Replaced',
  merged: 'Merged',
  duplicate: 'Duplicate',
  expired: 'Expired',
  stale: 'Not mentioned again',
  obsolete: 'No longer true',
  contradicted: 'Contradicted',
  manual: 'Archived by you',
};
export const archivedKey = (item: MemoryArchived) => `${item.path}@${item.archived}`;

export function MemoryMark({ stage }: { stage: Stage }) {
  return (
    <svg className={cn('memory-mark', stage)} viewBox="0 0 16 16" aria-hidden="true">
      <circle className="memory-mark-ring" cx="8" cy="8" r="5.5" />
      {stage === 'observed' && <path className="memory-mark-fill" d="M8 2.5a5.5 5.5 0 0 0 0 11z" />}
      {stage === 'archive' && <path className="memory-mark-cross" d="M4.1 11.9l7.8-7.8" />}
      {stage === 'skills' && <path className="memory-mark-cross" d="M5.5 6.5h5M5.5 9.5h5" />}
    </svg>
  );
}
