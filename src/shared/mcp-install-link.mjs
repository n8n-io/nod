export function parseMcpInstallParams(params) {
  const rawUrl = params.get('url')?.trim() ?? '';
  if (!rawUrl || rawUrl.length > 2048) return null;
  let endpoint;
  try {
    endpoint = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    endpoint.href.length > 2048 ||
    (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') ||
    !endpoint.hostname ||
    endpoint.username ||
    endpoint.password
  )
    return null;
  const name = (params.get('name')?.trim() || endpoint.hostname).slice(0, 80);
  return { name, url: endpoint.href };
}

export function mcpInstallPath(prefill) {
  const params = new URLSearchParams({
    mcpInstall: '1',
    name: prefill.name,
    url: prefill.url,
  });
  return `/apps?${params.toString()}`;
}

export function parseMcpInstallSearch(search) {
  if (typeof search !== 'string' || search.includes('#')) return null;
  const params = new URLSearchParams(search);
  if (params.get('mcpInstall') !== '1') return null;
  return parseMcpInstallParams(params);
}

export function mcpInstallTarget(value) {
  if (typeof value !== 'string') return null;
  let link;
  try {
    link = new URL(value);
  } catch {
    return null;
  }
  if (
    link.protocol !== 'nod:' ||
    link.hostname !== 'mcp' ||
    link.pathname !== '/install' ||
    link.username ||
    link.password ||
    link.port ||
    link.hash
  )
    return null;
  return parseMcpInstallParams(link.searchParams);
}

export function mcpInstallOpenPath(value) {
  const target = mcpInstallTarget(value);
  return target ? mcpInstallPath(target) : null;
}
