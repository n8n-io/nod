import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { appConfirmation, type BrowserStep, type RuntimeContext } from '../ports/agent.ts';
import { integrationResultSucceeded } from '../ports/integrations.ts';
import { fileBytes } from '../shared/files.ts';
import { presentationImages, presentationSchema } from '../shared/presentation.ts';
import { resemblesTaskAcknowledgement } from '../shared/task-ack.ts';
import type { createCardInteractions } from './card-interactions.ts';
import { loadConversationLanguage } from './communication.ts';
import { ownerId } from './config.ts';
import { pool } from './db.ts';
import { delta, refresh } from './events.ts';
import { logFailure } from './failure-log.ts';
import { saveIntegrationFiles } from './integration-files.ts';
import type { createTurnAttachments, createTurnStaging } from './turn-attachments.ts';
import type { createTurnBurst } from './turn-burst.ts';
import {
  hasQueuedMessages,
  loadMessage,
  takeQueuedMessages,
  turnStopped,
  type ThreadDependencies,
} from './turn-context.ts';
import { showIntent } from './turn-intent.ts';
import type { createTurnPost } from './turn-post.ts';
import { validatePresentationImages } from './turn-records.ts';
import type { TurnRun } from './turn-run.ts';
import { streamedTurns } from './turn-state.ts';
import type { startTurnWatch } from './turn-watch.ts';

type TurnTools = ReturnType<typeof createTurnStaging> &
  Pick<ReturnType<typeof createTurnAttachments>, 'attach' | 'attachFile'> &
  Pick<ReturnType<typeof startTurnWatch>, 'touchProgress' | 'holdProgress'> &
  Pick<ReturnType<typeof createTurnBurst>, 'ownerRequest'> &
  Pick<ReturnType<typeof createTurnPost>, 'post'> & {
    fenced: ReturnType<typeof createFenced>;
    reactToMessage: ThreadDependencies['reactToMessage'];
    connections: ThreadDependencies['connections'];
    cardInteractions: ReturnType<typeof createCardInteractions>;
    intentLine: ThreadDependencies['activityLine'];
    intentFailed: (error: unknown) => void;
    resolveWorkspacePath: (path: string) => string;
    workspaceReference: (path: string) => string;
    taskContext: Awaited<ReturnType<NonNullable<ThreadDependencies['taskContext']>>> | undefined;
    ownerTask: boolean;
    scheduledRun: boolean;
    initialPrompt: string;
  };

export function createFenced(run: TurnRun, touchProgress: () => void) {
  const { ensureCurrent } = run;
  return <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      await ensureCurrent();
      touchProgress();
      try {
        return await call(...args);
      } finally {
        touchProgress();
      }
    };
}

function turnStreamTools(
  run: TurnRun,
  tools: TurnTools,
): Pick<RuntimeContext, 'reply' | 'validatePresentation' | 'progress' | 'holdProgress' | 'delta'> {
  const { turn, turnId, threadId, signal, current, shared } = run;
  const { touchProgress, holdProgress, post } = tools;
  return {
    reply: async (text, streamId, replyToMessageId, presentation, handoff) => {
      touchProgress();
      const pending = shared.slice();
      await post(text, pending, streamId, replyToMessageId, presentation, handoff);
      shared.splice(0, pending.length);
    },
    validatePresentation: async (presentation) => {
      const visual = presentationSchema.parse(presentation);
      if (!presentationImages(visual).length) return;
      await current(async (client) => {
        await validatePresentationImages(client, ownerId, threadId, visual);
      });
    },
    progress: touchProgress,
    holdProgress,
    delta: (text, streamId, done) => {
      touchProgress();
      if (!signal.aborted && !turn.background && turn.channel === 'web') {
        if (text) streamedTurns.add(turnId);
        delta({
          ownerId,
          channel: turn.channel,
          threadId,
          turnId,
          botId: turn.bot_id ?? null,
          text,
          streamId,
          done,
        });
      }
    },
  };
}

function turnActionTools(
  run: TurnRun,
  tools: TurnTools,
): Pick<
  RuntimeContext,
  | 'reactToMessage'
  | 'connections'
  | 'requestCredential'
  | 'browserStep'
  | 'requestPayment'
  | 'integration'
  | 'manage'
  | 'saveOffers'
  | 'loadOffers'
