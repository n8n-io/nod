type Formatter = (key: string, params?: Record<string, unknown>) => string;

let formatter: Formatter | undefined;
const messageKeys = new Map<string, string>();
const namespaces = ['common', 'settings', 'vault', 'nav', 'desktop'];

function collect(value: unknown, namespace: string, prefix = '') {
  if (typeof value === 'string') {
    const key = `${namespace}:${prefix}`;
    if (!messageKeys.has(value)) messageKeys.set(value, key);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value))
    collect(child, namespace, prefix ? `${prefix}.${key}` : key);
}

export function setServerTextFormatter(next: Formatter | undefined) {
  formatter = next;
}

export function registerServerTextCatalog(translations: Record<string, unknown>) {
  messageKeys.clear();
  for (const namespace of namespaces) collect(translations[namespace], namespace);
}

const patterns: Array<{
  regex: RegExp;
  key: string;
  values(match: RegExpMatchArray): Record<string, unknown>;
}> = [
  {
    regex: /^(.*) is waiting for your answer in its chat\.$/,
    key: 'common:server.errors.botWaiting',
    values: (match) => ({ name: match[1] }),
  },
  {
    regex: /^Connect a model service and choose a model in (.*)\.$/,
    key: 'common:server.errors.channelChooseModel',
    values: (match) => ({ page: match[1] }),
  },
  {
    regex: /^Nod’s browser: (.*)$/,
    key: 'common:server.errors.browserNamed',
    values: (match) => ({ browser: match[1] }),
  },
  {
    regex: /^Nod couldn't ask for this permission: (.*)$/,
    key: 'common:server.errors.permissionFailed',
    values: (match) => ({ error: match[1] }),
  },
  {
    regex: /^The (.*) exceeds (\d+) characters\.$/,
    key: 'common:server.errors.replyTooLong',
    values: (match) => ({ label: match[1], maximum: match[2] }),
  },
  {
    regex: /^The reply must include nonempty (.*)\.$/,
    key: 'common:server.errors.replyEmpty',
    values: (match) => ({ label: match[1] }),
  },
  {
    regex: /^The reply has no valid (.*)\.$/,
    key: 'common:server.errors.replyNoValid',
    values: (match) => ({ label: match[1] }),
  },
  {
    regex:
      /^Nod could not reopen its private computer, so it is setting up a new one\. The old disk was kept\. (.*)$/,
    key: 'desktop:startup.reopenFailed',
    values: (match) => ({ error: match[1] }),
  },
  {
    regex:
      /^The private payment operation did not finish\. Card details or the payment may have reached (.*)\. (.*) Check the order and payment status\. Do not repeat this operation\.$/,
    key: 'common:server.errors.paymentOperationUnknownDetail',
    values: (match) => ({ site: match[1], error: match[2] }),
  },
  {
    regex:
      /^The private payment operation did not finish\. Card details or the payment may have reached (.*)\. Check the order and payment status\. Do not repeat this operation\.$/,
    key: 'common:server.errors.paymentOperationUnknown',
    values: (match) => ({ site: match[1] }),
  },
];

export function serverText(message: unknown): string {
  if (typeof message !== 'string') return String(message ?? '');
  const key = messageKeys.get(message);
  if (key && formatter) return formatter(key);
  for (const pattern of patterns) {
    const match = message.match(pattern.regex);
    if (match && formatter) return formatter(pattern.key, pattern.values(match));
  }
  return message;
}
