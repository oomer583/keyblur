const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', { act: (a) => ipcRenderer.send('bar-act', a), resize: (extra) => ipcRenderer.send('bar-resize', extra) });
