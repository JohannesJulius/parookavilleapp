// Checks the GitHub releases of the app for a newer version, downloads it in
// the background and installs it when the app restarts.
const { autoUpdater } = require('electron-updater');

module.exports = function setupUpdater(ipcMain, getWin, app) {
  let status = { state: 'idle', version: app.getVersion() };
  const set = (s) => {
    status = { ...status, ...s };
    const w = getWin();
    if (w && !w.isDestroyed()) w.webContents.send('update:status', status);
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
  autoUpdater.on('update-available', (i) => set({ state: 'downloading', next: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => set({ state: 'current', checkedAt: Date.now() }));
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => set({ state: 'ready', next: i.version }));
  autoUpdater.on('error', (e) => set({ state: 'error', error: String((e && e.message) || e).split('\n')[0] }));

  const check = () => {
    if (!app.isPackaged) return set({ state: 'dev' });
    if (status.state === 'downloading' || status.state === 'ready') return;
    autoUpdater.checkForUpdates().catch((e) => set({ state: 'error', error: e.message }));
  };

  ipcMain.handle('update:status', () => status);
  ipcMain.handle('update:check', () => {
    check();
    return status;
  });
  ipcMain.handle('update:install', () => autoUpdater.quitAndInstall(false, true));

  // First check shortly after start, then every 4 hours.
  setTimeout(check, 5000);
  setInterval(check, 4 * 3600 * 1000);
};
