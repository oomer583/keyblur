const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kb', {
  onScanning: (f) => ipcRenderer.on('scanning', f),
  onReady: (f) => ipcRenderer.on('ready', (_e, d) => f(d)),
  toggle: (id) => ipcRenderer.invoke('toggle', id),
  addBox: (b) => ipcRenderer.invoke('addbox', b),
  save: (n) => ipcRenderer.invoke('save', n),
  recent: () => ipcRenderer.invoke('recent'),
  edit: (d) => ipcRenderer.invoke('edit', d),
  copy: () => ipcRenderer.invoke('copy'),
  newShot: () => ipcRenderer.send('newshot'),
  wm: (d) => ipcRenderer.invoke('wm', d),
  openFolder: () => ipcRenderer.send('open-folder'),
  settings: () => ipcRenderer.invoke('cfg-get'),
  setSettings: (s) => ipcRenderer.invoke('cfg-set', s),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  close: () => ipcRenderer.send('close'),
});
