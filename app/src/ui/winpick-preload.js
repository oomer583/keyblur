const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('wp', { onWins: (f) => ipcRenderer.on('wins', (_e, l) => f(l)), pick: (i) => ipcRenderer.send('winpick', i), cancel: () => ipcRenderer.send('winpick-cancel') });
