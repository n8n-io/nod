import { errorMessage } from '../lib/api';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';

export function reuseDroppedFile(data: string) {
  let item: ImagePreview;
  try {
    item = JSON.parse(data);
    if (!item || !ownedArtifactUrl(item.url)) return;
  } catch {
    return;
  }
  void import('./attachment-files')
    .then(({ reuseFile }) => reuseFile(item, 'composer'))
    .catch((cause: unknown) =>
      window.dispatchEvent(
        new CustomEvent('nod:file-notice', {
          detail: `Could not add ${item.name}. ${errorMessage(cause)}`,
        }),
      ),
    );
}
