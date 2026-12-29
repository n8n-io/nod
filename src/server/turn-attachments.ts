import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { RuntimeContext } from '../ports/agent.ts';
import { answerChoicesSchema, questionWithChoices } from '../shared/answer-choices.ts';
import type { Artifact } from '../shared/contracts.ts';
import { presentationSchema, presentationText } from '../shared/presentation.ts';
import { ownerId } from './config.ts';
import { pool } from './db.ts';
import { refresh } from './events.ts';
import { logFailure } from './failure-log.ts';
import { inlineAppResult, noMailCheck } from './integration-result.ts';
import type { StoredAttachment } from './turn-context.ts';
import { insertAssistantMessage, rasterTypes } from './turn-records.ts';
import type { TurnRun } from './turn-run.ts';

export function stagedUploadName(id: string, fileName: string): string {
  const rawBase = basename(Buffer.from(fileName, 'utf8').toString('utf8').replace(/\\/g, '/'))
    .replace(/\0/g, '')
    .trim();
  const safeBase = !rawBase || rawBase === '.' || rawBase === '..' ? 'file' : rawBase;
  const dot = safeBase.lastIndexOf('.');
  const candidateExt = dot > 0 ? safeBase.slice(dot) : '';
  const ext = candidateExt && Buffer.byteLength(candidateExt) <= 32 ? candidateExt : '';
  const stem = ext ? safeBase.slice(0, dot) : safeBase;
  const budget = Math.max(16, 200 - Buffer.byteLength(ext));
  let trimmed = '';
  let used = 0;
  for (const ch of stem) {
    const size = Buffer.byteLength(ch);
    if (used + size > budget) break;
    trimmed += ch;
    used += size;
  }
  return `${id}-${trimmed || 'file'}${ext}`;
}

export function createTurnStaging(
  run: TurnRun,
  workspacePath: string,
  workspaceReference: (path: string) => string,
) {
  const { dependencies, turnId, threadId, signal, artifacts } = run;
  const stage = async (
    id: string,
    fileName: string,
    bytes: Uint8Array,
    operation?: AbortSignal,
  ) => {
    operation?.throwIfAborted();
    const name = stagedUploadName(id, fileName);
    if (dependencies.writeArtifact)
      await dependencies.writeArtifact(threadId, name, bytes, operation);
    else
      await writeFile(join(workspacePath, name), bytes, {
        mode: 0o644,
        flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
        signal: operation,
      });
    operation?.throwIfAborted();
    return name;
  };
  const inline = async (action: string, result: unknown, operation = signal, nested = false) => {
    operation.throwIfAborted();
    const value = await inlineAppResult(
      result,
      async (text) => {
        if (dependencies.workspaceAvailable?.() === false)
          throw new Error('Nod’s workspace is unavailable right now');
        return workspaceReference(
          await stage(
            randomUUID(),
            `${action.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}.json`,
            Buffer.from(text),
            operation,
          ),
        );
      },
      dependencies.mailCheck ?? noMailCheck,
      operation,
      nested,
    );
    operation.throwIfAborted();
    return value;
  };
  const stagedFiles = new Map<string, string>();
  const stageUploads = async (
    items: StoredAttachment[],
    inputAttachments: StoredAttachment[] = [],
  ) => {
    const ids = items.map((item) => String(item?.id ?? '')).filter(Boolean);
    const uploads = ids.length
      ? (
          await pool.query(
            'SELECT id,name,mime_type,artifact_group_id,artifact_version FROM artifacts WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND deleting_at IS NULL',
            [ownerId, ids],
          )
        ).rows
      : [];
    const staged: RuntimeContext['attachments'] = [];
    for (const upload of uploads) {
      const name = await stage(
        upload.id,
        upload.name,
        await artifacts.readArtifact(upload.id),
        signal,
      ).catch((error: unknown) => {
        if (signal.aborted || dependencies.workspaceAvailable?.() !== false) throw error;
        logFailure('attachment_staging_skipped', error, { threadId, turnId });
      });
      if (name) stagedFiles.set(upload.id, name);
      const source = items.find((item) => item.id === upload.id)?.source;
      staged.push({
        id: upload.id,
        input: inputAttachments.some((file) => file.id === upload.id),
        path: join(workspacePath, name ?? `${upload.id}-${basename(upload.name)}`),
        mimeType: upload.mime_type,
        ...(name ? { workspaceFile: `/workspace/${threadId}/${name}` } : {}),
        ...(source ? { source } : {}),
        ...(upload.artifact_group_id
          ? { version: { id: upload.artifact_group_id, version: upload.artifact_version } }
          : {}),
      });
    }
    return staged;
  };
  const describe = ({
    attachments,
    presentation,
    answerChoices,
    ...row
  }: Record<string, any>): any => {
    const visual =
      row.role === 'assistant' ? presentationSchema.safeParse(presentation) : undefined;
    if (visual?.success)
      row.text = [row.text, presentationText(visual.data)].filter(Boolean).join('\n\n');
    const choices =
      row.role === 'assistant' ? answerChoicesSchema.safeParse(answerChoices) : undefined;
    if (choices?.success) row.text = questionWithChoices(row.text, choices.data);
    const files = (Array.isArray(attachments) ? attachments : []) as StoredAttachment[];
    return files.length
      ? {
          ...row,
          attachments: files.map((file) => ({
            name: String(file?.name ?? ''),
            mimeType: String(file?.mimeType ?? ''),
            ...(file.source ? { source: file.source } : {}),
            ...(file?.id && stagedFiles.has(file.id)
              ? { workspaceFile: workspaceReference(stagedFiles.get(file.id)!) }
              : {}),
          })),
        }
      : row;
  };
  return { stage, inline, stageUploads, describe };
}

