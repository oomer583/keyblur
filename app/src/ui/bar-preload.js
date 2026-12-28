const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', { act: (a) => ipcRenderer.send('bar-act', a) });
