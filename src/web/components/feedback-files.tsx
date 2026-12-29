import { useState } from 'react';
import type { FeedbackAttachment } from '../lib/feedback-attachment';
import { useImageUrl } from '../hooks/use-image-url';
import { Button } from '../ui/button';
import { FileTextIcon, PencilSimpleIcon, XIcon } from '../ui/icons';
import { Tooltip } from '../ui/tooltip';
import { OnDemand } from './on-demand';
import './feedback-attachments.css';

const loadEditor = () => import('./feedback-attachments');

function Thumbnail({ file, onOpen }: { file: File; onOpen(): void }) {
  const url = useImageUrl(file);
  return (
    <button
      type="button"
      className="feedback-thumbnail"
      onClick={onOpen}
      aria-label={`Preview and annotate ${file.name}`}
    >
      {url && <img src={url} alt="" draggable={false} />}
      <span className="feedback-thumbnail-edit">
        <PencilSimpleIcon size="sm" aria-hidden="true" />
        Annotate
      </span>
    </button>
  );
}

function DocumentPreview({ file }: { file: File }) {
  const type =
    file.type === 'application/pdf'
      ? 'PDF'
      : file.type === 'application/json'
        ? 'JSON'
        : file.type === 'text/csv'
          ? 'CSV'
          : 'Text';
  const size =
    file.size >= 1024 * 1024
      ? `${(file.size / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(file.size / 1024))} KB`;
  return (
    <div className="feedback-document">
      <FileTextIcon size="lg" aria-hidden="true" />
      <Tooltip content={file.name}>
        <span className="feedback-document-name">{file.name}</span>
      </Tooltip>
      <span className="feedback-document-meta">
        <span>{type}</span>
        <span>{size}</span>
      </span>
    </div>
  );
}

export function FeedbackAttachments({
  files,
  disabled,
  onRemove,
  onReplace,
}: {
  files: FeedbackAttachment[];
  disabled: boolean;
  onRemove(index: number): void;
  onReplace(index: number, attachment: FeedbackAttachment): boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const selectedIndex = files.findIndex((attachment) => attachment.id === selected);
  const attachment = files[selectedIndex];
  if (!files.length) return null;
  return (
    <>
      <div className="feedback-thumbnails">
        {files.map(({ id, file }, index) => (
          <div className="feedback-thumbnail-item" key={id}>
            {file.type.startsWith('image/') ? (
              <Thumbnail file={file} onOpen={() => setSelected(id)} />
            ) : (
              <DocumentPreview file={file} />
            )}
            <Button
              type="button"
              variant="ghost"
              square
              size="sm"
              className="feedback-thumbnail-remove"
              disabled={disabled}
              aria-label={`Remove ${file.name}`}
              onClick={() => onRemove(index)}
            >
              <XIcon size="sm" aria-hidden="true" />
            </Button>
          </div>
        ))}
      </div>
      {attachment && (
        <OnDemand load={loadEditor} onDismiss={() => setSelected(null)}>
          {({ AttachmentEditor }) => (
            <AttachmentEditor
              key={attachment.id}
              attachment={attachment}
              disabled={disabled}
              onClose={() => setSelected(null)}
              onSave={(result) => {
                if (!onReplace(selectedIndex, result)) return false;
                setSelected(null);
                return true;
              }}
            />
          )}
        </OnDemand>
      )}
    </>
  );
}