export function createTurnAttachments(
  run: TurnRun,
  stage: ReturnType<typeof createTurnStaging>['stage'],
  workspaceReference: (path: string) => string,
) {
  const { turn, dependencies, ref, threadId, signal, artifacts, current, ensureCurrent } = run;
  const { filed, shared } = run;
  const readAttachment = async (
    file: { id: string; mimeType: string },
    maxBytes: number,
    requestSignal: AbortSignal,
    kind = 'image/',
  ) => {
    const operation = AbortSignal.any([signal, requestSignal]);
    operation.throwIfAborted();
    await ensureCurrent();
    const stored = (
      await pool.query(
        `SELECT a.mime_type,a.size FROM artifacts a WHERE a.id=$1 AND a.owner_id=$2 AND a.deleting_at IS NULL
           AND EXISTS (SELECT 1 FROM messages m WHERE m.owner_id=$2 AND m.thread_id=$3
             AND m.attachments @> jsonb_build_array(jsonb_build_object('id',a.id::text)))`,
        [file.id, ownerId, threadId],
      )
    ).rows[0];
    if (
      !stored ||
      stored.mime_type !== file.mimeType ||
      !stored.mime_type.startsWith(kind) ||
      stored.size > maxBytes
    )
      throw new Error(
        kind === 'audio/' ? 'This recording is unavailable.' : 'This attachment is unavailable.',
      );
    const bytes = await artifacts.readArtifact(file.id);
    operation.throwIfAborted();
    await ensureCurrent();
    return bytes;
  };
  const attach = async (
    bytes: Uint8Array,
    name: string,
    mimeType: string,
    text = '',
    publish = true,
    source?: Artifact['source'],
  ) => {
    const { artifact, messageId } = await current(async (client) => {
      const artifact = {
        ...(await artifacts.storeArtifact(Buffer.from(bytes), name, mimeType, threadId, client)),
        ...(source ? { source } : {}),
      };
      const messageId = publish
        ? await insertAssistantMessage(
            client,
            ref,
            text,
            [artifact],
            undefined,
            undefined,
            undefined,
            undefined,
            dependencies.analytics,
          )
        : undefined;
      return { artifact, messageId };
    });
    if (messageId && !source) filed.push({ id: messageId, name });
    if (publish) run.replyCommitted = true;
    refresh();
    return artifact;
  };
  const attachFile = async (file: { bytes: Uint8Array; name: string; mimeType: string }) => {
    const withReply = !turn.background && rasterTypes.has(file.mimeType);
    const artifact = await attach(
      file.bytes,
      file.name,
      file.mimeType,
      '',
      !turn.background && !withReply,
    );
    if (withReply) shared.push(artifact);
    return {
      ...artifact,
      workspaceFile: workspaceReference(
        await stage(artifact.id, artifact.name, file.bytes, turn.background ? signal : undefined),
      ),
    };
  };
  return { readAttachment, attach, attachFile };
}
