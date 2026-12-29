import type { Artifact, Message } from '../../shared/contracts';
import type { presentationSchema } from '../../shared/presentation';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';

export function artifactFromPreview(item: ImagePreview): Artifact {
  const url = item.downloadUrl && ownedArtifactUrl(item.downloadUrl) ? item.downloadUrl : item.url;
  return {
    id: ownedArtifactUrl(url) ? url.slice('/api/artifacts/'.length) : item.id,
    name: item.name,
    mimeType: item.mimeType ?? 'application/octet-stream',
    size: item.size,
    url,
    ...(item.version ? { version: item.version } : {}),
  };
}

export function messageFiles(attachments: Artifact[]) {
  const owned = [...new Map(attachments.map((artifact) => [artifact.id, artifact])).values()]
    .filter((artifact) => ownedArtifactUrl(artifact.url))
    .map((artifact): ImagePreview => ({ ...artifact, downloadUrl: artifact.url }));
  const animated = owned.some(
    (item) =>
      item.source === 'sticker' &&
      /^(?:video\/|application\/x-tgsticker)/.test(item.mimeType ?? ''),
  );
  const preview = (item: ImagePreview) =>
    animated &&
    (item.source === 'sticker-preview' ||
      (item.source === 'sticker' &&
        item.name === 'sticker-preview.jpg' &&
        item.mimeType === 'image/jpeg'));
  return owned.filter((item) => !preview(item));
}

export function conversationFiles(
  messages: (Pick<Message, 'attachments'> & Partial<Pick<Message, 'id' | 'presentation'>>)[],
  schema: typeof presentationSchema | undefined,
) {
  const files = new Map<string, ImagePreview>();
  for (const message of messages) {
    if (message.id && message.presentation && schema) {
      const parsed = schema.safeParse(message.presentation);
      if (
        parsed.success &&
        !['image', 'apps', 'pass', 'bug-report', 'schedule-run'].includes(parsed.data.type)
      ) {
        const id = `presentation:${message.id}`;
        files.set(id, { id, url: '', name: parsed.data.title, size: 0, presentation: parsed.data });
      }
    }
    for (const file of messageFiles(message.attachments)) files.set(file.id, file);
  }
  return [...files.values()];
}
