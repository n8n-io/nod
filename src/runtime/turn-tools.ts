import { Kind } from '@sinclair/typebox';
import type { AgentToolOutcome, AgentToolResult, ToolFailureReason } from '../ports/agent.ts';
import { InvalidToolCallsError, MessageRejectedError, ToolFailureError } from '../ports/agent.ts';
import type { WorkspaceSession } from '../ports/computer.ts';
import { BrowserActionError } from '../ports/computer.ts';
import { shorten } from '../shared/text.ts';
import { waitingNotices } from '../shared/waiting-notices.ts';

export const imageBytes = (5 * 1024 * 1024 * 3) / 4;
const invalidToolCall =
  /^(?:Validation failed for tool |Invalid (?:arguments for tool |[\w ]+ (?:input[.:]|arguments(?: at|[.:])))|Tool \S+ not found)/;
const browserRunErrorPrefix =
  /^(?:Ran \d+ actions?: [^.]+\. )?(?:Action \d+ \([^)]+\) (?:failed and may have taken effect|was still running and may have taken effect|did not run)\. )?/;
const repeatedToolFailure =
  /^(?:This source (?:failed during this check|check has reached its read limit)|Nod could not confirm it was still on the page and control it checked|(?:This connected|The selected) account changed\.|The trust check couldn|The action review model is unavailable|Nod could not write an accurate confirmation|The workspace command did not run|browser_run timed out|The browser wait needs|The workspace browser (?:is unavailable|stopped answering|could not start|could not complete this action)|Nod’s private computer is unavailable|The website did not load successfully|This action matches no connected app\.|\S+ is not an action the connection service offers|No page is open in the browser|The page did not accept that browser action|The click was not performed because another element covers the target|The click target is not identified|Expected string for |Unknown page method: )/;
