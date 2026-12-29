import { analyticsForCurrentSession } from '../lib/analytics';
import { attachmentKind } from '../lib/attachment-kind';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';
import { artifactFromPreview } from './message-files';

export { artifactFromPreview } from './message-files';

export function reuseFile(
  item: ImagePreview,
  location: 'message' | 'drawer' | 'commands' | 'composer',
  capture = analyticsForCurrentSession(),
) {
  const artifact = artifactFromPreview(item);
  if (!ownedArtifactUrl(artifact.url)) return false;
  window.dispatchEvent(new CustomEvent('nod:attach-artifact', { detail: artifact }));
  capture('artifact_action', {
    kind: attachmentKind(artifact.mimeType, artifact.name) ?? 'file',
    location,
    action: 'reuse_requested',
  });
  return true;
}
