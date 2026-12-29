import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { FileActions, fileDrag, prepareFile } from './file-actions';
import type { Artifact } from '../../shared/contracts';
import { messageFiles } from './message-files';
import { attachmentKind, fileSize, fileType } from '../lib/attachment-kind';
import { FileGlyph } from './attachment-glyph';
import { DataThumbnail, thumbnailKinds, type DataKind } from './data-thumbnail';
import { AudioPlayer } from './media-players';
import { SharedMessageCard } from './shared-message-card';
import { useArtifactDrawer } from './artifact-context';
import { observeAnalyticsView } from '../lib/analytics-views';
import { ImageGallery, type AttachmentTrigger, type ImagePreview } from './attachment-images';
import type { loadPreviewPdf, PreviewPdfDocument, PreviewPdfLoading } from './attachment-pdf';
import './attachment-styles';

type LoadPdf = typeof loadPreviewPdf;
const defaultLoadPdf: LoadPdf = async (...args) =>
  (await import('./attachment-pdf')).loadPreviewPdf(...args);
const LazyPdfPage = lazy(async () => ({ default: (await import('./attachment-pdf')).PdfPage }));

function CardDetails({ name, mimeType, meta }: { name: string; mimeType: string; meta: string }) {
  return (
    <span className="attachment-card-details">
      <FileGlyph name={name} mimeType={mimeType} size="lg" className="attachment-card-glyph" />
      <span className="attachment-card-text">
        <span className="attachment-card-name">{name}</span>
        <span className="attachment-card-meta">{meta}</span>
      </span>
    </span>
  );
}

function PdfThumbnail({
  url,
  loadDocument,
  onPages,
  onThumbnail,
}: {
  url: string;
  loadDocument: LoadPdf;
  onPages(count: number): void;
  onThumbnail(available: boolean): void;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const task = useRef<PreviewPdfLoading | undefined>(undefined);
  const [width, setWidth] = useState(0);
  const [document, setDocument] = useState<PreviewPdfDocument | null>(null);
  const hide = useRef(() => onThumbnail(false)).current;
  const release = useRef(() => {
    void task.current?.destroy().catch(() => {});
    task.current = undefined;
  }).current;
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    const show = () => setWidth(target.clientWidth > 32 ? target.clientWidth - 32 : 288);
    if (typeof IntersectionObserver === 'undefined') {
      show();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        show();
      },
      { rootMargin: '200px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!width) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const loading = await loadDocument(url, controller.signal);
        if (controller.signal.aborted) {
          void loading.promise.catch(() => {});
          await loading.destroy();
          return;
        }
        task.current = loading;
        const pdf = await loading.promise;
        if (controller.signal.aborted) return;
        onPages(pdf.numPages);
        setDocument(pdf);
      } catch {
        if (!controller.signal.aborted) hide();
      }
    })();
    return () => {
      controller.abort();
      release();
    };
  }, [width, url, loadDocument, onPages, hide, release]);
  return (
    <span className="attachment-card-preview" ref={element} aria-hidden="true">
      {document && (
        <Suspense fallback={null}>
          <LazyPdfPage
            document={document}
            number={1}
            width={width + 24}
            onError={hide}
            onRendered={release}
          />
        </Suspense>
      )}
    </span>
  );
}

