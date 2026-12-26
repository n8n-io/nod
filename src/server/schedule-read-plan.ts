import { createHash } from 'node:crypto';
import type { RuntimeContext } from '../ports/agent.ts';
import { integrationResultSucceeded, ScheduledAppReadError } from '../ports/integrations.ts';
import { appToolArgs } from './app-reads.ts';
import { hasWorkspaceFiles } from './integration-files.ts';
import type { ThreadDependencies } from './thread.ts';

export interface ScheduleTools {
  binding(connectionId: string): Promise<string | undefined>;
  toolSchema(action: string): Record<string, unknown> | undefined;
}

export interface ScheduleScope {
  key: string;
  previous?: string;
}

type Step = { action: string; fingerprint: string };
const plans = new Map<string, { key: string; steps: Step[] }>();
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unavailable = () =>
  new ScheduledAppReadError(
    'This scheduled read step is unavailable. Check the current app tools.',
    false,
  );

export async function scheduleReadPlan(
  turnId: string,
  scope: ScheduleScope,
  context: unknown,
  apps: NonNullable<RuntimeContext['connectedApps']>,
  tools: ScheduleTools,
  execute: ThreadDependencies['integration'],
  ensureCurrent: () => Promise<void>,
) {
  const key = digest([scope.key, context]);
  const prior = scope.previous && plans.get(scope.previous);
  if (scope.previous) plans.delete(scope.previous);
  const steps: Step[] = [];
  let valid = true;
  let running = false;
  let following = true;
  let size = 0;
  const invalidate = () => {
    valid = false;
  };
  async function resolve(action: string) {
    if (
      !/^[A-Z][A-Z0-9_]{1,119}$/.test(action) ||
      /^(CONNECTED|LOCAL_FILES|COMPUTER|CHROME|SCHEDULE)_/.test(action)
    )
      return;
    const matches = apps.filter((app) => action.startsWith(app.slug.toUpperCase() + '_'));
    const account = matches[0];
    if (
      matches.length !== 1 ||
      !account?.connectionId ||
      account.status !== 'connected' ||
      !account.access.includes('api')
    )
      return;
    const connectionId = account.connectionId;
    const binding = await tools.binding(connectionId);
    const tool = tools.toolSchema(action);
    const schema = tool?.inputSchema ?? tool?.input_schema ?? tool?.parameters;
    if (
      !binding ||
      !schema ||
      typeof schema !== 'object' ||
      !('type' in schema) ||
      schema.type !== 'object' ||
      tool?.hasFullSchema === false
    )
      return;
    return {
      action,
      connectionId,
      binding,
      schema,
      fingerprint: digest([action, connectionId, binding, tool]),
    };
  }
  const plan: NonNullable<RuntimeContext['scheduleReadPlan']> = [];
  if (prior && prior.key === key) {
    for (const step of prior.steps) {
      const current = await resolve(step.action);
      if (current?.fingerprint !== step.fingerprint) {
        plan.length = 0;
        break;
      }
      plan.push({
        action: step.action,
        connectionId: current.connectionId,
        inputSchema: current.schema,
      });
    }
  }
  const integration: ThreadDependencies['integration'] = async (turn, action, args, options) => {
    const replay = action === 'SCHEDULE_READ';
    if (running) invalidate();
    if (!valid) {
      if (replay) throw unavailable();
      return execute(turn, action, args, options);
    }
    running = true;
    try {
      if (action === 'SEARCH_TOOLS') {
        const result = await execute(turn, action, args, options);
        if (!integrationResultSucceeded(action, result)) invalidate();
        return result;
      }
      const index = steps.length;
      following &&= replay;
      const planned = following && prior && plan[index] && prior.steps[index];
      const current =
        index < 4
          ? await resolve(planned ? planned.action : action).catch(() => undefined)
          : undefined;
      if (replay) {
        const input = args.input;
        if (
          !planned ||
          planned.fingerprint !== current?.fingerprint ||
          args.step !== index + 1 ||
          Object.keys(args).length !== 2 ||
          !input ||
          typeof input !== 'object' ||
          Array.isArray(input) ||
          'connectionId' in input ||
          hasWorkspaceFiles(input)
        )
          throw unavailable();
        action = current.action;
        try {
          args = appToolArgs(
            { name: action, action, description: action, schema: current.schema },
            input as Record<string, unknown>,
            current.connectionId,
          );
        } catch (error) {
          throw new ScheduledAppReadError(
            error instanceof Error ? error.message : String(error),
            false,
          );
        }
      }
      if (
        !current ||
        current.connectionId !== args.connectionId ||
        hasWorkspaceFiles(args) ||
        (size += JSON.stringify(current.schema).length) > 8000
      ) {
        invalidate();
        if (replay) throw unavailable();
        return execute(turn, action, args, options);
      }
      let read = false;
      let dispatched = false;
      const beforeDispatch = async () => {
        await ensureCurrent();
        const binding = await tools.binding(current.connectionId);
        const tool = tools.toolSchema(action);
        if (
          !valid ||
          !read ||
          dispatched ||
          current.fingerprint !== digest([action, current.connectionId, binding, tool])
        )
          throw unavailable();
        dispatched = true;
      };
      const result = await execute(turn, action, args, {
        ...options,
        ...(replay ? { scheduleRead: { binding: current.binding, beforeDispatch } } : {}),
        admit: async (asks, isRead) => {
          read = !asks && isRead === true;
          if (!read) invalidate();
          if (replay && !valid) throw unavailable();
          await options.admit?.(asks, isRead);
        },
      });
      if (replay && !dispatched) throw unavailable();
      if (!read || !integrationResultSucceeded(action, result)) invalidate();
      if (valid) steps.push({ action, fingerprint: current.fingerprint });
      return result;
    } catch (error) {
      invalidate();
      throw error;
    } finally {
      running = false;
    }
  };
  return {
    plan,
    integration,
    invalidate,
    commit() {
      if (!valid || running || !steps.length) return;
      plans.set(turnId, { key, steps });
      if (plans.size > 128) plans.delete(plans.keys().next().value!);
    },
  };
}