> {
  const { turn, dependencies, ref, turnId, threadId, signal } = run;
  const { fenced, reactToMessage, connections, cardInteractions } = tools;
  const { resolveWorkspacePath, workspaceReference, attach, stage, inline } = tools;
  return {
    reactToMessage:
      reactToMessage &&
      fenced((messageId, reaction) =>
        reactToMessage({ threadId, turnId, messageId, reaction, signal }),
      ),
    connections:
      connections &&
      fenced((action, service, proposal, newAccount, query, connectionId) =>
        connections(action, service, ref, proposal, newAccount, query, connectionId),
      ),
    requestCredential: fenced((input, admit) => dependencies.requestCredential(ref, input, admit)),
    browserStep: fenced(
      (request: BrowserStep, admit?: (asks: boolean, read?: boolean) => Promise<void>) => {
        if (request.step.action !== 'upload')
          return dependencies.browserStep(ref, request, signal, admit);
        const base = `/workspace/${threadId}`;
        const targetPath = resolveWorkspacePath(request.step.path);
        if (!targetPath.startsWith(base + '/'))
          throw new Error(`Files must stay within the task workspace (${base}).`);
        return dependencies.browserStep(
          ref,
          { ...request, step: { ...request.step, path: posix.relative(base, targetPath) } },
          signal,
          admit,
        );
      },
    ),
    ...(dependencies.requestPayment
      ? {
          requestPayment: fenced(
            (input: unknown, admit?: (asks: boolean, read?: boolean) => Promise<void>) =>
              dependencies.requestPayment!(
                ref,
                input,
                async (image) => {
                  if (turn.channel === 'web')
                    await attach(
                      image,
                      'checkout.jpg',
                      'image/jpeg',
                      '',
                      true,
                      'browser_screenshot',
                    );
                },
                admit,
              ),
          ),
        }
      : {}),
    integration: fenced(
      async (action, args, callSignal?: AbortSignal, admit?, nested?, onReadResult?) => {
        const operation = callSignal ? AbortSignal.any([signal, callSignal]) : signal;
        operation.throwIfAborted();
        const result = await dependencies.integration(ref, action, args, {
          signal: operation,
          admit,
        });
        operation.throwIfAborted();
        if (result && typeof result === 'object' && appConfirmation in result) return result;
        onReadResult?.(integrationResultSucceeded(action, result));
        const saved = await saveIntegrationFiles(result, async (file) =>
          workspaceReference(await stage(randomUUID(), file.name, file.bytes, operation)),
        );
        const value = await inline(action, saved.value, operation, nested);
        return saved.images.length
          ? { content: [{ type: 'text', text: JSON.stringify(value) }, ...saved.images] }
          : value;
      },
    ),
    manage: fenced((action, args, admit) =>
      dependencies.manage(ref, action, args, {
        sourceMessageId: run.sourceMessageId,
        signal,
        admit,
      }),
    ),
    saveOffers: fenced((kind, offers) => cardInteractions.saveOffers(pool, threadId, kind, offers)),
    loadOffers: fenced((kind, ids) => cardInteractions.loadOffers(pool, threadId, kind, ids)),
  };
}

function turnMessageTools(
  run: TurnRun,
  tools: TurnTools,
): Pick<RuntimeContext, 'task' | 'takeMessages' | 'hasQueuedMessages'> {
  const { turn, dependencies, ref, turnId, threadId, signal, current, plainReplies } = run;
  const { fenced, ownerRequest, initialPrompt, scheduledRun, taskContext } = tools;
  const { intentLine, intentFailed, stageUploads, describe } = tools;
  return {
    task:
      dependencies.task &&
      fenced(async (raw) => {
        const { request, ...input } = (raw ?? {}) as {
          request?: unknown;
          status?: string;
          result?: string;
          action?: unknown;
          message?: string;
          now?: string;
          title?: string;
        };
        const bound =
          input.action === 'start' || input.action === 'reply'
            ? ownerRequest(request)
            : run.sourceMessageId;
        const prior =
          input.action === 'start' && bound
            ? plainReplies.findLast(
                (reply) =>
                  reply.sourceMessageId === bound &&
                  resemblesTaskAcknowledgement(
                    reply.text,
                    String(input.message ?? input.now ?? input.title ?? ''),
                    reply.handoff,
                  ),
              )
            : undefined;
        const sourcePrompt =
          bound && run.burst.length > 1 && bound === run.burst.at(-1) ? initialPrompt : undefined;
        return dependencies.task!(
          scheduledRun ? { ...ref, scheduledRun } : ref,
          input,
          bound,
          prior?.id,
          prior?.handoff,
          sourcePrompt,
        ).then((res) => {
          if (input.action === 'start') run.taskStarted = true;
          if (taskContext?.assigned && input.action === 'finish')
            run.assignmentResult = input.result;
          return res;
        });
      }),
    takeMessages:
      turn.background && !taskContext
        ? undefined
        : async () => {
            if (signal.aborted) throw turnStopped();
            try {
              if (await dependencies.spendingLimit?.()) return [];
            } catch (error) {
              logFailure('queued_message_limit_failed', error, { threadId, turnId });
              return [];
            }
            const taken = await takeQueuedMessages(turnId, turn.session_id, turn.channel);
            if (taken.length) {
              run.sourceMessageId = taken.at(-1)!.id;
              run.ownerMessageIds.push(...taken.map((message) => message.id));
              refresh();
              if (intentLine && taken.at(-1)!.text.trim()) {
                const steers = (
                  await pool.query<{ n: number }>(
                    "SELECT count(*)::int AS n FROM turn_events WHERE turn_id=$1 AND type='steered'",
                    [turnId],
                  )
                ).rows[0]!.n;
                void showIntent(
                  turn,
                  taken.at(-1)!.text,
                  steers + 1,
                  intentLine,
                  signal,
                  current,
                ).catch(intentFailed);
              }
            }
            const messages = [];
            for (const message of taken) {
              const loadedMessage = await loadMessage(message.id);
              const { uploads, replyTo } = loadedMessage;
              run.voice ||= loadedMessage.voice;
              run.ownerMessage = true;
              messages.push({
                ...message,
                ...(loadedMessage.audioCaption !== undefined
                  ? { audioCaption: loadedMessage.audioCaption }
                  : {}),
                attachments: await stageUploads(uploads, loadedMessage.inputAttachments),
                ...(replyTo ? { replyTo: describe(replyTo) } : {}),
              });
            }
            return messages;
          },
    hasQueuedMessages:
      turn.background && !taskContext
        ? undefined
        : async () =>
            !(await Promise.resolve(dependencies.spendingLimit?.()).catch(() => true)) &&
            hasQueuedMessages(turn.session_id, turn.channel),
  };
}

