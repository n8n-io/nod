export type McpInstallPrefill = {
  name: string;
  url: string;
};

export function parseMcpInstallParams(params: URLSearchParams): McpInstallPrefill | null;
export function mcpInstallPath(prefill: McpInstallPrefill): string;
export function parseMcpInstallSearch(search: string): McpInstallPrefill | null;
export function mcpInstallTarget(value: unknown): McpInstallPrefill | null;
export function mcpInstallOpenPath(value: unknown): string | null;
