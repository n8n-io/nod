import { useEffect, useRef, useState, type ComponentProps } from 'react';
import type { ArtifactEntry, ArtifactVersion } from '../../shared/contracts';
import { useArtifactDrawer } from '../components/artifact-context';
import { ArtifactWorkspace } from '../components/artifact-drawer';
import { DataThumbnail } from '../components/attachment-card';
import type { ImagePreview } from '../components/attachment-images';
import { FileText, Trash2 } from '../components/icons';
import { PageTitle } from '../components/page-title';
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Loading,
  Notice,
  SearchField,
} from '../components/ui';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage } from '../lib/api';
import { attachmentKind } from '../lib/attachment-kind';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { navigate } from '../lib/navigation';
import './artifacts.css';

type ThumbnailKind = ComponentProps<typeof DataThumbnail>['kind'];

interface ArtifactList {
  artifacts: ArtifactEntry[];
  next?: string;
}

function ArtifactCards({
  artifacts,
  onVersions,
  onDelete,
}: {
  artifacts: ArtifactEntry[];
  onVersions(entry: ArtifactEntry, versions: ArtifactVersion[]): void;
  onDelete(entry: ArtifactEntry): void;
}) {
  const drawer = useArtifactDrawer();
  const format = useDateFormat();
  const [failed, setFailed] = useState<string | null>(null);
  const opening = useRef(0);
  const open = async (entry: ArtifactEntry) => {
    const request = ++opening.current;
    setFailed(null);
    try {
      const { versions } = await api<{ versions: ArtifactVersion[] }>(
        `/api/artifacts/${entry.id}/versions`,
      );
      if (request !== opening.current) return;
      if (!versions.length) throw new Error('The artifact has no versions.');
      onVersions(entry, versions);
      drawer.open(versions[0].artifact.id);
    } catch {
      if (request === opening.current) setFailed(entry.id);
    }
  };
  return (
    <ul className="artifacts-grid">
      {artifacts.map((entry) => {
        const kind = attachmentKind(entry.artifact.mimeType, entry.artifact.name);
        return (
          <li key={entry.id}>
            <div className="artifacts-card">
              <button
                type="button"
                className="artifacts-card-open"
                onClick={() => void open(entry)}
              >
                {kind ? (
                  <DataThumbnail item={entry.artifact} kind={kind as ThumbnailKind} wide />
                ) : (
                  <span className="artifacts-card-blank" aria-hidden="true">
                    <FileText size={32} />
                  </span>
                )}
                <span className="artifacts-card-details">
                  <span className="artifacts-card-title">{entry.title}</span>
                  <span className="artifacts-card-meta">
                    Version {entry.version} ·{' '}
                    <time dateTime={entry.createdAt}>
                      {formatDateTime(entry.createdAt, format)}
                    </time>
                  </span>
                </span>
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="artifacts-card-delete"
                aria-label={`Delete ${entry.title}`}
                title="Delete"
                onClick={() => onDelete(entry)}
              >
                <Trash2 size={15} />
              </Button>
            </div>
            {failed === entry.id && <Notice>This artifact could not be opened. Try again.</Notice>}
          </li>
        );
      })}
    </ul>
  );
}

