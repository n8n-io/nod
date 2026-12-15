import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DesktopWorkspaceQueue } from '../ports/desktop-workspace.ts';
import { desktopJobResult } from '../shared/desktop-workspace.ts';

const waitQuery = z.object({
  wait: z.coerce.number().int().min(0).max(25).default(25),
});

const jobParams = z.object({ id: z.string().uuid() });

export function registerDesktopWorkspaceRoutes(app: FastifyInstance, queue: DesktopWorkspaceQueue) {
  app.get('/api/desktop-workspace/jobs', async (request, reply) => {
    const { wait } = waitQuery.parse(request.query);
    const taken = await queue.take(wait * 1000, request.signal);
    if (!taken) return reply.code(204).send();
    return taken;
  });
  app.get('/api/desktop-workspace/cancels', async (request) => {
    const { wait } = waitQuery.parse(request.query);
    const ids = await queue.takeCancels(wait * 1000, request.signal);
    return { ids };
  });
  app.post(
    '/api/desktop-workspace/jobs/:id/result',
    { bodyLimit: 18 * 1024 * 1024 },
    async (request, reply) => {
      const { id } = jobParams.parse(request.params);
      const result = desktopJobResult.parse(request.body);
      if (!queue.complete(id, result))
        return reply.code(404).send({ error: 'Unknown desktop workspace job.' });
      return { ok: true };
    },
  );
}
