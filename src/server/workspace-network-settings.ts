import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  workspaceLanAccessConfirmation,
  type WorkspaceNetworkSettings,
} from '../shared/contracts.ts';

export { workspaceLanAccessConfirmation };

const updateSchema = z
  .object({
    enabled: z.boolean(),
    confirmation: z.literal(workspaceLanAccessConfirmation).optional(),
  })
  .strict();

export function workspaceLanAccessOverride(
  environment: Record<string, string | undefined>,
): boolean | undefined {
  const value = environment.NOD_WORKSPACE_LAN_ACCESS;
  if (value === undefined || value === '') return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error('NOD_WORKSPACE_LAN_ACCESS must be true or false.');
}

function settingError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

export function createWorkspaceNetworkSettings(options: {
  database: Pick<Pool, 'query'>;
  ownerId: string;
  control?: { setLanAccess(enabled: boolean): Promise<void> };
  environment?: Record<string, string | undefined>;
}) {
  const override = workspaceLanAccessOverride(options.environment ?? process.env);
  const available = Boolean(options.control);
  let pending: Promise<unknown> | undefined;

  async function stored() {
    const result = await options.database.query<{ enabled: boolean }>(
      'SELECT lan_access_enabled AS enabled FROM workspace_network_settings WHERE owner_id=$1',
      [options.ownerId],
    );
    return result.rows[0]?.enabled ?? false;
  }

  async function status(): Promise<WorkspaceNetworkSettings> {
    const saved = await stored();
    return {
      available,
      enabled: override ?? saved,
      environmentOverride: override !== undefined,
    };
  }

  async function initialize() {
    if (options.control) await options.control.setLanAccess(override ?? (await stored()));
  }

  async function update(raw: unknown): Promise<WorkspaceNetworkSettings> {
    const input = updateSchema.parse(raw);
    const operation = (pending ?? Promise.resolve())
      .catch(() => {})
      .then(async (): Promise<WorkspaceNetworkSettings> => {
        if (!available || !options.control)
          throw settingError('LAN access is not available in this runtime.', 409);
        if (override !== undefined)
          throw settingError(
            'NOD_WORKSPACE_LAN_ACCESS takes precedence over the Settings switch.',
            409,
          );
        const before = await stored();
        if (input.enabled === before) return status();
        if (input.enabled && input.confirmation !== workspaceLanAccessConfirmation)
          throw settingError('Confirm that you want to allow LAN access.', 400);
        await options.control.setLanAccess(input.enabled);
        try {
          await options.database.query(
            `INSERT INTO workspace_network_settings(owner_id,lan_access_enabled,updated_at)
             VALUES($1,$2,now())
             ON CONFLICT(owner_id) DO UPDATE SET
               lan_access_enabled=EXCLUDED.lan_access_enabled,updated_at=now()`,
            [options.ownerId, input.enabled],
          );
        } catch (error) {
          try {
            await options.control.setLanAccess(before);
          } catch (rollback) {
            throw new AggregateError(
              [error, rollback],
              'The LAN access setting could not be saved, and the previous firewall state could not be restored.',
            );
          }
          throw error;
        }
        return { available: true, enabled: input.enabled, environmentOverride: false };
      });
    pending = operation;
    try {
      return await operation;
    } finally {
      if (pending === operation) pending = undefined;
    }
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/workspace-network', async () => status());
    app.patch('/api/workspace-network', async (request, reply) => {
      const input = updateSchema.safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Send enabled as true or false.' });
      try {
        return await update(input.data);
      } catch (error) {
        if (error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number')
          return reply.code(error.statusCode).send({ error: error.message });
        throw error;
      }
    });
  }

  return { initialize, status, update, registerRoutes };
}
