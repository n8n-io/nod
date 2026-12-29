import './attachment-styles';
import type { Artifact } from '../../shared/contracts';
import type { ImagePreview } from './attachment-images';

export { default as ArtifactDrawer } from './artifact-drawer';

export type SavedFile = { previousId: string; source?: 'drafts'; item: ImagePreview };

export function saveFile(
  saved: SavedFile[],
  previousId: string,
  { id, url, name, size, mimeType, version }: Artifact,
  source?: 'drafts',
): SavedFile[] {
  return [
    { previousId, source, item: { id, url, name, size, mimeType, version } },
    ...saved.filter((entry) => entry.item.id !== id),
  ];
}

export function latestFile(saved: SavedFile[], id: string, source?: 'drafts') {
  if (source === 'drafts') return id;
  const seen = new Set([id]);
  for (;;) {
    const next = saved.find(
      (entry) => entry.source === source && entry.previousId === id && !seen.has(entry.item.id),
    );
    if (!next) return id;
    id = next.item.id;
    seen.add(id);
  }
}

export function withSavedFiles(items: ImagePreview[], saved: SavedFile[], source?: 'drafts') {
  const known = new Set(items.map((item) => item.id));
  const relevant: ImagePreview[] = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const entry of saved) {
      if (entry.source !== source) continue;
      if (known.has(entry.item.id) || !known.has(entry.previousId)) continue;
      known.add(entry.item.id);
      relevant.push(entry.item);
      progress = true;
    }
  }
  return relevant.length ? [...relevant, ...items] : items;
}
