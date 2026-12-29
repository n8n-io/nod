import { useEffect, useMemo } from 'react';
import type { Artifact } from '../../../shared/contracts';
import { captureAnalytics } from '../../lib/analytics';
import { api, errorMessage } from '../../lib/api';
import { attachmentKind, fileSize, localPreviewable } from '../../lib/attachment-kind';
import { ownedArtifactUrl } from '../../lib/attachment-url';
import { XIcon } from '../../ui/common-icons';
import { Progress } from '../../ui/meter';
import { Tooltip } from '../../ui/tooltip';
import { useArtifactDrawer } from '../artifact-context';
import { FileGlyph } from '../attachment-glyph';
import type { ImagePreview } from '../attachment-images';
import './attachments.css';

export interface DraftAttachment {
  id: string;
  file?: File;
  state: 'checking' | 'queued' | 'uploading' | 'failed' | 'ready';
  error?: string;
  name: string;
  mimeType: string;
  size: number;
  previewUrl?: string;
  artifact?: Artifact;
  controller?: AbortController;
}

export class DraftFiles {
  private closed = false;
  private uploads = new Set<AbortController>();
  private renewal: AbortController | null = null;
  private queue = Promise.resolve();
  private previews = new Set<string>();

  constructor(
    private values: { readonly current: DraftAttachment[] },
    private update: (values: DraftAttachment[]) => void,
    private settled: () => void,
  ) {}

  private change(id: string, next: Partial<DraftAttachment>) {
    this.update(
      this.values.current.map((value) => (value.id === id ? { ...value, ...next } : value)),
    );
  }

  add(items: DraftAttachment[], method: 'picker' | 'drop' | 'paste') {
    const { mimeType, name } = items[0];
    captureAnalytics('attachment_added', {
      method,
      kind: mimeType.startsWith('image/')
        ? 'image'
        : mimeType === 'application/pdf' || /\.pdf$/i.test(name)
          ? 'pdf'
          : 'other',
      count: items.length === 1 ? '1' : items.length <= 5 ? '2-5' : '6+',
    });
    for (const item of items) {
      if (!localPreviewable(item.mimeType, item.name)) continue;
      try {
        const previewUrl = URL.createObjectURL(item.file!);
        this.previews.add(previewUrl);
        this.change(item.id, { previewUrl });
      } catch {}
    }
    void this.send(items);
  }

  private async send(items: DraftAttachment[]) {
    const queued = items.map((item) => {
      const controller = new AbortController();
      this.uploads.add(controller);
      this.change(item.id, { state: 'queued', error: undefined, controller });
      return { ...item, controller };
    });
    this.queue = this.queue.then(async () => {
      for (const { id, file, controller } of queued) {
        const stopped = () => this.closed || controller.signal.aborted;
        if (stopped()) continue;
        this.change(id, { state: 'uploading' });
        try {
          const body = new FormData();
          if (!file) throw new Error('Choose this file again.');
          body.append('file', file);
          const artifact = await api<Artifact>('/api/uploads', {
            method: 'POST',
            body,
            signal: controller.signal,
          });
          if (!stopped()) this.change(id, { artifact, state: 'ready', controller: undefined });
        } catch (cause) {
          if (!stopped())
            this.change(id, {
              state: 'failed',
              error: errorMessage(cause),
              controller: undefined,
            });
        } finally {
          this.uploads.delete(controller);
        }
      }
    });
    await this.queue;
    if (!this.closed) this.settled();
  }

  retry(item: DraftAttachment) {
    if (this.values.current.find((value) => value.id === item.id)?.state !== 'failed') return;
    if (item.artifact && !item.file) void this.renew([item.id]);
    else void this.send([item]);
  }

  async renew(checkIds: string[] = []) {
    if (this.closed || (this.renewal && !checkIds.length)) return;
    const checking = new Set(checkIds);
    const requested = new Map(
      this.values.current.flatMap((item) =>
        item.artifact &&
        (item.state === 'ready' || item.state === 'checking' || checking.has(item.id))
          ? [[item.id, item.artifact.id] as const]
          : [],
      ),
    );
    if (!requested.size) return;
    this.renewal?.abort();
    const controller = new AbortController();
    this.renewal = controller;
    this.update(
      this.values.current.map((value) =>
        checking.has(value.id) ? { ...value, state: 'checking', error: undefined } : value,
      ),
    );
    const current = () => !this.closed && this.renewal === controller;
    const included = (item: DraftAttachment) =>
      requested.get(item.id) === item.artifact?.id &&
      (item.state === 'ready' || item.state === 'checking');
    try {
      const ids = [...new Set(requested.values())];
      const available = new Map<string, Artifact>();
      for (let start = 0; start < ids.length && current(); start += 100) {
        const artifacts = await api<Artifact[]>('/api/uploads/renew', {
          method: 'POST',
          body: JSON.stringify({ ids: ids.slice(start, start + 100) }),
          signal: controller.signal,
        });
        for (const artifact of artifacts) available.set(artifact.id, artifact);
      }
      if (current())
        this.update(
          this.values.current.map((value) => {
            if (!included(value)) return value;
            const artifact = available.get(value.artifact!.id);
            return artifact
              ? { ...value, artifact, state: 'ready', error: undefined }
              : { ...value, state: 'failed', error: 'An attachment is unavailable.' };
          }),
        );
    } catch (cause) {
      if (current())
        this.update(
          this.values.current.map((value) =>
            included(value) && value.state === 'checking'
              ? { ...value, state: 'failed', error: errorMessage(cause) }
              : value,
          ),
        );
    } finally {
      if (this.renewal === controller) this.renewal = null;
    }
  }

