const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  load: () => ipcRenderer.invoke('store:load'),
  save: (data) => ipcRenderer.invoke('store:save', data),
  dataPath: () => ipcRenderer.invoke('store:path'),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  search: (opts) => ipcRenderer.invoke('yt:search', opts),
  player: {
    load: (id, start) => ipcRenderer.invoke('player:load', { id, start }),
    state: () => ipcRenderer.invoke('player:state'),
    cmd: (cmd, arg) => ipcRenderer.invoke('player:cmd', cmd, arg),
    bounds: (b) => ipcRenderer.send('player:bounds', b),
  },
  onSearchProgress: (cb) => ipcRenderer.on('yt:progress', (_e, p) => cb(p)),
});
