import type { ThreadDependencies } from './turn-context.ts';
import type { TurnRef } from './turn-records.ts';

export type TurnRun = {
  dependencies: ThreadDependencies;
  ref: TurnRef;
  turnId: string;
  threadId: string;
  fenceToken: number | undefined;
  controller: AbortController;
  signal: AbortSignal;
  settledTurn: boolean;
  leaseLost: boolean;
  timeoutKind: 'inactivity' | 'ceiling' | undefined;
};
