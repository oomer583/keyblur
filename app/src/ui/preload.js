const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kb', {
  onScanning: (f) => ipcRenderer.on('scanning', f),
  onReady: (f) => ipcRenderer.on('ready', (_e, d) => f(d)),
  toggle: (id) => ipcRenderer.invoke('toggle', id),
  save: (n) => ipcRenderer.invoke('save', n),
  recent: () => ipcRenderer.invoke('recent'),
  edit: (d) => ipcRenderer.invoke('edit', d),
  copy: () => ipcRenderer.invoke('copy'),
  newShot: () => ipcRenderer.send('newshot'),
  close: () => ipcRenderer.send('close'),
});
