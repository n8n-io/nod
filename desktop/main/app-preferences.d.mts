export interface AppPreferencesView {
  preferences: Record<string, unknown>;
  pending: boolean;
}

export function createAppPreferencesStore(
  path: string,
  options: {
    request: (...args: any[]) => Promise<Response>;
    isReady(): boolean;
  },
): {
  get(): Promise<AppPreferencesView>;
  save(input: Record<string, unknown>): Promise<AppPreferencesView>;
  sync(): Promise<AppPreferencesView>;
};
