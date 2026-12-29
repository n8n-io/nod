import { relative, resolve, sep } from 'node:path';
import type { AgentEvent, AgentImage, AgentSession, RuntimeContext } from '../ports/agent.ts';
import type { Workspace } from '../ports/computer.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import { untrustedBlock } from '../shared/untrusted.ts';
import { imageBudget, imageBytes, imageTypes, untilAborted } from './turn-tools.ts';

export function turnAttachments({
  context,
  dependencies,
  session,
  threadId,
  signal,
  execution,
  overBudget,
  countUsage,
}: {
  context: RuntimeContext;
  dependencies: {
    workspace: Pick<Workspace, 'readArtifact'>;
    analyzeImages?(
      images: AgentImage[],
      request: string,
      signal: AbortSignal,
      execution: ExecutionScope & { onEvent(event: AgentEvent): void },
    ): Promise<string | undefined>;
  };
  session(): AgentSession | undefined;
  threadId: string;
  signal: AbortSignal;
  execution: ExecutionScope;
  overBudget(): boolean;
  countUsage(event: AgentEvent): void;
}) {
  const root = resolve(context.workspacePath);
  const inline = async (
    attachments: RuntimeContext['attachments'],
    request: string,
    budget = { left: imageBudget },
  ) => {
    const images: AgentImage[] = [];
    const paths: string[] = [];
    const omitted = new Set<string>();
    for (const attachment of attachments) {
      if (!imageTypes.has(attachment.mimeType)) continue;
      const path = resolve(attachment.path);
      if (!path.startsWith(root + sep)) continue;
      const limit = Math.min(imageBytes, budget.left);
      try {
        const bytes =
          (session()?.readsImages !== false || dependencies.analyzeImages) && limit > 0
            ? Buffer.from(
                attachment.id && context.readAttachment
                  ? await context.readAttachment(
                      { id: attachment.id, mimeType: attachment.mimeType },
                      limit,
                      signal,
                    )
                  : await dependencies.workspace.readArtifact(
                      threadId,
                      relative(root, path),
                      limit,
                      'attachment',
                    ),
              )
            : undefined;
        signal.throwIfAborted();
        if (!bytes || bytes.length > limit) omitted.add(attachment.path);
        else {
          budget.left -= bytes.length;
          paths.push(attachment.path);
          images.push({
            type: 'image',
            data: bytes.toString('base64'),
            mimeType: attachment.mimeType,
          });
        }
      } catch {
        signal.throwIfAborted();
        omitted.add(attachment.path);
      }
    }
    if (session()?.readsImages === false) {
      let description: string | undefined;
      if (
        images.length &&
        dependencies.analyzeImages &&
        !overBudget() &&
        !context.spendingLimitReached
      ) {
        try {
          description = await untilAborted(
            dependencies.analyzeImages(images, request, signal, {
              ...execution,
              onEvent: countUsage,
            }),
            signal,
          );
        } catch {
          signal.throwIfAborted();
        }
      }
      for (const path of paths) omitted.add(path);
      return {
        images: [],
        omitted,
        analysis: description
          ? untrustedBlock(
              'image analysis',
              JSON.stringify({ files: paths.map((path) => relative(root, path)), description }),
            )
          : undefined,
      };
    }
    return { images, omitted };
  };
  const nativeAudio = (attachments: RuntimeContext['attachments'], fallback: string) => {
    if (!session()?.readsAudio || !context.readAudio) return;
    const files = attachments.flatMap(({ id, mimeType, input }) =>
      input && id && mimeType.startsWith('audio/') ? [{ id, mimeType }] : [],
    );
    return files.length ? { files, fallback } : undefined;
  };
  return { inline, nativeAudio };
}
