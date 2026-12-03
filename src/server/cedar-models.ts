import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import type { ModelCredential, ModelDefinition } from '../ports/models.ts';
import {
  cedarModelChoice,
  cedarModelChoiceLimit,
  cedarModelPayloadLimit,
  cedarModelSnapshot,
  type CedarModelChoice,
  type CedarModelSelection,
} from '../shared/cedar-channel.ts';
import { modelProviderNames, modelSource, openAIRegions } from '../shared/models.ts';
import type { ModelRecord, ModelState } from './model-store.ts';
import { redactSecretText } from './redaction.ts';

function safeAddress(value: unknown) {
  if (typeof value !== 'string' || value.length > 2000 || /[?#\\\s]/u.test(value)) return;
  const url = URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  if (value !== url.href && `${value}/` !== url.href) return;
  const { hostname, origin } = url;
  if (origin.length > 255) return;
  if (
    !isIP(hostname.replace(/^\[|\]$/g, '')) &&
    !hostname.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))
  )
    return;
  return url;
}

function destination(row: ModelRecord, model: ModelDefinition, credential: ModelCredential) {
  const { api, baseUrl, id, provider } = model.spec;
  if (provider !== row.provider || id !== model.choice.id) return;
  const target = safeAddress(baseUrl);
  if (!target) return;
  const { origin, pathname } = target;
  switch (row.provider) {
    case 'compatible': {
      if (
        row.method !== 'api_key' ||
        credential.type !== 'endpoint' ||
        (credential.key !== undefined && typeof credential.key !== 'string') ||
        api !== 'openai-completions'
      )
        return;
      const configured = safeAddress(credential.url);
      if (
        configured?.origin === origin &&
        (configured.pathname === '/' || configured.pathname === '/v1') &&
        (configured.pathname === pathname || (configured.pathname === '/' && pathname === '/v1'))
      )
        return { provider: row.provider, origin };
      return;
    }
    case 'openai': {
      if (pathname !== '/v1') return;
      if (row.method === 'subscription') {
        if (
          credential.type === 'oauth' &&
          [
            credential.accountId,
            credential.clientId,
            credential.access,
            credential.refresh,
            credential.idToken,
          ].every((value) => typeof value === 'string' && value.length > 0) &&
          api === 'openai-responses' &&
          origin === 'https://api.openai.com'
        )
          return { provider: row.provider, origin };
        return;
      }
      if (
        row.method !== 'api_key' ||
        credential.type !== 'api_key' ||
        typeof credential.key !== 'string' ||
        !credential.key ||
        (api !== 'openai-completions' && api !== 'openai-responses')
      )
        return;
      const region = credential.region ?? 'global';
      if (
        Object.hasOwn(openAIRegions, region) &&
        origin === `https://${region === 'global' ? '' : `${region}.`}api.openai.com`
      )
        return { provider: row.provider, origin };
      return;
    }
    case 'anthropic':
      if (
        row.method === 'api_key' &&
        credential.type === 'api_key' &&
        typeof credential.key === 'string' &&
        credential.key &&
        api === 'anthropic-messages' &&
        origin === 'https://api.anthropic.com' &&
        pathname === '/'
      )
        return { provider: row.provider, origin };
      return;
    case 'google':
      if (
        row.method === 'api_key' &&
        credential.type === 'api_key' &&
        typeof credential.key === 'string' &&
        credential.key &&
        api === 'google-generative-ai' &&
        origin === 'https://generativelanguage.googleapis.com' &&
        pathname === '/v1beta'
      )
        return { provider: row.provider, origin };
      return;
  }
}

function safeCatalogName(value: string, hidden: string[]) {
  if (typeof value !== 'string') return false;
  const lower = value.toLowerCase();
  return (
    value === value.trim() &&
    Buffer.byteLength(value) <= 160 &&
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,+_:@'()[\]&-]*$/u.test(value) &&
    !/\p{Default_Ignorable_Code_Point}|^(?:file|https?|ftp|data|javascript|mailto):/iu.test(
      value,
    ) &&
    redactSecretText(value) === value &&
    !hidden.some((secret) => lower.includes(secret))
  );
}