function turnFileTools(
  run: TurnRun,
  tools: TurnTools,
): Pick<
  RuntimeContext,
  | 'currentLanguage'
  | 'createAudio'
  | 'publish'
  | 'readWorkspaceFile'
  | 'publishScreenshot'
  | 'publishBrowserFile'
> {
  const { turn, dependencies, turnId, threadId, signal, artifacts } = run;
  const { current, ensureCurrent, published, shared } = run;
  const { fenced, ownerTask, resolveWorkspacePath, attach, attachFile } = tools;
  return {
    currentLanguage:
      turn.background && ownerTask
        ? () =>
            loadConversationLanguage(
              pool,
              ownerId,
              threadId,
              undefined,
              {
                turnId,
                sessionId: turn.session_id,
              },
              turn.bot_id ?? null,
            )
        : undefined,
    createAudio: async (text) => {
      run.explicitAudio = true;
      const audio = await fenced(() => dependencies.speech.synthesize(text, signal))();
      return attach(audio.bytes, audio.fileName, audio.mimeType);
    },
    publish: async (path, name, target) => {
      const read = dependencies.readArtifact;
      if (!read) throw new Error('Workspace file delivery is unavailable.');
      const targetPath = resolveWorkspacePath(path);
      const resolved = artifacts.resolvePublication(threadId, targetPath, name, target);
      await ensureCurrent();
      const bytes = Buffer.from(
        await read(threadId, resolved.relativePath, fileBytes, 'publication'),
      );
      const artifact = await current(async (client) => {
        const plan = await artifacts.planArtifact(threadId, resolved, bytes, client, target);
        return (
          plan.existing ??
          artifacts.storeArtifact(
            bytes,
            resolved.fileName,
            resolved.mimeType,
            threadId,
            client,
            undefined,
            false,
            plan.version,
          )
        );
      });
      published.set(resolved.sourcePath, artifact);
      shared.push(artifact);
      return artifact;
    },
    readWorkspaceFile:
      dependencies.readArtifact &&
      fenced((path, maxBytes) => {
        const base = `/workspace/${threadId}`;
        const targetPath = resolveWorkspacePath(path);
        if (!targetPath.startsWith(base + '/'))
          throw new Error(`Files must stay within the task workspace (${base}).`);
        return dependencies.readArtifact!(threadId, posix.relative(base, targetPath), maxBytes);
      }),
    publishScreenshot: async (bytes, name) => {
      const fileName =
        name && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.png$/.test(name) ? name : 'screenshot.png';
      const artifact = await attach(bytes, fileName, 'image/png', '', false, 'browser_screenshot');
      shared.push(artifact);
      return artifact;
    },
    publishBrowserFile: attachFile,
  };
}

export function createTurnTools(run: TurnRun, tools: TurnTools) {
  return {
    ...turnStreamTools(run, tools),
    ...turnActionTools(run, tools),
    ...turnMessageTools(run, tools),
    ...turnFileTools(run, tools),
  };
}
