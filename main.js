const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { searchAll } = require('./youtube');
const setupPlayer = require('./player-main');
const setupUpdater = require('./updater');
const clips = require('./clips');

let win;
let server;

// Lets a separate data folder be used, e.g. for testing without touching your timetable.
if (process.env.PV_USER_DATA) app.setPath('userData', process.env.PV_USER_DATA);

// It's a music player: let sets start (and "Stage radio" continue) without a click.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const storePath = () => path.join(app.getPath('userData'), 'parookaville-sets.json');

// id -> file path of your own videos, so the player can stream only those files.
const mediaFiles = new Map();
function indexMedia(data) {
  for (const s of Object.values((data && data.sets) || {})) if (s.kind === 'clip' && s.file) mediaFiles.set(s.id, s.file);
}

function readStore() {
  try {
    const data = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    indexMedia(data);
    return data;
  } catch {
    return null;
  }
}

function writeStore(data) {
  indexMedia(data);
  const p = storePath();
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, p);
}

// The UI is served from a tiny local web server instead of file:// so that
// embedded YouTube players get a proper origin/referrer and actually play.
function startServer() {
  const root = path.join(__dirname, 'renderer');
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
  };
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const media = p.match(/^\/media\/([\w-]+)$/);
      if (media) {
        const file = mediaFiles.get(media[1]);
        if (!file) {
          res.writeHead(404);
          return res.end();
        }
        return clips.serveMedia(req, res, file);
      }
      if (p === '/') p = '/index.html';
      const file = path.normalize(path.join(root, p));
      if (!file.startsWith(root)) {
        res.writeHead(403);
        return res.end();
      }
      fs.readFile(file, (err, buf) => {
        if (err) {
          res.writeHead(404);
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
        res.end(buf);
      });
    });
    // Fixed port first (keeps the origin stable), random port as fallback.
    server.once('error', () => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    server.listen(48231, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function createWindow() {
  const port = await startServer();
  const isMac = process.platform === 'darwin';
  win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#0b0a12',
    title: 'Parookaville Sets',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 18, y: 18 },
    titleBarOverlay: isMac ? undefined : { color: '#0b0a12', symbolColor: '#e9e6f5', height: 44 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.loadURL(`http://127.0.0.1:${port}/`);
}

ipcMain.handle('store:load', () => readStore());
ipcMain.handle('store:save', (_e, data) => writeStore(data));
ipcMain.handle('store:path', () => storePath());
ipcMain.handle('open:external', (_e, url) => {
  if (/^https:\/\//.test(url)) shell.openExternal(url);
});
ipcMain.handle('yt:search', async (e, { queries, minSeconds, pages }) => {
  return searchAll(queries, {
    minSeconds,
    pages,
    onProgress: (p) => e.sender.send('yt:progress', p),
  });
});

ipcMain.handle('clips:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import your videos',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Videos', extensions: clips.VIDEO_EXT }],
  });
  return r.canceled ? [] : r.filePaths.map(clips.probe);
});
ipcMain.handle('clips:probe', (_e, files) =>
  (files || []).filter((f) => new RegExp(`\\.(${clips.VIDEO_EXT.join('|')})$`, 'i').test(f)).map(clips.probe)
);
ipcMain.handle('clips:register', (_e, id, file) => {
  if (/^clip-[\w-]+$/.test(id) && typeof file === 'string') mediaFiles.set(id, file);
});
ipcMain.handle('clips:exists', (_e, file) => typeof file === 'string' && fs.existsSync(file));
ipcMain.handle('clips:reveal', (_e, file) => {
  if (typeof file === 'string' && fs.existsSync(file)) shell.showItemInFolder(file);
});
ipcMain.handle('app:version', () => app.getVersion());

setupPlayer(ipcMain, () => win);
setupUpdater(ipcMain, () => win, app);

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (server) server.close();
  app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
