export function createDesktopWorkspaceAgent(options: {
  request(path: string, options?: RequestInit): Promise<Response>;
  root: string;
  retryMs?: number;
  pollSeconds?: number;
  onError?: (error: Error) => void;
}): () => Promise<void>;
