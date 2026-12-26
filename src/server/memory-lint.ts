import {
  archive,
  areaEntries,
  areas,
  pathOf,
  sameKey,
  type Entry,
  type Tree,
} from './memory-tree.ts';

const staleMs = 60 * 86_400_000;
const rank = (entry: Entry) => (entry.origin === 'stated' ? 2 : 1);
const better = (a: Entry, b: Entry) =>
  rank(a) - rank(b) || a.sources.length - b.sources.length || a.updated.localeCompare(b.updated);

export function repair(tree: Tree, now: Date) {
  const iso = now.toISOString();
  let changes = 0;
  for (const entry of [...tree.entries]) {
    if (entry.expires && entry.expires < iso.slice(0, 10)) archive(tree, entry, 'expired', iso);
    else if (
      entry.origin === 'inferred' &&
      (!entry.fact || entry.fact.kind === 'plan') &&
      entry.sources.length < 2 &&
      now.getTime() - Date.parse(entry.updated) > staleMs
    )
      archive(tree, entry, 'stale', iso);
    else continue;
    changes++;
  }
  for (const target of areas) {
    const group = areaEntries(tree, target);
    const last = new Map<string, Entry>();
    const following = new Map<Entry, Entry>();
    for (const entry of group) {
      const key = sameKey(entry.text);
      if (!key) continue;
      const previous = last.get(key);
      if (previous) following.set(previous, entry);
      last.set(key, entry);
    }
    for (const first of group) {
      for (let second = following.get(first); second;) {
        const next = following.get(second);
        const [keep, drop] = better(first, second) >= 0 ? [first, second] : [second, first];
        keep.sources = [...new Set([...keep.sources, ...drop.sources])].slice(-5);
        keep.quote ??= drop.quote;
        keep.expires =
          keep.expires && drop.expires ? [keep.expires, drop.expires].sort().at(-1) : undefined;
        archive(tree, drop, 'duplicate', iso, pathOf(keep));
        changes++;
        following.delete(drop);
        if (drop === first) break;
        second = next;
      }
    }
  }
  return changes;
}
