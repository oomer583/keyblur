const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ks', {
  get: () => ipcRenderer.invoke('cfg-get'),
  set: (c) => ipcRenderer.invoke('cfg-set', c),
  pick: () => ipcRenderer.invoke('pick-folder'),
  open: () => ipcRenderer.send('open-folder'),
});
