const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', { act: (a) => ipcRenderer.send('bar-act', a), resize: (extra) => ipcRenderer.send('bar-resize', extra), onMode: (f) => ipcRenderer.on('mode', (_e, m) => f(m)) });
