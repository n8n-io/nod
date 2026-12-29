import { createHash } from 'node:crypto';
import type { Api, Context } from '@earendil-works/pi-ai';
import { withoutRequiredSchemaLoops } from '../../shared/json-schema.ts';

export function portableToolCallIds(
  messages: Context['messages'],
  model: string,
): Context['messages'] {
  const portable = /^[A-Za-z0-9]{9}$/;
  const used = new Set(
    messages.flatMap((message) =>
      message.role === 'assistant'
        ? message.content.flatMap((part) =>
            part.type === 'toolCall' && portable.test(part.id) ? [part.id] : [],
          )
        : [],
    ),
  );
  const ids = new Map<string, string>();
  return messages.map((message) => {
    if (message.role === 'toolResult') {
      const id = ids.get(message.toolCallId);
      return id ? { ...message, toolCallId: id } : message;
    }
    if (message.role !== 'assistant') return message;
    ids.clear();
    if (message.model === model) return message;
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== 'toolCall' || portable.test(part.id)) return part;
        let id = createHash('sha256').update(part.id).digest('hex').slice(0, 9);
        for (let attempt = 1; used.has(id); attempt++)
          id = createHash('sha256').update(`${attempt}:${part.id}`).digest('hex').slice(0, 9);
        used.add(id);
        ids.set(part.id, id);
        return { ...part, id };
      }),
    };
  });
}

const googleApis = new Set<Api>(['google-generative-ai', 'google-vertex', 'google-interactions']);
const googleSchemas = new WeakMap<object, unknown>();

export function googleTools(api: Api, context: Context): Context {
  if (!googleApis.has(api)) return context;
  const loosen = <T extends { parameters: unknown }>(tools: T[] | undefined) =>
    tools?.map((tool) => {
      const parameters = tool.parameters;
      if (!parameters || typeof parameters !== 'object') return tool;
      if (!googleSchemas.has(parameters))
        googleSchemas.set(parameters, withoutRequiredSchemaLoops(parameters));
      return { ...tool, parameters: googleSchemas.get(parameters) } as T;
    });
  return {
    ...context,
    ...(context.tools ? { tools: loosen(context.tools) } : {}),
    messages: context.messages.map((message) =>
      message.role === 'system' && message.toolsAdded
        ? { ...message, toolsAdded: loosen(message.toolsAdded) }
        : message,
    ),
  };
}
