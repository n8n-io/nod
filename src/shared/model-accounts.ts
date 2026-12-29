import type { ModelConnection, ModelProvider } from './models.ts';

export const speechOnly = (provider: ModelProvider) => provider === 'elevenlabs';

export const planName = (provider: ModelProvider) =>
  provider === 'anthropic' ? 'Claude plan' : 'ChatGPT plan';

export function connectionNeedsAttention(connection: ModelConnection) {
  return connection.status !== 'connected' || !!connection.issue;
}

export function modelsNeedAttention(connections: ModelConnection[]) {
  return connections.some(
    (connection) => !speechOnly(connection.provider) && connectionNeedsAttention(connection),
  );
}
