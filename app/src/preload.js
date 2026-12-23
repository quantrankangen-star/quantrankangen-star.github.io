const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('app', {
  call: (name, arg) => ipcRenderer.invoke('call', name, arg),
  on: (name, f) => ipcRenderer.on(name, (_e, v) => f(v)),
});
