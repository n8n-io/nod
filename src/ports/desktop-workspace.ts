import type { DesktopJob, DesktopJobResult } from '../shared/desktop-workspace.ts';

export interface QueuedDesktopJob {
  id: string;
  job: DesktopJob;
}

export interface DesktopWorkspaceQueue {
  take(waitMs: number, signal?: AbortSignal): Promise<QueuedDesktopJob | undefined>;
  takeCancels(waitMs: number, signal?: AbortSignal): Promise<string[]>;
  complete(id: string, result: DesktopJobResult): boolean;
  online(): boolean;
  dispose(): void;
}
