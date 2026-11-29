const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('klarNative', {
  initial: () => ipcRenderer.invoke('initial'),
  open: () => ipcRenderer.invoke('open'),
  save: (path, data) => ipcRenderer.invoke('save', path, data),
  saveAs: (name, data) => ipcRenderer.invoke('saveAs', name, data),
  setTitle: t => ipcRenderer.send('title', t),
  onOpen: cb => ipcRenderer.on('open-file', (_e, f) => cb(f)),
});
