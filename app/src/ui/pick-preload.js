const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('pk', {
  onList: (f) => ipcRenderer.on('list', (_e, l) => f(l)),
  choose: (id) => ipcRenderer.send('pick-choose', id),
  cancel: () => ipcRenderer.send('pick-cancel'),
});
