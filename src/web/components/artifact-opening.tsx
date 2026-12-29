import type { ImagePreview } from './attachment-images';
import { Button } from '../ui/button';
import { PreviewLoading, PreviewUnavailable } from './attachment-status';

export function ArtifactOpening({
  item,
  failure,
  onClose,
}: {
  item: ImagePreview;
  failure: string;
  onClose(): void;
}) {
  return (
    <aside className="artifact-drawer is-overlay" aria-label={item.name}>
      <div className="artifact-empty">
        {failure ? <PreviewUnavailable item={item} message={failure} /> : <PreviewLoading />}
        <Button variant="secondary" autoFocus onClick={onClose}>
          Close preview
        </Button>
      </div>
    </aside>
  );
}
