import { z } from 'zod';
import { artifactTypes } from './attachment-kind';

export const artifactSchema = z.object({
  id: z.string(),
  name: z.string(),
  mimeType: z.string(),
  size: z.number(),
  url: z.string(),
  source: z
    .enum(['browser_screenshot', 'sticker', 'sticker-preview', 'location', 'contact'])
    .optional(),
  version: z
    .object({
      id: z.string(),
      version: z.number(),
      title: z.string(),
      type: z.enum(artifactTypes),
    })
    .optional(),
});
export const artifactVersionSchema = z.object({
  version: z.number(),
  createdAt: z.string(),
  artifact: artifactSchema,
});
export const artifactVersionsSchema = z.object({ versions: z.array(artifactVersionSchema) });
export const artifactEntrySchema = artifactVersionSchema.extend({
  id: z.string(),
  title: z.string(),
  type: z.enum(artifactTypes),
});
export const artifactListSchema = z.object({
  artifacts: z.array(artifactEntrySchema),
  next: z.string().optional(),
});
export type Artifact = z.infer<typeof artifactSchema>;
export type ArtifactVersion = z.infer<typeof artifactVersionSchema>;
export type ArtifactEntry = z.infer<typeof artifactEntrySchema>;
