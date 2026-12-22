import { createHash } from 'node:crypto';
import { estimateTokens } from '@earendil-works/pi-coding-agent';
import type { ImageContent, TextContent } from '@earendil-works/pi-ai';
import type { WorkspaceSession } from '../../ports/computer.ts';
import { neutralised, untrustedBlock, untrustedParts } from '../../shared/untrusted.ts';
import { writeWorkspaceFile } from './sandbox.ts';

const preserveFormattingTools = new Set([
  'read',
  'bash',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  'files',
  'computer',
]);

function minifyJsonString(body: string) {
  if (body.length < 180 || !body.includes('\n') || /\b\d{16,}\b/.test(body)) return body;
  const trimmed = body.trim();
  if (!(trimmed.startsWith('{') || trimmed.startsWith('['))) return body;
  try {
    const compact = JSON.stringify(JSON.parse(trimmed));
    return compact.length < body.length ? compact : body;
  } catch {
    return body;
  }
}

function compactToolText(text: string) {
  const close = '</untrusted_tool_result>';
  if (text.startsWith('<untrusted_tool_result ') && text.endsWith(close)) {
    const split = text.indexOf('\n\n');
    if (split < 0) return text;
    const bodyStart = split + 2;
    const bodyEnd = text.length - close.length - 1;
    if (bodyEnd <= bodyStart || text[bodyEnd] !== '\n') return text;
    const body = text.slice(bodyStart, bodyEnd);
    const compacted = minifyJsonString(body);
    return compacted === body
      ? text
      : text.slice(0, bodyStart) + neutralised(compacted) + '\n' + close;
  }
  return minifyJsonString(text);
}

export const defaultToolOutputLimits = {
  maxBytes: 64_000,
  maxTokens: 16_000,
  previewCharacters: 1000,
};

export async function boundToolOutput<
  T extends { content: Array<TextContent | ImageContent>; isError?: boolean },
>(
  name: string,
  raw: T,
  output: ReturnType<typeof createContextOutput>,
  limits: {
    maxBytes: number;
    maxTokens: number;
    previewCharacters: number;
  } = defaultToolOutputLimits,
  signal?: AbortSignal,
): Promise<T> {
  const content = raw.content.map((part) => {
    if (part.type !== 'text') return part;
    const clean = part.text.replaceAll('\0', '\uFFFD');
    return preserveFormattingTools.has(name)
      ? { ...part, text: clean }
      : { ...part, text: compactToolText(clean) };
  });
  const result = { ...raw, content };
  const text = result.content
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n');
  if (
    (result.content.every((part) => part.type === 'text') &&
      text.length <= limits.previewCharacters) ||
    (Buffer.byteLength(text) <= limits.maxBytes &&
      estimateTokens({
        role: 'toolResult',
        toolCallId: '',
        toolName: name,
        content: result.content,
        isError: result.isError ?? false,
        timestamp: 0,
      }) <= limits.maxTokens)
  )
    return result;
  const saved = await output.save(result.content, limits.previewCharacters, signal);
  return {
    ...result,
    content: [
      {
        type: 'text' as const,
        text: result.isError ? saved : toolOutputReference(name, result.content, saved),
      },
    ],
  };
}

const imageExtensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

export function toolOutputReference(
  name: string,
  content: Array<TextContent | ImageContent>,
  pointer: string,
) {
  return untrustedBlock(
    name === 'skills' &&
      content.some(
        (part) =>
          part.type === 'text' && part.text.startsWith(untrustedParts('learned skill').open),
      )
      ? 'learned skill'
      : name,
    pointer,
  );
}

export function createContextOutput(workspace: WorkspaceSession, ownerHeader?: string) {
  const files = new Map<string, string>();
  const save = async (
    content: Array<TextContent | ImageContent>,
    previewCharacters: number,
    signal?: AbortSignal,
  ) => {
    signal?.throwIfAborted();
    const text = content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    const key = createHash('sha256').update(JSON.stringify(content)).digest('hex');
    const tail = Math.floor(previewCharacters / 2);
    const preview =
      text.length > previewCharacters ? text.slice(0, previewCharacters - tail) : text;
    const ending = tail && text.length > previewCharacters ? { tail: text.slice(-tail) } : {};
    if (!files.has(key) && workspace.available?.() === false)
      return JSON.stringify({
        characters: text.length,
        preview,
        ...ending,
        message:
          'Nod’s workspace is unavailable right now, so only this preview of the full content is kept.',
      });
    let file = files.get(key);
    if (!file) {
      const directory = `${workspace.path}/.nod/outputs`;
      const { exitCode } = await workspace.exec(
        `mkdir -p -- '${directory.replaceAll("'", "'\\''")}'`,
        { signal },
      );
      if (exitCode)
        throw new Error(`Could not create the context output folder (exit ${exitCode}).`);
      const stem = `.nod/outputs/${key}`;
      file = `${stem}.txt`;
      if (content.some((part) => part.type === 'image')) {
        const saved = [];
        for (const [index, part] of content.entries()) {
          const mime =
            part.type === 'image' ? part.mimeType.toLowerCase().split(';')[0]!.trim() : '';
          const path = `${stem}-${index}.${part.type === 'image' ? (imageExtensions[mime] ?? 'bin') : 'txt'}`;
          await writeWorkspaceFile(
            workspace,
            `${workspace.path}/${path}`,
            part.type === 'image' ? Buffer.from(part.data, 'base64') : Buffer.from(part.text),
            signal,
          );
          saved.push(
            part.type === 'image'
              ? { type: 'image', path, mimeType: part.mimeType }
              : { type: 'text', path },
          );
        }
        file = `${stem}.json`;
        await writeWorkspaceFile(
          workspace,
          `${workspace.path}/${file}`,
          Buffer.from(JSON.stringify({ content: saved })),
          signal,
        );
      } else
        await writeWorkspaceFile(workspace, `${workspace.path}/${file}`, Buffer.from(text), signal);
      files.set(key, file);
    }
    return JSON.stringify({
      workspaceFile: file,
      characters: text.length,
      preview,
      ...ending,
    });
  };
  return {
    save,
    async shrink(
      message: Extract<Parameters<typeof estimateTokens>[0], { content: unknown }>,
      size: number,
      signal?: AbortSignal,
    ) {
      const content =
        typeof message.content === 'string'
          ? [{ type: 'text' as const, text: message.content }]
          : message.content.filter((part) => part.type === 'text' || part.type === 'image');
      if (!content.length) return message;
      const pointer = await save(content, 1000, signal);
      const text =
        message.role === 'toolResult' && !message.isError
          ? toolOutputReference(message.toolName, content, pointer)
          : (message.role === 'user' || message.role === 'custom') &&
              ownerHeader &&
              content.some((part) => part.type === 'text' && part.text.startsWith(ownerHeader))
            ? `${ownerHeader}\n${pointer}`
            : pointer;
      const replacement = [{ type: 'text' as const, text }];
      const next =
        message.role === 'assistant'
          ? {
              ...message,
              content: [...message.content.filter((part) => part.type !== 'text'), ...replacement],
            }
          : { ...message, content: replacement };
      return estimateTokens(next) < size ? next : message;
    },
  };
}
