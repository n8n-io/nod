import { DownloadSimpleIcon } from '../ui/common-icons';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';
import { FileGlyph } from './attachment-glyph';
import { ButtonLink } from '../ui/button';
import { Skeleton } from '../ui/loading';
import './attachment-status.css';
import './artifact-drawer.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

export function PreviewUnavailable({
  item,
  message = i18n.t('common:attachment.previewUnavailable'),
}: {
  item: ImagePreview;
  message?: string;
}) {
  const { t } = useTranslation('common');

  return (
    <div className="artifact-empty" role="status">
      <FileGlyph name={item.name} mimeType={item.mimeType ?? ''} size="xl" />
      <span>{message}</span>
      {item.downloadUrl && ownedArtifactUrl(item.downloadUrl) && (
        <ButtonLink variant="secondary" href={item.downloadUrl} download={item.name}>
          <DownloadSimpleIcon aria-hidden="true" />
          {t('common:attachment.download')}
        </ButtonLink>
      )}
    </div>
  );
}

export function PreviewLoading() {
  const { t } = useTranslation('common');

  return (
    <div
      className="artifact-loading"
      role="status"
      aria-label={t('common:attachment.loadingPreview')}
    >
      {[72, 88, 64, 80, 46].map((width) => (
        <Skeleton key={width} style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}
