const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kb', {
  onScanning: (f) => ipcRenderer.on('scanning', f),
  onReady: (f) => ipcRenderer.on('ready', (_e, d) => f(d)),
  toggle: (id) => ipcRenderer.invoke('toggle', id),
  save: () => ipcRenderer.invoke('save'),
  close: () => ipcRenderer.send('close'),
});
