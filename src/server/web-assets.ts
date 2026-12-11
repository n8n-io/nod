import type { FastifyInstance } from 'fastify';

export async function registerWebAssets(app: FastifyInstance, root: string) {
  await app.register((await import('@fastify/static')).default, {
    root,
    index: 'index.html',
    wildcard: false,
  });
  app.setNotFoundHandler((request, reply) =>
    request.url.startsWith('/api/')
      ? reply.code(404).send({ error: 'Route not found.' })
      : reply.sendFile('index.html'),
  );
}
