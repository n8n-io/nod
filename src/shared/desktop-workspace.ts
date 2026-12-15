import { z } from 'zod';

export const desktopExecJob = z.object({
  kind: z.literal('exec'),
  threadId: z.string().min(1).max(200),
  script: z.string().max(2 * 1024 * 1024),
  input: z
    .string()
    .max(8 * 1024 * 1024)
    .optional(),
  timeoutMs: z.number().int().positive().max(3_600_000),
});

export const desktopReadJob = z.object({
  kind: z.literal('read'),
  threadId: z.string().min(1).max(200),
  path: z.string().min(1).max(4096),
  offset: z.number().int().nonnegative(),
  maxBytes: z.number().int().positive(),
  chunkBytes: z
    .number()
    .int()
    .positive()
    .max(1024 * 1024),
});

export const desktopWriteJob = z.object({
  kind: z.literal('write'),
  threadId: z.string().min(1).max(200),
  path: z.string().min(1).max(4096),
  temporary: z.string().min(1).max(200),
  offset: z.number().int().nonnegative(),
  data: z.string().max(1024 * 1024),
  done: z.boolean(),
});

export const desktopWriteRemoveJob = z.object({
  kind: z.literal('write-remove'),
  threadId: z.string().min(1).max(200),
  temporary: z.string().min(1).max(200),
});

export const desktopJob = z.discriminatedUnion('kind', [
  desktopExecJob,
  desktopReadJob,
  desktopWriteJob,
  desktopWriteRemoveJob,
]);

export type DesktopJob = z.infer<typeof desktopJob>;

export const desktopJobResult = z.object({
  exitCode: z.number().int().optional(),
  stdout: z.string().optional(),
  stderr: z.string().optional(),
  data: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
  mtimeMs: z.number().nonnegative().optional(),
  error: z.string().min(1).max(500).optional(),
  stopped: z.boolean().optional(),
});

export type DesktopJobResult = z.infer<typeof desktopJobResult>;
