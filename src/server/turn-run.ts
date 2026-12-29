import type { PoolClient } from 'pg';
import type { Artifact } from '../shared/contracts.ts';
import type { ArtifactService } from './artifacts.ts';
import type { ThreadDependencies } from './turn-context.ts';
import type { TurnRef } from './turn-records.ts';

export type TurnRun = {
  turn: any;
  dependencies: ThreadDependencies;
  ref: TurnRef;
  turnId: string;
  threadId: string;
  fenceToken: number | undefined;
  artifacts: ArtifactService;
  controller: AbortController;
  signal: AbortSignal;
  current: <T>(operation: (client: PoolClient) => Promise<T>) => Promise<T>;
  ensureCurrent: () => Promise<void>;
  replies: Array<{ id: string; text: string; source: string }>;
  plainReplies: Array<{
    id: string;
    text: string;
    sourceMessageId: string | null;
    handoff: boolean;
  }>;
  published: Map<string, Artifact>;
  filed: Array<{ id: string; name: string }>;
  shared: Artifact[];
  ownerMessageIds: string[];
  burst: string[];
  settledTurn: boolean;
  leaseLost: boolean;
  timeoutKind: 'inactivity' | 'ceiling' | undefined;
  replyCommitted: boolean;
  sourceMessageId: string | null;
};
