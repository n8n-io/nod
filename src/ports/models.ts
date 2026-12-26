import type {
  ModelChoice,
  ModelProvider,
  ModelMethod,
  ModelEffort,
  ModelWorkspace,
  OpenAIRegion,
} from '../shared/models.ts';

export type ModelCredential =
  | { type: 'api_key'; key: string; workspaceId?: string; region?: OpenAIRegion }
  | { type: 'endpoint'; url: string; key?: string }
  | { type: 'bedrock'; key: string; region: string }
  | { type: 'cloudflare'; key: string; accountId: string; gatewayId?: string }
  | { type: 'azure'; url: string; key: string; model: string; deployment: string }
  | {
      type: 'claude_cli';
      accountId: string;
      email?: string;
      plan?: string;
      configDir?: string;
      checkedAt?: number;
    }
  | {
      type: 'oauth';
      access: string;
      refresh: string;
      expires: number;
      accountId: string;
      clientId: string;
      idToken: string;
      email?: string;
    };

export class ModelAuthError extends Error {
  constructor(
    message: string,
    readonly requiresReconnect = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class ModelWorkspaceSelectionError extends ModelAuthError {
  constructor(readonly workspaces: ModelWorkspace[]) {
    super('Choose an Anthropic workspace to connect.');
  }
}

export const modelErrorFields = [
  'type',
  'code',
  'status',
  'param',
  'error_type',
  'provider_code',
] as const;

export function modelErrorField(key: (typeof modelErrorFields)[number], raw: unknown) {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_.\[\]-]{0,63}$/.test(value)) return undefined;
  if (key === 'type' && value.toLowerCase() === 'error') return undefined;
  return value;
}

export function modelCheckIssue(issue: unknown) {
  if (issue === 'unsupported_choice') return 'the model does not support choice questions';
  if (issue === 'unsupported_choices_parameter')
    return 'Unsupported decision parameter for choices';
  if (issue === 'policy_blocked') return 'account policy blocked this model';
  if (issue === 'clear_thinking_20251015') return 'the provider rejected clear_thinking_20251015';
  if (issue === 'clear_thinking') return 'the provider rejected clear_thinking';
  return undefined;
}

export type ModelCatalogFailure = {
  path: '/models' | '/v1/models';
  status?: number;
  detail: string;
};

export class ModelCatalogError extends Error {
  constructor(readonly failures: readonly ModelCatalogFailure[]) {
    super(
      failures
        .map(({ path, status, detail }) => {
          const http = status === undefined ? '' : ` (HTTP ${status})`;
          return `${path}: Model discovery failed${http}${detail ? `: ${detail}` : '.'}`.slice(
            0,
            failures.length > 1 ? 950 : 2000,
          );
        })
        .join('\n'),
    );
  }
}

export interface ModelDefinition {
  choice: ModelChoice;
  spec: Record<string, unknown>;
}

export interface ModelAccess {
  connectionId?: string;
  provider: ModelProvider;
  method: ModelMethod;
  definition: ModelDefinition;
  effort: ModelEffort;
  textModel?: { definition: ModelDefinition; effort: ModelEffort };
  read(): Promise<ModelCredential | undefined>;
  reserve?(
    maximumUsd: number | null | (() => number | null),
  ): Promise<(spentUsd: number | null) => Promise<void>>;
  prepareRequest?(
    modelId: string,
    automatic: boolean,
  ): Promise<(error?: string, status?: number) => Promise<void>>;
  needsReconnect?(credential?: ModelCredential): Promise<void>;
}

export interface ModelBackend {
  connectKey?(
    provider: ModelProvider,
    credential: ModelCredential,
    saved?: ModelDefinition[],
  ): Promise<{ credential: ModelCredential; models: ModelDefinition[] }>;
  signIn(input: {
    provider?: 'openai' | 'anthropic';
    signal: AbortSignal;
    hostId: string;
    previous?: ModelCredential;
  }): Promise<{
    url?: string;
    state: string;
    result: Promise<ModelCredential>;
    complete?(callback: URL): void;
  }>;
  catalog(
    provider: ModelProvider,
    method: ModelMethod,
    credential?: ModelCredential,
    saved?: ModelDefinition[],
  ): Promise<ModelDefinition[]>;
  authorize(input: { provider: 'openrouter'; redirectUri: string }): {
    url: string;
    state: string;
    secret: Record<string, unknown>;
  };
  exchange(
    provider: 'openrouter',
    secret: Record<string, unknown>,
    callback: URL,
  ): Promise<ModelCredential>;
  refresh(credential: ModelCredential): Promise<ModelCredential>;
}
