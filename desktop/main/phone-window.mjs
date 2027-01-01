import { BlockList } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const page = new URL('./phone.html', import.meta.url).href;
const channel = 'nod:phone';
const local = new BlockList();
local.addSubnet('10.0.0.0', 8);
local.addSubnet('172.16.0.0', 12);
local.addSubnet('192.168.0.0', 16);
const tailscale = new BlockList();
tailscale.addSubnet('100.64.0.0', 10);

function addresses() {
  const result = new Map();
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (!entry || entry.internal || entry.family !== 'IPv4') continue;
    const { address } = entry;
    if (local.check(address)) result.set(address, 'Local network');
    if (tailscale.check(address)) result.set(address, 'Tailscale');
  }
  return [...result].map(([address, label]) => ({ address, label }));
}

function perform(server, action, args, revokeId) {
  const state = server.snapshot();
  if (action === 'snapshot' && !args.length) return state;
  if (revokeId) {
    if (action !== 'revoke' || args.length !== 1 || args[0] !== revokeId || state.expiresAt)
      return null;
    return server.revoke(revokeId);
  }
  if (action === 'start' && !args.length) return state.pending ? state : server.startPairing(true);
  const [id, matches] = args;
  if (typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
    if (action === 'approve' && args.length === 2 && matches === true)
      return state.pending?.id === id ? server.approve(id) : state;
    if (action === 'reject' && args.length === 1)
      return state.pending?.id === id ? server.reject(id) : state;
  }
  return null;
}

export function showPhoneView({
  window,
  server,
  revokeId,
  rendererSecurity,
  WebContentsView,
  onClose,
}) {
  const view = new WebContentsView({
    webPreferences: {
      ...rendererSecurity,
      partition: 'nod-phone',
      preload: fileURLToPath(new URL('../preload/phone.cjs', import.meta.url)),
      devTools: false,
    },
  });
  const host = window.webContents;
  const contents = view.webContents;
  const { ipc } = contents;
  let closed = false;
  function resize() {
    const [width, height] = window.getContentSize();
    view.setBounds({ x: 0, y: 0, width, height });
  }
  function focus() {
    if (!closed && !contents.isDestroyed()) contents.focus();
  }
  function navigate({ isMainFrame }) {
    if (isMainFrame) close();
  }
  function close() {
    if (closed) return;
    closed = true;
    onClose();
    window.off('resize', resize);
    window.off('focus', focus);
    window.off('hide', close);
    window.off('closed', close);
    host.off('focus', focus);
    host.off('did-start-navigation', navigate);
    host.off('render-process-gone', close);
    host.off('destroyed', close);
    ipc.removeHandler(channel);
    if (!revokeId) server.cancelPairing();
    if (!window.isDestroyed()) window.contentView.removeChildView(view);
    if (!contents.isDestroyed()) contents.close();
    if (!window.isDestroyed() && window.isFocused() && !host.isDestroyed() && !host.isCrashed())
      host.focus();
  }
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => event.preventDefault());
  contents.on('will-redirect', (event) => event.preventDefault());
  contents.once('render-process-gone', close);
  contents.once('destroyed', close);
  contents.once('did-finish-load', focus);
  ipc.handle(channel, (event, action, ...args) => {
    if (
      closed ||
      event.sender !== contents ||
      event.senderFrame !== contents.mainFrame ||
      event.senderFrame?.url !== page
    )
      return { error: 'Unauthorized request.' };
    if (action === 'close' && !args.length) return close();
    try {
      const state = perform(server, action, args, revokeId);
      if (!state) return { error: 'Invalid pairing request.' };
      if (revokeId) return { device: state.devices.find(({ id }) => id === revokeId) ?? null };
      const { label, code, pending, expiresAt } = state;
      return {
        label,
        code,
        pending,
        expiresAt,
        paired: action === 'approve' && state.devices.some(({ id }) => id === args[0]),
        addresses: code ? addresses() : [],
      };
    } catch (error) {
      const reason = /^E[A-Z0-9_]{1,24}$/.test(error.code) ? ` (${error.code})` : '';
      return { error: `Couldn’t update iPhone access${reason}.` };
    }
  });
  window.on('resize', resize);
  window.on('focus', focus);
  window.once('hide', close);
  window.once('closed', close);
  host.on('focus', focus);
  host.on('did-start-navigation', navigate);
  host.once('render-process-gone', close);
  host.once('destroyed', close);
  try {
    view.setBackgroundColor('#00000000');
    resize();
    window.contentView.addChildView(view);
    focus();
    void contents.loadURL(page).catch(close);
  } catch (error) {
    close();
    throw error;
  }
  return { close, focus };
}
