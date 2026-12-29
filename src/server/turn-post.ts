import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { PoolClient } from 'pg';
import type { PreviewImage } from '../ports/link-preview.ts';
import type { Artifact } from '../shared/contracts.ts';
import { fileBytes } from '../shared/files.ts';
import {
  mapFrame,
  pictureAlt,
  pictureSlots,
  presentationText,
  type Presentation,
  withPictures,
} from '../shared/presentation.ts';
import { replyFileReferences } from './artifacts.ts';
import { refresh } from './events.ts';
import { logFailure } from './failure-log.ts';
import { afterRollback } from './transaction.ts';
import { insertAssistantMessage, type TurnRef } from './turn-records.ts';
import type { TurnRun } from './turn-run.ts';
import { withTurnLock } from './turn-state.ts';

async function cardPictures(
  presentation: Presentation | undefined,
  fetchImage: ((url: string, signal: AbortSignal) => Promise<PreviewImage | null>) | undefined,
  signal: AbortSignal,
): Promise<Array<PreviewImage | null>> {
  if (!fetchImage) return [];
  const wanted = pictureSlots(presentation);
  if (!wanted.some(Boolean)) return [];
  const deadline = new Promise<null>((resolve) => setTimeout(resolve, 5000, null).unref());
  const stop = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const fetched = await Promise.all(
    wanted.map((want) =>
      want ? Promise.race([fetchImage(want.url, stop).catch(() => null), deadline]) : null,
    ),
  );
  const keys = fetched.map((picture) =>
    picture ? createHash('sha256').update(picture.bytes).digest('hex') : '',
  );
  const repeated = (key: string) => keys.filter((other) => other === key).length > 1;
  return fetched.map((picture, index) =>
    picture && !(wanted[index]?.fallback && repeated(keys[index]!)) ? picture : null,
  );
}

async function cardMap(
  presentation: Presentation | undefined,
  fetchTile:
    | ((zoom: number, x: number, y: number, signal: AbortSignal) => Promise<PreviewImage | null>)
    | undefined,
  signal: AbortSignal,
) {
  if (presentation?.type !== 'items' || !fetchTile || presentation.items.length < 2) return null;
  const locations = presentation.items.map((item) => item.location);
  if (!locations.every((location) => location)) return null;
  const frame = mapFrame(locations as Array<NonNullable<(typeof locations)[number]>>);
  if (!frame) return null;
  const deadline = new Promise<null>((resolve) => setTimeout(resolve, 5000, null).unref());
  const stop = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const tiles = await Promise.all(
    Array.from({ length: frame.columns * frame.rows }, (_, index) =>
      Promise.race([
        fetchTile(
          frame.zoom,
          frame.x + (index % frame.columns),
          frame.y + Math.floor(index / frame.columns),
          stop,
        ).catch(() => null),
        deadline,
      ]),
    ),
  );
  return tiles.every((tile) => tile) ? { frame, tiles: tiles as PreviewImage[] } : null;
}