export function Artifacts() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const filter = search ? `q=${encodeURIComponent(search)}` : '';
  const { data, error, refresh } = usePageData<ArtifactList>(
    `/api/artifacts${filter && `?${filter}`}`,
  );
  const [more, setMore] = useState<{
    filter: string;
    artifacts: ArtifactEntry[];
    next?: string;
  } | null>(null);
  const current = useRef(filter);
  const removed = useRef(new Set<string>());
  current.current = filter;
  const loaded = more?.filter === filter ? more : null;
  const older = loaded?.artifacts ?? [];
  const next = loaded ? loaded.next : data?.next;
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const [opened, setOpened] = useState<{
    entry: ArtifactEntry;
    versions: ArtifactVersion[];
  } | null>(null);
  const [deleting, setDeleting] = useState<ArtifactEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    setDeleteError('');
    try {
      await api(`/api/artifacts/${deleting.id}`, { method: 'DELETE' });
      removed.current.add(deleting.id);
      if (opened?.entry.id === deleting.id) setOpened(null);
      setMore((value) =>
        value
          ? { ...value, artifacts: value.artifacts.filter((entry) => entry.id !== deleting.id) }
          : value,
      );
      setDeleting(null);
      await refresh();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const attached = () => navigate('/');
    window.addEventListener('nod:attach-artifact', attached);
    return () => window.removeEventListener('nod:attach-artifact', attached);
  }, []);
  const files: ImagePreview[] = (opened?.versions ?? []).map(({ version, artifact }) => ({
    id: artifact.id,
    url: artifact.url,
    name: `${opened!.entry.title} (version ${version})${/\.(?:n8n\.json|tar\.gz|[a-z0-9]{1,10})$/i.exec(artifact.name)?.[0] ?? ''}`,
    size: artifact.size,
    mimeType: artifact.mimeType,
    version: artifact.version,
  }));
  const shown = [
    ...(data?.artifacts ?? []),
    ...older.filter((entry) => !data?.artifacts.some((item) => item.id === entry.id)),
  ];
  const loadOlder = async () => {
    if (!next) return;
    setLoadingOlder(true);
    setOlderFailed(false);
    try {
      const result = await api<ArtifactList>(
        `/api/artifacts?before=${encodeURIComponent(next)}${filter && `&${filter}`}`,
      );
      if (current.current !== filter) return;
      setMore({
        filter,
        artifacts: [...older, ...result.artifacts].filter(
          (entry) => !removed.current.has(entry.id),
        ),
        next: result.next,
      });
    } catch {
      if (current.current === filter) setOlderFailed(true);
    } finally {
      setLoadingOlder(false);
    }
  };
  return (
    <ArtifactWorkspace files={files} className="artifacts-workspace">
      <div className="artifacts-scroll">
        <div className="content-page secondary-page artifacts-page">
          <header className="page-heading secondary-heading">
            <PageTitle path="/artifacts" />
          </header>
          <SearchField
            className="artifacts-search"
            type="search"
            value={query}
            placeholder="Search"
            aria-label="Search artifacts by title"
            onChange={(event) => setQuery(event.target.value)}
          />
          <div data-analytics-private>
            {error ? (
              <>
                <Notice>Your artifacts could not be loaded.</Notice>
                <Button variant="outline" onClick={() => void refresh()}>
                  Try again
                </Button>
              </>
            ) : !data ? (
              <div role="status">
                <Loading label="Loading artifacts" />
              </div>
            ) : !shown.length && search ? (
              <p className="artifacts-no-results">No artifacts match “{search}”.</p>
            ) : !shown.length ? (
              <section className="artifacts-empty" aria-labelledby="artifacts-empty-title">
                <span className="artifacts-empty-icon" aria-hidden="true">
                  <FileText size={32} />
                </span>
                <h2 id="artifacts-empty-title">No artifacts yet</h2>
                <p>
                  Ask Nod for a specification, a runbook, a weekly update or meeting notes as a
                  page. Each one is kept here, with every version.
                </p>
              </section>
            ) : (
              <>
                <ArtifactCards
                  artifacts={shown}
                  onVersions={(entry, versions) => setOpened({ entry, versions })}
                  onDelete={(entry) => {
                    setDeleteError('');
                    setDeleting(entry);
                  }}
                />
                {olderFailed && <Notice>Older artifacts could not be loaded.</Notice>}
                {next && (
                  <Button
                    variant="outline"
                    disabled={loadingOlder}
                    onClick={() => void loadOlder()}
                  >
                    Show older artifacts
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting(null);
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Delete {deleting?.title}?</DialogTitle>
          <p className="field-hint">
            Every version is deleted and the artifact is removed from the chat it was made in. This
            cannot be undone.
          </p>
          {deleteError && <Notice>{deleteError}</Notice>}
          <div className="dialog-actions">
            <Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </ArtifactWorkspace>
  );
}
