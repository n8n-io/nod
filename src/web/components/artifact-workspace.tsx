import { useEffect, useCallback, useState, useMemo, useRef, type ReactNode } from 'react';
import { analyticsForCurrentSession } from '../lib/analytics';
import { errorMessage } from '../lib/api';
import { ownedArtifactUrl } from '../lib/attachment-url';
import { ArtifactDrawerContext } from './artifact-context';
import { lazyPart } from './lazy-part';
import type { Artifact } from '../../shared/contracts';
import type { AttachmentTrigger, ImagePreview } from './attachment-images';
import type { SavedFile } from './artifact-viewer';

const ArtifactOpening = lazyPart('the file preview', () =>
  import('./artifact-opening').then((m) => m.ArtifactOpening),
);

function restoreAttachmentFocus(trigger: AttachmentTrigger | null) {
  if (!trigger?.element.isConnected) return;
  const { element, keyboard } = trigger;
  const options = { preventScroll: true, focusVisible: keyboard };
  element.focus(options);
  if (!keyboard) {
    element.dataset.attachmentPointerFocus = '';
    const controller = new AbortController();
    const reset = () => {
      delete element.dataset.attachmentPointerFocus;
      controller.abort();
    };
    for (const event of ['blur', 'keydown', 'pointerdown'])
      element.addEventListener(event, reset, { once: true, signal: controller.signal });
  }
}

export function ArtifactWorkspace({
  files,
  className,
  children,
  aside,
  fullView,
  besideLabel,
  onArtifactSaved,
}: {
  files: ImagePreview[];
  fullView?: boolean;
  besideLabel?: string;
  className: string;
  children: ReactNode;
  aside?: ReactNode;
  onArtifactSaved?(previousId: string, artifact: Artifact): void;
}) {
  const [state, setState] = useState<{ id: string; source?: 'drafts' } | null>(null);
  const [drafts, setDrafts] = useState<ImagePreview[]>([]);
  const [saved, setSaved] = useState<SavedFile[]>([]);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const [viewer, setViewer] = useState<typeof import('./artifact-viewer')>();
  const viewerRef = useRef(viewer);
  viewerRef.current = viewer;
  const trigger = useRef<AttachmentTrigger | null>(null);
  const openedFrom = useRef<Element | null>(null);
  const baseItems = state?.source === 'drafts' ? drafts : files;
  const items = useMemo(
    () => viewer?.withSavedFiles(baseItems, saved, state?.source) ?? baseItems,
    [viewer, baseItems, saved, state?.source],
  );
  const handleSaved = useCallback(
    (previousId: string, artifact: Artifact) => {
      onArtifactSaved?.(previousId, artifact);
      setSaved((previous) =>
        viewerRef.current!.saveFile(previous, previousId, artifact, state?.source),
      );
      setState((open) => (open?.id === previousId ? { ...open, id: artifact.id } : open));
    },
    [onArtifactSaved, state?.source],
  );
  const retained = useRef<ImagePreview | null>(null);
  const current = state ? items.find((item) => item.id === state.id) : undefined;
  const [failure, setFailure] = useState('');
  const opening = Boolean(current) && !viewer;
  useEffect(() => {
    if (!opening) return;
    let active = true;
    void import('./artifact-viewer')
      .then((module) => {
        if (!active) return;
        if (openedFrom.current === document.activeElement)
          (openedFrom.current as HTMLElement | null)?.blur();
        setViewer(module);
      })
      .catch((cause) => {
        if (active) setFailure(`Nod could not load the file preview. ${errorMessage(cause)}`);
      });
    return () => {
      active = false;
    };
  }, [opening]);
  if (current && viewer) retained.current = current;
  const displayed =
    current ?? (retained.current && items.find((item) => item.id === retained.current!.id));
  const open = useCallback((id: string, from?: AttachmentTrigger, source?: 'drafts') => {
    trigger.current = from ?? null;
    openedFrom.current = document.activeElement;
    setState({ id: viewerRef.current?.latestFile(savedRef.current, id, source) ?? id, source });
  }, []);
  const close = useCallback(() => {
    setState(null);
    setFailure('');
    restoreAttachmentFocus(trigger.current);
  }, []);
  const value = useMemo(
    () => ({ selectedId: current?.id ?? null, open, setDrafts }),
    [current?.id, open],
  );
  return (
    <ArtifactDrawerContext.Provider value={value}>
      <div
        className={className}
        onKeyDown={(event) => {
          if (!opening || event.defaultPrevented || event.key !== 'Escape') return;
          event.preventDefault();
          close();
        }}
        onClick={(event) => {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          const link = event.target.closest<HTMLAnchorElement>('a[download]');
          const url = link?.getAttribute('href');
          if (!link || !url || !ownedArtifactUrl(url)) return;
          const file = [...items, ...files, ...drafts].find(
            (item) => item.url === url || item.downloadUrl === url,
          );
          if (!file) return;
          const capture = analyticsForCurrentSession();
          const location = link.closest('.artifact-drawer') ? 'drawer' : 'message';
          void import('../lib/attachment-kind')
            .then(({ attachmentKind }) =>
              capture('artifact_action', {
                kind: attachmentKind(file.mimeType ?? '', file.name) ?? 'file',
                location,
                action: 'download_requested',
              }),
            )
            .catch(() => {});
        }}
      >
        {children}
        {opening && <ArtifactOpening item={current!} failure={failure} onClose={close} />}
        {viewer && displayed && (
          <viewer.ArtifactDrawer
            visible={Boolean(current)}
            fullView={fullView}
            besideLabel={besideLabel}
            items={items}
            current={displayed}
            onSelect={(id) => setState({ id, source: state?.source })}
            onClose={close}
            onSaved={state?.source === 'drafts' ? undefined : handleSaved}
          />
        )}
        {!current && aside}
      </div>
    </ArtifactDrawerContext.Provider>
  );
}
