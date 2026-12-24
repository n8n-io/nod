import {
  FileIcon,
  FileArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileImageIcon,
  TableIcon,
  FileTextIcon,
  FileVideoIcon,
  PresentationIcon,
  TreeStructureIcon,
} from '../ui/common-icons';
import type { IconSize } from '../ui/core-icons';
import { attachmentKind } from '../lib/attachment-kind';

export function FileGlyph({
  name,
  mimeType,
  size,
  className,
}: {
  name: string;
  mimeType: string;
  size?: IconSize;
  className?: string;
}) {
  const kind = attachmentKind(mimeType, name);
  const Icon =
    kind === 'image'
      ? FileImageIcon
      : kind === 'audio'
        ? FileAudioIcon
        : kind === 'video'
          ? FileVideoIcon
          : kind === 'archive'
            ? FileArchiveIcon
            : kind === 'csv' || kind === 'spreadsheet'
              ? TableIcon
              : kind === 'presentation'
                ? PresentationIcon
                : kind === 'n8n-workflow'
                  ? TreeStructureIcon
                  : kind === 'html' || (kind === 'text' && /\.(?!txt$|log$)[a-z0-9]+$/i.test(name))
                    ? FileCodeIcon
                    : kind
                      ? FileTextIcon
                      : FileIcon;
  return <Icon className={className} size={size} aria-hidden="true" />;
}