  release({ previewUrl }: DraftAttachment) {
    if (previewUrl && this.previews.delete(previewUrl)) URL.revokeObjectURL(previewUrl);
  }

  remove(item: DraftAttachment) {
    item.controller?.abort();
    if (item.controller) this.uploads.delete(item.controller);
    this.release(item);
    this.update(this.values.current.filter((value) => value.id !== item.id));
  }

  close() {
    this.closed = true;
    this.renewal?.abort();
    for (const controller of this.uploads) controller.abort();
    for (const url of this.previews) URL.revokeObjectURL(url);
  }
}

export function AttachmentList({
  attachments,
  files,
}: {
  attachments: DraftAttachment[];
  files: DraftFiles;
}) {
  const drawer = useArtifactDrawer();
  const { setDrafts } = drawer;
  const images = useMemo(
    () =>
      attachments.flatMap((item): ImagePreview[] => {
        const url =
          item.previewUrl ||
          (item.artifact && ownedArtifactUrl(item.artifact.url) ? item.artifact.url : undefined);
        return attachmentKind(item.mimeType, item.name) && url
          ? [
              {
                id: item.id,
                name: item.name,
                size: item.size,
                mimeType: item.mimeType,
                url,
                downloadUrl: item.artifact?.url,
              },
            ]
          : [];
      }),
    [attachments],
  );
  useEffect(() => {
    setDrafts(images);
    return () => setDrafts([]);
  }, [images, setDrafts]);
  return (
    <div className="pending-attachments composer-attachments" aria-label="Message attachments">
      {attachments.map((item) => {
        const preview = images.some((image) => image.id === item.id);
        const uploading = item.state === 'uploading' || item.state === 'queued';
        const status =
          item.state === 'checking'
            ? 'Checking…'
            : item.state === 'uploading'
              ? 'Uploading…'
              : item.state === 'queued'
                ? 'Waiting…'
                : item.state === 'failed'
                  ? item.artifact
                    ? 'Check failed'
                    : 'Upload failed'
                  : item.size < 1024
                    ? `${item.size} B`
                    : fileSize(item.size);
        return (
          <div
            className={`composer-file${item.state === 'failed' ? ' is-failed' : ''}`}
            key={item.id}
          >
            <Tooltip content={`${item.name} · ${item.size.toLocaleString()} bytes`}>
              <button
                type="button"
                className="composer-file-open"
                disabled={!preview}
                aria-label={preview ? `Open ${item.name}` : item.name}
                aria-current={drawer.selectedId === item.id || undefined}
                aria-describedby={`attachment-status-${item.id}`}
                onClick={(event) =>
                  drawer.open(
                    item.id,
                    { element: event.currentTarget, keyboard: event.detail === 0 },
                    'drafts',
                  )
                }
              >
                <FileGlyph name={item.name} mimeType={item.mimeType} />
                <span className="composer-file-name">{item.name}</span>
                <Tooltip content={item.error}>
                  <span
                    className="composer-file-status"
                    id={`attachment-status-${item.id}`}
                    role="status"
                  >
                    {status}
                    {item.error && <span className="sr-only">: {item.error}</span>}
                  </span>
                </Tooltip>
              </button>
            </Tooltip>
            {item.state === 'failed' && (
              <Tooltip content={item.error}>
                <button
                  type="button"
                  className="composer-file-retry"
                  onClick={() => files.retry(item)}
                  aria-label={`Retry ${item.artifact ? 'checking' : 'uploading'} ${item.name}`}
                >
                  Retry
                </button>
              </Tooltip>
            )}
            <Tooltip content={`Remove ${item.name}`}>
              <button
                type="button"
                className="composer-file-remove"
                onClick={() => files.remove(item)}
                aria-label={`Remove ${item.name}`}
              >
                <XIcon size="sm" />
              </button>
            </Tooltip>
            {uploading && (
              <Progress
                render={<span />}
                className={`composer-file-progress${item.state === 'queued' ? ' is-queued' : ''}`}
                aria-label={`${item.state === 'queued' ? 'Waiting to upload' : 'Uploading'} ${item.name}`}
                value={null}
              >
                <span className="composer-file-progress-bar" />
              </Progress>
            )}
          </div>
        );
      })}
    </div>
  );
}
