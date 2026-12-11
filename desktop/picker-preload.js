// Ponte segura entre o seletor de tela e o aplicativo
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('picker', {
  get: () => ipcRenderer.invoke('picker:get'),
  done: (result) => ipcRenderer.send('picker:done', result)
});
