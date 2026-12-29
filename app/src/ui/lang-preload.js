const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kl', { pick: (l) => ipcRenderer.send('lang-pick', l) });
