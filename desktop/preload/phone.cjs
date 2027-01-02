const { contextBridge, ipcRenderer } = require('electron');

const invoke = (...args) => ipcRenderer.invoke('nod:phone', ...args);
contextBridge.exposeInMainWorld('nodPhone', {
  close: () => invoke('close'),
  snapshot: () => invoke('snapshot'),
  start: () => invoke('start'),
  approve: (id, matches) => invoke('approve', id, matches),
  reject: (id) => invoke('reject', id),
  revoke: (id) => invoke('revoke', id),
});
