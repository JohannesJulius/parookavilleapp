const { contextBridge, ipcRenderer, webUtils } = require('electron');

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
  clips: {
    pick: () => ipcRenderer.invoke('clips:pick'),
    probe: (files) => ipcRenderer.invoke('clips:probe', files),
    register: (id, file) => ipcRenderer.invoke('clips:register', id, file),
    exists: (file) => ipcRenderer.invoke('clips:exists', file),
    reveal: (file) => ipcRenderer.invoke('clips:reveal', file),
    pathForFile: (f) => webUtils.getPathForFile(f),
  },
  update: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: (cb) => ipcRenderer.on('update:status', (_e, s) => cb(s)),
  },
  version: () => ipcRenderer.invoke('app:version'),
  onSearchProgress: (cb) => ipcRenderer.on('yt:progress', (_e, p) => cb(p)),
});