export function createTurnPost(run: TurnRun) {
  const {
    dependencies,
    ref,
    turnId,
    threadId,
    signal,
    artifacts,
    current,
    ensureCurrent,
    published,
    replies,
    plainReplies,
  } = run;
  const fetchPresentationAssets = async (presentation?: Presentation) => {
    const [pictures, map] = await Promise.all([
      cardPictures(presentation, dependencies.cardImage, signal),
      cardMap(presentation, dependencies.mapTile, signal),
    ]);
    return { pictures, map };
  };
  const storePresentationAssets = async (
    client: PoolClient,
    presentation: Presentation | undefined,
    assets: Awaited<ReturnType<typeof fetchPresentationAssets>>,
    cleanup: Array<() => Promise<void>>,
  ) => {
    if (!presentation) return undefined;
    const stored = [];
    for (const [index, picture] of assets.pictures.entries()) {
      if (!picture) {
        stored.push(null);
        continue;
      }
      const alt = pictureAlt(presentation, index);
      const artifact = await artifacts.storeArtifact(
        Buffer.from(picture.bytes),
        `${alt}.${picture.mimeType.split('/')[1]}`,
        picture.mimeType,
        threadId,
        client,
        (remove) => cleanup.push(remove),
      );
      stored.push({ artifactId: artifact.id, alt });
    }
    let next = withPictures(presentation, stored);
    if (next.type === 'items') {
      const { map: _map, ...card } = next;
      const tiles = [];
      for (const [index, tile] of (assets.map?.tiles ?? []).entries()) {
        const storedTile = await artifacts.storeArtifact(
          Buffer.from(tile.bytes),
          `map-tile-${index + 1}.${tile.mimeType.split('/')[1]}`,
          tile.mimeType,
          threadId,
          client,
          (remove) => cleanup.push(remove),
        );
        tiles.push({ artifactId: storedTile.id, alt: 'Map tile' });
      }
      next = {
        ...card,
        ...(assets.map && {
          map: {
            zoom: assets.map.frame.zoom,
            x: assets.map.frame.x,
            y: assets.map.frame.y,
            columns: assets.map.frame.columns,
            tiles,
          },
        }),
      };
    }
    return next;
  };
  const post = async (
    text: string,
    attachments: Artifact[] = [],
    streamId?: string,
    replyToMessageId?: string | null,
    presentation?: Presentation,
    handoff = false,
  ) => {
    const source = text;
    const postedFor = run.sourceMessageId;
    let plain = !attachments.length && !presentation;
    const created = new Map<string, Artifact>();
    const cleanup: Array<() => Promise<void>> = [];
    let rolledBack = false;
    let posted: string | undefined;
    const assets = await fetchPresentationAssets(presentation);
    const references = replyFileReferences(text);
    const stagedFiles = new Map<
      string,
      { bytes: Buffer; resolved: ReturnType<typeof artifacts.resolvePublication> }
    >();
    const skippedPaths = new Set<string>();
    for (const reference of references) {
      const path = posix.resolve(`/workspace/${threadId}`, reference.path);
      if (published.has(path) || stagedFiles.has(path) || skippedPaths.has(path)) continue;
      const read = dependencies.readArtifact;
      if (!read) throw new Error('Workspace file delivery is unavailable.');
      await ensureCurrent();
      try {
        const resolved = artifacts.resolvePublication(threadId, path);
        const bytes = Buffer.from(
          await read(threadId, resolved.relativePath, fileBytes, 'publication'),
        );
        stagedFiles.set(path, { bytes, resolved });
      } catch (error) {
        if (signal.aborted) throw error;
        skippedPaths.add(path);
        logFailure('reply_file_skipped', error, { threadId, turnId });
      }
    }
    try {
      const id = await current(async (client) => {
        afterRollback(client, () => {
          rolledBack = true;
        });
        presentation = await storePresentationAssets(client, presentation, assets, cleanup);
        const files = new Map(attachments.map((file) => [file.id, file]));
        const replacements: Array<{ start: number; end: number; artifact: Artifact }> = [];
        for (const reference of references) {
          const path = posix.resolve(`/workspace/${threadId}`, reference.path);
          if (skippedPaths.has(path)) continue;
          let artifact = created.get(path) ?? published.get(path);
          if (!artifact) {
            const staged = stagedFiles.get(path);
            if (!staged) continue;
            await client.query('SAVEPOINT reply_file');
            try {
              const plan = await artifacts.planArtifact(
                threadId,
                staged.resolved,
                staged.bytes,
                client,
              );
              artifact =
                plan.existing ??
                (await artifacts.storeArtifact(
                  staged.bytes,
                  staged.resolved.fileName,
                  staged.resolved.mimeType,
                  threadId,
                  client,
                  (remove) => cleanup.push(remove),
                  false,
                  plan.version,
                ));
              await client.query('RELEASE SAVEPOINT reply_file');
            } catch (error) {
              if (signal.aborted) throw error;
              await client.query('ROLLBACK TO SAVEPOINT reply_file');
              await client.query('RELEASE SAVEPOINT reply_file');
              logFailure('reply_file_skipped', error, { threadId, turnId });
              continue;
            }
            created.set(path, artifact);
          }
          files.set(artifact.id, artifact);
          replacements.push({ ...reference, artifact });
        }
        if (files.size) plain = false;
        for (const { start, end, artifact } of replacements.reverse()) {
          const label = artifact.name.replace(/([\\`*_<>\[\]])/g, '\\$1');
          text = `${text.slice(0, start)}[${label}](${artifact.url})${text.slice(end)}`;
        }
        signal.throwIfAborted();
        return insertAssistantMessage(
          client,
          ref,
          text,
          [...files.values()],
          streamId,
          replyToMessageId,
          presentation,
          undefined,
          dependencies.analytics,
        );
      });
      const spoken = presentation && !text.trim() ? presentationText(presentation) : text;
      run.replyCommitted ||= Boolean(
        text.trim() || attachments.length || created.size || presentation,
      );
      if (spoken.trim()) replies.push({ id, text: spoken, source });
      if (plain && spoken.trim())
        plainReplies.push({ id, text: spoken, sourceMessageId: postedFor, handoff });
      posted = id;
    } catch (error) {
      if (rolledBack) await Promise.allSettled(cleanup.map((remove) => remove()));
      throw error;
    }
    for (const [path, artifact] of created) published.set(path, artifact);
    refresh();
    return posted!;
  };
  return { fetchPresentationAssets, storePresentationAssets, post };
}

export async function reply(
  turn: TurnRef,
  text: string,
  attachments: Artifact[] = [],
  streamId?: string,
  replyToMessageId?: string,
  presentation?: Presentation,
) {
  await withTurnLock(turn.turnId, (client) =>
    insertAssistantMessage(
      client,
      turn,
      text,
      attachments,
      streamId,
      replyToMessageId,
      presentation,
    ),
  );
  refresh();
}