function normalizedToolError(name: string, error: string) {
  return name === 'browser_run' ? error.replace(browserRunErrorPrefix, '') : error;
}
export function classifyToolFailure(
  name: string,
  error: unknown,
  message: string,
): ToolFailureReason {
  if (name === 'send_message')
    return error instanceof MessageRejectedError ? error.reason : 'delivery';
  const cause = error instanceof Error ? error.cause : undefined;
  const browser =
    error instanceof BrowserActionError
      ? error
      : cause instanceof BrowserActionError
        ? cause
        : undefined;
  if (browser) {
    if (browser.code === 'browser_click_intercepted') return 'click_intercepted';
    if (browser.code === 'browser_target_changed') return 'page_changed';
    if (browser.code === 'browser_navigation_failed') return 'navigation_failed';
    if (browser.code === 'browser_action_failed') return 'action_rejected';
    if (browser.code === 'browser_not_open') return 'no_page';
    if (browser.code === 'browser_wait_condition_required') return 'wait_condition';
    if (
      browser.code === 'browser_start_failed' ||
      browser.code === 'browser_restarted' ||
      browser.code === 'browser_sessions_busy'
    )
      return 'unavailable';
  }
  const text = normalizedToolError(name, message);
  if (
    invalidToolCall.test(text) ||
    /^request must be currentMessageId|^The owner sent several messages during this turn|^Expected string for |^Unknown page method: |^page\.evaluate arguments must be JSON-serializable\.|^\[\{"code":/.test(
      text,
    )
  )
    return 'invalid_arguments';
  if (/^The trust check |Trust could not verify|did not run because its Trust check/.test(text))
    return 'trust_refused';
  if (
    /^browser_run timed out|timed out\b/i.test(text) &&
    (name !== 'browser_run' || /^browser_run timed out/.test(text))
  )
    return 'timeout';
  if (/^That task is closed\./.test(text)) return 'task_closed';
  if (/^This task is waiting on an open browser handoff\./.test(text)) return 'task_handoff';
  if (
    /^Only the task session can change its progress or result\.|^Only a chat can |^This session already has a task\./.test(
      text,
    )
  )
    return 'wrong_session';
  if (/^No file exists at |^The artifact is unavailable\.|^Task not found\./.test(text))
    return 'not_found';
  if (/^Only files inside this workspace|^Files must stay within/.test(text))
    return 'outside_workspace';
  if (/^The click was not performed because another element/.test(text)) return 'click_intercepted';
  if (/^Nod could not confirm it was still on the page/.test(text)) return 'page_changed';
  if (/^The website did not load successfully/.test(text)) return 'navigation_failed';
  if (/^The page did not accept that browser action/.test(text)) return 'action_rejected';
  if (/^No page is open in the browser/.test(text)) return 'no_page';
  if (/^The browser wait needs/.test(text)) return 'wait_condition';
  if (
    /^Nod[’']s private computer is unavailable|^The workspace browser (?:is unavailable|stopped answering|could not start|could not complete)|^Workspace (?:files|file delivery|file upload) (?:are|is) unavailable|^Local files are unavailable|^Discovered connections are unavailable|^The action review model is unavailable/.test(
      text,
    )
  )
    return 'unavailable';
  if (name === 'browser_run') return 'script_error';
  if (/\brate.?limit|\bHTTP 429\b|\bstatus 429\b/i.test(text)) return 'rate_limited';
  if (/\bpermission denied\b|\bHTTP 403\b|\bstatus 403\b|\bunauthorized\b|\bHTTP 401\b/i.test(text))
    return 'permission';
  if (/\bis unavailable\b/i.test(text)) return 'unavailable';
  return 'other';
}
export function toolProgress() {
  const failures = new Map<string, { count: number; error: string }>();
  const failed = () => [...failures].find(([, failure]) => failure.count >= 5);
  const track = (result: AgentToolOutcome) => {
    if (result.error === undefined) {
      failures.delete(result.name);
      return;
    }
    const normalized = normalizedToolError(result.name, result.error);
    if (invalidToolCall.test(normalized) || repeatedToolFailure.test(normalized)) {
      failures.set(result.name, {
        count: (failures.get(result.name)?.count ?? 0) + 1,
        error: result.error,
      });
    }
  };
  return {
    rejected(name: string) {
      const failure = failures.get(name);
      return Boolean(failure && invalidToolCall.test(normalizedToolError(name, failure.error)));
    },
    failure(redact: (text: string) => string) {
      const stop = failed();
      if (!stop) return;
      const [name, { error }] = stop;
      const message = redact(
        `The ${name} tool failed five times without a successful call. Last failure: ${error}`,
      );
      return invalidToolCall.test(normalizedToolError(name, error))
        ? new InvalidToolCallsError(message)
        : new ToolFailureError(message);
    },
    record: track,
    stopped(results: AgentToolOutcome[] = []) {
      for (const result of results) track(result);
      return failed() !== undefined;
    },
  };
}
export function withoutCard(error: { path: string; schema: unknown }, params: unknown) {
  if (
    error.path !== '/presentation' ||
    (error.schema as Record<symbol, unknown>)[Kind] !== 'NodPresentation'
  )
    return;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return;
  const { presentation, ...rest } = params as Record<string, unknown>;
  if (typeof rest.text !== 'string' || !rest.text.trim()) return;
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation)) return;
  const content = cardText(
    (presentation as { type?: unknown }).type === 'draft'
      ? { ...presentation, status: undefined }
      : presentation,
  );
  return content ? { ...rest, text: `${rest.text.trim()}\n\n${content}` } : rest;
}
const cardChrome = new Set(['version', 'type', 'sources', 'tone', 'id']);
function cardText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(cardText).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  return Object.entries(value)
    .filter(([key]) => !cardChrome.has(key) && !key.endsWith('Id'))
    .map(([, entry]) => cardText(entry))
    .filter(Boolean)
    .join('\n');
}
export function withNote(output: unknown, note: string) {
  if (isToolResult(output))
    return { ...output, content: [...output.content, { type: 'text' as const, text: note }] };
  return output && typeof output === 'object' && !Array.isArray(output)
    ? { ...output, note }
    : { result: output, note };
}
export const maxChildSteps = 6;
export const childTimeoutMs = 45_000;
export const inlineChars = 40_000;
export const imageBudget = 16 * 1024 * 1024;
export const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
export const parentTools = new Set([
  'react_to_message',
  'share_file',
  'bot',
  'computer',
  'sign_in',
  'pay',
  'ask_user',
  'send_message',
  'create_audio',
  'manage_apps',
  'task',
]);
export const parallelTools = new Set([
  'nod',
  'flights',
  'delegate',
  'share_file',
  'create_audio',
  'skills',
  'apps',
  'memory',
  'react_to_message',
]);
export const orderedTools = new Set([
  'apps',
  'files',
  'computer',
  'chrome',
  'memory',
  'nod',
  'skills',
  'read_source',
  'proactive_issue',
]);
export const browserTools = new Set(['browser', 'browser_run', 'sign_in', 'pay']);
export const confirmationNotice = waitingNotices.confirmation;
export const fallbackTools = new Set([
  'bash',
  'browser',
  'browser_run',
  'fetch_content',
  'flights',
  'get_search_content',
  'read',
  'read_source',
  'source_check',
  'web_search',
]);
export const reportingTools = new Set(['ask_user', 'send_message', 'share_file']);
export const reportingTaskActions = new Set(['finish', 'list', 'stop', 'update']);
export const limitActions = new Set(['usage_get', 'limits_update']);
export const handedOffTools = new Set([
  ...reportingTools,
  'create_audio',
  'memory',
  'nod',
  'react_to_message',
  'skills',
  'task',
  'tool_search',
]);
export const dollars = (value: number) => `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
export const delimitedTools = new Set([
  'read_source',
  'proactive_issue',
  'apps',
  'files',
  'computer',
  'chrome',
  'delegate',
  'browser',
  'browser_run',
  'sign_in',
  'web_search',
  'fetch_content',
  'get_search_content',
  'source_check',
  'codemode',
  'flights',
]);
export function webTarget(
  name: string,
  params: unknown,
  redact: (text: string) => string,
  guide: (name: string) => boolean = () => false,
) {
  const input = (params ?? {}) as Record<string, unknown>;
  const first = (one: unknown, many: unknown) =>
    [one, ...(Array.isArray(many) ? many : [])].find(
      (value): value is string => typeof value === 'string' && value.trim() !== '',
    );
  if (name === 'web_search') {
    const query = first(input.query, input.queries);
    if (!query) return {};
    const text = redact(query)
      .replace(/(^|\s)-?(?:[a-z]+:|site\.)\S+/gi, ' ')
      .replace(/["“”]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text ? { detail: shorten(text, 40) } : {};
  }
  if (name === 'skills')
    return typeof input.name === 'string' &&
      input.name.trim() &&
      (input.action === 'save' ||
        input.action === 'patch' ||
        (input.action === 'read' && !guide(input.name.trim())))
      ? { detail: shorten(redact(input.name.trim()).replaceAll('-', ' '), 64) }
      : {};
  if (name === 'chrome') {
    const url = first(input.url, undefined);
    if (!url || !URL.canParse(url)) return {};
    return { site: new URL(url).hostname.replace(/^www\./, '') };
  }
  if (name !== 'fetch_content') return {};
  const url = first(input.url, input.urls);
  if (!url || !URL.canParse(url)) return {};
  return { site: new URL(url).hostname.replace(/^www\./, '') };
}

export function textResult(value: unknown): AgentToolResult {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
    details: {},
  };
}

const commandOutputChars = 16_000;
const omittedOutput = '[Earlier output omitted]\n';

export function commandOutput(redact: (text: string) => string, text: string) {
  const safe = redact(text);
  return safe.length > commandOutputChars
    ? `${omittedOutput}${safe.slice(-(commandOutputChars - omittedOutput.length))}`
    : safe;
}

export function isToolResult(value: unknown): value is AgentToolResult {
  const content = value && typeof value === 'object' && (value as AgentToolResult).content;
  return (
    Array.isArray(content) &&
    content.every((part: unknown) => {
      const item = part as Record<string, unknown> | null;
      return (
        (item?.type === 'text' && typeof item.text === 'string') ||
        (item?.type === 'image' &&
          typeof item.data === 'string' &&
          typeof item.mimeType === 'string')
      );
    })
  );
}

export function withFolders(
  session: WorkspaceSession,
  path: string,
  folders: string[],
): WorkspaceSession {
  let created: Promise<void> | undefined;
  const ensure = (signal?: AbortSignal) =>
    (created ??= session
      .exec(`mkdir -p -- ${folders.map((folder) => `'${folder}'`).join(' ')}`, { signal })
      .then((result) => {
        if (result.exitCode)
          throw new Error(
            `Nod could not create the working folders for this work (exit code ${result.exitCode}).`,
          );
      })
      .catch((error) => {
        created = undefined;
        throw error;
      }));
  return {
    ...session,
    path,
    exec: async (command, options) => {
      await ensure(options?.signal);
      return session.exec(command, options);
    },
    ...(session.runConnectedCli
      ? {
          runConnectedCli: async (cli, args, environment, timeoutSeconds) => {
            await ensure();
            return session.runConnectedCli!(cli, args, environment, timeoutSeconds);
          },
        }
      : {}),
  };
}

export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  work.catch(() => {});
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
