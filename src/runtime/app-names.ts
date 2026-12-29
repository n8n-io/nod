import type { RuntimeContext } from '../ports/agent.ts';
import type { mcpToolNames } from './tools.ts';

export function appNames({
  context,
  catalog,
}: {
  context: Pick<RuntimeContext, 'connectedApps'>;
  catalog: ReturnType<typeof mcpToolNames>;
}) {
  const servers = new Map(catalog.map(({ server, namespace }) => [namespace, server.name]));
  const computerApps = new Map<string, string>();
  const refSnapshot = (ref: unknown) => /^@?([^:\s]+):/.exec(String(ref ?? ''))?.[1];
  const learnComputerApps = (params: unknown, output: unknown) => {
    const { action, pid } = (params ?? {}) as { action?: unknown; pid?: unknown };
    const found = (output ?? {}) as {
      apps?: { pid?: unknown; bundle?: unknown; name?: unknown }[];
      pid?: unknown;
      bundle?: unknown;
      name?: unknown;
    };
    for (const app of action === 'apps' ? (found.apps ?? []) : action === 'open' ? [found] : [])
      if (typeof app.name === 'string') {
        computerApps.set(`pid:${app.pid}`, app.name);
        computerApps.set(`bundle:${app.bundle}`, app.name);
      }
    const app = computerApps.get(`pid:${pid}`);
    if (app && (action === 'snapshot' || action === 'find'))
      for (const [, snapshot] of JSON.stringify(output ?? '').matchAll(/@([a-z0-9]+):e\d/gi))
        computerApps.set(`ref:${snapshot}`, app);
  };
  const appName = (name: string, params: unknown) => {
    if (name.startsWith('mcp__')) return servers.get(name.split('__')[1]);
    if (name === 'files') return 'local files';
    if (name === 'computer') {
      const { pid, bundle, ref } = (params ?? {}) as Record<string, unknown>;
      return (
        computerApps.get(`ref:${refSnapshot(ref)}`) ??
        computerApps.get(`pid:${pid}`) ??
        computerApps.get(`bundle:${bundle}`)
      );
    }
    if (name !== 'apps') return undefined;
    const { action, args } = (params ?? {}) as {
      action?: unknown;
      args?: { connectionId?: unknown };
    };
    if (typeof action !== 'string' || action === 'SEARCH_TOOLS') return undefined;
    const apps = context.connectedApps ?? [];
    return (
      apps.find((app) => app.connectionId && app.connectionId === args?.connectionId) ??
      apps.find((app) => action.startsWith(`${app.slug.toUpperCase()}_`))
    )?.name;
  };
  return { learnComputerApps, appName };
}
