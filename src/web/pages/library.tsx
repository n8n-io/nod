import { useEffect, useMemo, useState } from 'react';
import type { Artifact, MessageHistoryPage } from '../../shared/contracts';
import { artifactTypes, type ArtifactType } from '../../shared/attachment-kind';
import { useArtifactDrawer } from '../components/artifact-context';
import { ArtifactWorkspace } from '../components/artifact-workspace';
import { FileGlyph } from '../components/attachment-glyph';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { Button } from '../ui/button';
import { FilterChips } from '../ui/filter-chips';
import { HeartIcon } from '../ui/icons';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { SearchField } from '../ui/search-field';
import { appendItems, historyUrl, libraryPage, type LibraryItem } from './library-items';

const types = artifactTypes.map((value) => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}));

function readFavorites(key: string): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(saved)) return new Set(saved.filter((id) => typeof id === 'string'));
  } catch {}
  return new Set();
}

function LibraryRow({
  item,
  favorite,
  toggle,
}: {
  item: LibraryItem;
  favorite: boolean;
  toggle(): void;
}) {
  const drawer = useArtifactDrawer();
  const format = useDateFormat();
  return (
    <li>
      <div className="artifacts-card">
        <button
          className="artifacts-card-open"
          type="button"
          onClick={(event) =>
            drawer.open(item.file.id, {
              element: event.currentTarget,
              keyboard: event.detail === 0,
            })
          }
        >
          <span className="artifacts-card-glyph" data-type={item.type} aria-hidden="true">
            <FileGlyph name={item.file.name} mimeType={item.file.mimeType} size="md" />
          </span>
          <span className="artifacts-card-details">
            <span className="artifacts-card-title">{item.title}</span>
            <span className="artifacts-card-meta">
              {item.file.version && `Version ${item.file.version.version} · `}
              {formatDateTime(item.createdAt, format)}
            </span>
          </span>
        </button>
        <Button
          className="library-heart"
          variant="ghost"
          square
          aria-label={`Favorite ${item.title}`}
          aria-pressed={favorite}
          onClick={toggle}
        >
          <HeartIcon />
        </Button>
      </div>
    </li>
  );
}

export function Library({ botId }: { botId: string | null }) {
  const key = `nod.library.favorites.${botId ?? 'main'}`;
  const [favorites, setFavorites] = useState(() => readFavorites(key));
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<ArtifactType | null>(null);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [url, setUrl] = useState<string | null>(() => historyUrl(botId));
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [limit, setLimit] = useState(30);
  const files = useMemo(() => items.map((item) => ({ ...item.file, readOnly: true })), [items]);
  const search = query.trim().toLowerCase();
  const shown = items.filter(
    (item) =>
      (!type || item.type === type) &&
      (!onlyFavorites || favorites.has(item.id)) &&
      (!search ||
        item.title.toLowerCase().includes(search) ||
        item.file.name.toLowerCase().includes(search)),
  );
  const canLoad = !!url && (!onlyFavorites || shown.length < favorites.size);
  const loading = canLoad && !error && shown.length < limit;
  useEffect(() => {
    if (!loading || !url) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api<MessageHistoryPage>(url, { signal })
      .then((page) =>
        libraryPage(page, location.origin, async (id) => {
          try {
            return await api<Artifact>(`/api/artifacts/${id}/metadata`, { signal });
          } catch (cause) {
            if (cause instanceof ApiError && cause.status === 404) return null;
            throw cause;
          }
        }),
      )
      .then(({ items: older, next }) => {
        if (signal.aborted) return;
        setItems((current) => appendItems(current, older));
        const nextUrl = next && historyUrl(botId, next);
        setUrl(nextUrl && nextUrl !== url ? nextUrl : null);
      })
      .catch((cause) => {
        if (!signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [loading, url, botId]);
  function toggle(id: string) {
    const updated = new Set(favorites);
    if (updated.has(id)) updated.delete(id);
    else updated.add(id);
    setFavorites(updated);
    try {
      localStorage.setItem(key, JSON.stringify([...updated]));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  return (
    <ArtifactWorkspace
      files={files}
      className="artifacts-workspace"
      readOnly
      fullView
      besideLabel="Show artifacts"
    >
      <div className="artifacts-scroll">
        <div className="library-page" data-analytics-private>
          <SearchField
            type="search"
            value={query}
            placeholder="Search artifacts"
            aria-label="Search artifacts"
            onChange={(event) => setQuery(event.target.value)}
            onClear={() => setQuery('')}
          />
          <div className="library-toolbar">
            <FilterChips
              className="artifacts-types"
              label="Artifact type"
              value={type}
              options={types}
              onValueChange={setType}
            />
            <Button
              className="library-heart"
              variant="ghost"
              square
              aria-pressed={onlyFavorites}
              aria-label="Show favorites only"
              onClick={() => setOnlyFavorites(!onlyFavorites)}
            >
              <HeartIcon />
            </Button>
          </div>
          {storageError && <Notice>Favorites can’t be saved on this device.</Notice>}
          {shown.length > 0 && (
            <ul className="artifacts-grid is-list">
              {shown.map((item) => (
                <LibraryRow
                  key={item.id}
                  item={item}
                  favorite={favorites.has(item.id)}
                  toggle={() => toggle(item.id)}
                />
              ))}
            </ul>
          )}
          {error ? (
            <>
              <Notice>{error}</Notice>
              <Button variant="secondary" onClick={() => setError('')}>
                Retry
              </Button>
            </>
          ) : loading ? (
            <Loading label="Loading artifacts" />
          ) : !shown.length ? (
            <div className="artifacts-empty">
              <p>
                {onlyFavorites && !favorites.size
                  ? 'Tap a heart to save a favorite.'
                  : search || type || onlyFavorites
                    ? 'No matching items.'
                    : 'Artifacts shared in this chat will appear here.'}
              </p>
            </div>
          ) : (
            canLoad && (
              <Button variant="secondary" onClick={() => setLimit(shown.length + 30)}>
                Show older artifacts
              </Button>
            )
          )}
        </div>
      </div>
    </ArtifactWorkspace>
  );
}
