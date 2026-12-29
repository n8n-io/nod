import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps } from 'react';
import type { ImagePreview } from './attachment-images';
import './data-thumbnail.css';

const AttachmentData = lazy(() => import('./attachment-data'));
export type DataKind = ComponentProps<typeof AttachmentData>['kind'];
export const thumbnailKinds = new Set([
  'markdown',
  'text',
  'csv',
  'spreadsheet',
  'document',
  'presentation',
  'html',
  'archive',
  'n8n-workflow',
]);

export function DataThumbnail({
  item,
  kind,
  wide = false,
}: {
  item: ImagePreview;
  kind: DataKind;
  wide?: boolean;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisible(true);
        observer.disconnect();
      },
      { rootMargin: '100px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className={`attachment-card-preview is-data${wide ? ' is-wide' : ''}`}
      ref={element}
      aria-hidden="true"
      inert
    >
      {visible && (
        <div className="attachment-card-preview-content">
          <Suspense fallback={null}>
            <AttachmentData item={item} kind={kind} mode="preview" stage="#f1f1f1" thumbnail />
          </Suspense>
        </div>
      )}
    </div>
  );
}