function privateCredentialValues(credential: ModelCredential) {
  if (credential.type === 'oauth')
    return [
      credential.email ?? '',
      credential.accountId,
      credential.clientId,
      credential.access,
      credential.refresh,
      credential.idToken,
    ];
  const key = 'key' in credential && typeof credential.key === 'string' ? credential.key : '';
  return [
    key,
    key ? key.slice(-4) : '',
    credential.type === 'api_key' ? (credential.workspaceId ?? '') : '',
  ];
}

export function createCedarModelProjection(
  credentialFor: (row: ModelRecord) => ModelCredential | undefined,
) {
  const key = randomBytes(32);
  const opaque = (values: unknown[]) =>
    createHmac('sha256', key).update(JSON.stringify(values)).digest('hex');
  return function project(state: ModelState) {
    if (!Array.isArray(state.backups) || state.backups.length > 0) return;
    const entries = new Map<string, { choice: CedarModelChoice; rawId: string } | null>();
    let current: CedarModelSelection | null = state.selection && {
      connectionId: state.selection.connectionId,
      modelId: opaque([
        'cedar-model-current-v1',
        state.selection.connectionId,
        state.selection.modelId,
      ]),
      effort: state.selection.effort,
    };
    for (const row of state.connections) {
      if (row.status !== 'connected' || row.models.length === 0) continue;
      const credential = credentialFor(row);
      if (!credential || typeof credential !== 'object') continue;
      const secrets = privateCredentialValues(credential).flatMap((value) =>
        typeof value === 'string' && value ? [value.toLowerCase()] : [],
      );
      const hidden =
        !row.label || row.label === modelSource(row)
          ? secrets
          : [row.label.toLowerCase(), ...secrets];
      const fingerprint = opaque([
        'cedar-model-connection-v1',
        row.id,
        row.provider,
        row.method,
        credential,
      ]);
      for (const definition of row.models) {
        const { id, name, efforts, audio } = definition.choice;
        const target = destination(row, definition, credential);
        if (
          !target ||
          audio ||
          !Array.isArray(definition.spec.input) ||
          !definition.spec.input.includes('text') ||
          !id ||
          id.length > 200 ||
          !safeCatalogName(name, hidden) ||
          redactSecretText(target.origin) !== target.origin ||
          secrets.some((secret) => secret && target.origin.includes(secret))
        )
          continue;
        const providerName =
          row.method === 'subscription' ? 'ChatGPT plan' : modelProviderNames[target.provider];
        const choice = cedarModelChoice.safeParse({
          connectionId: row.id,
          modelId: opaque([
            'cedar-model-choice-v1',
            fingerprint,
            definition.spec,
            id,
            name,
            providerName,
            target,
            efforts,
          ]),
          name,
          provider: target.provider,
          providerName,
          origin: target.origin,
          efforts,
        });
        if (!choice.success) continue;
        const display = JSON.stringify([
          providerName,
          target.origin,
          name.normalize('NFC').toLowerCase(),
        ]);
        entries.set(display, entries.has(display) ? null : { choice: choice.data, rawId: id });
      }
    }
    const offered = [...entries.values()].flatMap((entry) => (entry ? [entry] : []));
    if (current) {
      const selected = offered.findIndex(
        ({ choice, rawId }) =>
          state.selection?.connectionId === choice.connectionId &&
          state.selection.modelId === rawId,
      );
      if (selected >= 0) {
        const [entry] = offered.splice(selected, 1);
        offered.unshift(entry);
        current = { ...current, modelId: entry.choice.modelId };
      }
    }
    const visible = offered.slice(0, cedarModelChoiceLimit);
    const snapshot = cedarModelSnapshot.parse({
      version: 1,
      selection: current,
      choices: visible.map(({ choice }) => choice),
    });
    if (Buffer.byteLength(JSON.stringify(snapshot)) > cedarModelPayloadLimit)
      throw new Error('Cedar model list is unavailable.');
    return { snapshot, visible };
  };
}