function DocumentCard({
  item,
  selected,
  onOpen,
  loadDocument,
}: {
  item: ImagePreview;
  selected: boolean;
  onOpen(trigger: AttachmentTrigger): void;
  loadDocument: LoadPdf;
}) {
  const mimeType = item.mimeType ?? '';
  const kind = attachmentKind(mimeType, item.name);
  const [pages, setPages] = useState<number | null>(null);
  const [thumbnail, setThumbnail] = useState(kind === 'pdf');
  const dataThumbnail = thumbnailKinds.has(kind ?? '');
  const wide = Boolean(item.version) && kind === 'html';
  const meta = [
    wide ? 'Page' : fileType(item.name),
    item.version && (wide || item.version.version > 1) ? `Version ${item.version.version}` : '',
    pages ? `${pages} ${pages === 1 ? 'page' : 'pages'}` : '',
    fileSize(item.size),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      draggable
      onDragStart={(event) => fileDrag(event, item)}
      onPointerEnter={() => prepareFile(item)}
      className={`attachment-card is-${kind ?? 'file'}${wide ? ' is-page' : ''}${thumbnail || dataThumbnail ? ' has-preview' : ''}`}
    >
      {thumbnail && (
        <PdfThumbnail
          url={item.url}
          loadDocument={loadDocument}
          onPages={setPages}
          onThumbnail={setThumbnail}
        />
      )}
      {dataThumbnail && <DataThumbnail item={item} kind={kind as DataKind} wide={wide} />}
      <button
        type="button"
        className="attachment-card-open"
        aria-current={selected || undefined}
        onClick={(event) => onOpen({ element: event.currentTarget, keyboard: event.detail === 0 })}
      >
        <CardDetails
          name={wide ? (item.version?.title ?? item.name) : item.name}
          mimeType={mimeType}
          meta={meta}
        />
      </button>
      <FileActions item={item} />
    </div>
  );
}

export function MessageAttachments({
  attachments,
  loadDocument = defaultLoadPdf,
}: {
  attachments: Artifact[];
  loadDocument?: LoadPdf;
}) {
  const drawer = useArtifactDrawer();
  const container = useRef<HTMLDivElement>(null);
  const visual: ImagePreview[] = [];
  const rest: ImagePreview[] = [];
  for (const file of messageFiles(attachments)) {
    const kind = attachmentKind(file.mimeType ?? '', file.name);
    if (kind === 'image' || kind === 'video' || kind === 'sticker') visual.push(file);
    else rest.push(file);
  }
  const exposure = JSON.stringify(
    [...visual.slice(0, 4), ...rest].map((item) => [item.id, item.mimeType, item.name]),
  );
  useEffect(() => {
    if (!container.current) return;
    const elements = [
      ...container.current.querySelectorAll<HTMLElement>('.attachment-image-item'),
      ...container.current.querySelectorAll<HTMLElement>('.attachment-cards > *'),
    ];
    const files = JSON.parse(exposure) as [string, string | undefined, string][];
    const stop = files.flatMap(([id, mimeType, name], index) =>
      elements[index]
        ? [
            observeAnalyticsView(elements[index], `${id}:message`, 'artifact_viewed', {
              kind: attachmentKind(mimeType ?? '', name) ?? 'file',
              location: 'message',
            }),
          ]
        : [],
    );
    return () => stop.forEach((release) => release());
  }, [exposure]);
  const selected = [...visual, ...rest].some((item) => item.id === drawer.selectedId)
    ? drawer.selectedId
    : null;
  useEffect(() => {
    if (!selected) return;
    container.current?.querySelector('[aria-current="true"]')?.scrollIntoView({
      block: 'nearest',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
  }, [selected]);
  if (!visual.length && !rest.length) return null;
  return (
    <div className="message-attachments" ref={container}>
      {visual.length > 0 && <ImageGallery images={visual} />}
      {rest.length > 0 && (
        <div className="attachment-cards">
          {rest.map((item) =>
            item.source === 'location' ||
            item.name === 'location.json' ||
            item.source === 'contact' ||
            /\.vcf$/i.test(item.name) ? (
              <SharedMessageCard
                key={item.id}
                item={item}
                selected={drawer.selectedId === item.id}
              />
            ) : attachmentKind(item.mimeType ?? '', item.name) === 'audio' ? (
              <AudioPlayer key={item.id} item={item} selected={drawer.selectedId === item.id} />
            ) : (
              <DocumentCard
                key={item.id}
                item={item}
                selected={drawer.selectedId === item.id}
                loadDocument={loadDocument}
                onOpen={(trigger) => drawer.open(item.id, trigger)}
              />
            ),
          )}
        </div>
      )}
    </div>
  );
}
