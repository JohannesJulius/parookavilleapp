// Plays sets on the regular YouTube watch page inside a native view.
// Most festival sets have embedding switched off (error 150), so the
// embedded player can't be used; the watch page plays everything.
const { WebContentsView, session, shell, app } = require('electron');

const YT_CSS = `
html, body { overflow: hidden !important; background: #000 !important; }
#masthead-container, #secondary, #below, #chat, #related, ytd-mealbar-promo-renderer,
ytd-popup-container, tp-yt-paper-dialog, ytd-consent-bump-v2-lightbox { display: none !important; }
#movie_player { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
  max-width: none !important; max-height: none !important; z-index: 2000 !important; background: #000 !important; }
#movie_player video { width: 100vw !important; height: 100vh !important; left: 0 !important; top: 0 !important; object-fit: contain !important; }
#movie_player .ytp-chrome-bottom { width: calc(100vw - 24px) !important; left: 12px !important; }
`;

const STATE_JS = `(() => {
  const p = document.querySelector('#movie_player');
  const v = p && p.querySelector('video');
  const id = new URLSearchParams(location.search).get('v');
  if (!v) return { id, loading: true };
  return { id, t: v.currentTime, d: v.duration || 0, paused: v.paused, ended: v.ended,
    ad: p.classList.contains('ad-showing'), err: !!document.querySelector('#movie_player .ytp-error') && !v.duration };
})()`;

const seekJs = (start) => `(async () => {
  for (let i = 0; i < 300; i++) {
    const p = document.querySelector('#movie_player');
    const v = p && p.querySelector('video');
    if (v && v.duration > 0 && !p.classList.contains('ad-showing')) {
      if (Math.abs(v.currentTime - ${start}) > 5) v.currentTime = ${start};
      v.play().catch(() => {});
      return true;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
})()`;

module.exports = function setupPlayer(ipcMain, getWin) {
  let view = null;
  let bounds = { x: 0, y: 0, width: 0, height: 0 };
  let expected = null;
  let seen = false;

  const pageId = (url) => {
    try { return new URL(url).searchParams.get('v'); } catch { return null; }
  };

  async function ensure() {
    if (view) return view;
    const ses = session.fromPartition('persist:youtube');
    // Answer the EU cookie banner with "reject all" so the video shows right away.
    await ses.cookies.set({
      url: 'https://www.youtube.com', name: 'SOCS', value: 'CAI', domain: '.youtube.com', path: '/',
      secure: true, sameSite: 'lax', expirationDate: Math.floor(Date.now() / 1000) + 3600 * 24 * 365,
    });
    view = new WebContentsView({ webPreferences: { session: ses, backgroundThrottling: false } });
    view.setBackgroundColor('#000000');
    view.webContents.setUserAgent(app.userAgentFallback.replace(/ Electron\/\S+/, '').replace(/ parookaville-sets\/\S+/i, ''));
    view.webContents.setAudioMuted(false);
    view.webContents.on('dom-ready', () => view.webContents.insertCSS(YT_CSS).catch(() => {}));
    const onNav = (_e, url) => { if (expected && pageId(url) === expected.id) seen = true; };
    view.webContents.on('did-navigate', onNav);
    view.webContents.on('did-navigate-in-page', onNav);
    view.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    getWin().contentView.addChildView(view);
    view.setBounds(bounds);
    return view;
  }

  const run = (js) => (view ? view.webContents.executeJavaScript(js, true).catch(() => null) : Promise.resolve(null));

  ipcMain.on('player:bounds', (_e, b) => {
    bounds = {
      x: Math.round(b.x), y: Math.round(b.y),
      width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)),
    };
    if (view) view.setBounds(bounds);
  });

  ipcMain.handle('player:load', async (_e, { id, start }) => {
    const v = await ensure();
    expected = { id, start };
    seen = false;
    v.webContents.loadURL(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}&t=${start}s`).catch(() => {});
    v.webContents.once('dom-ready', () => run(seekJs(Number(start) || 0)));
  });

  ipcMain.handle('player:state', async () => {
    if (!view || !expected) return null;
    const st = await run(STATE_JS);
    if (!st) return { loading: true };
    if (st.id === expected.id) seen = true;
    if (!seen) return { loading: true };
    return { ...st, drifted: st.id !== expected.id };
  });

  ipcMain.handle('player:cmd', (_e, cmd, arg) => {
    if (cmd === 'play') return run(`document.querySelector('#movie_player video')?.play()`);
    if (cmd === 'pause') return run(`document.querySelector('#movie_player video')?.pause()`);
    if (cmd === 'seek') return run(`(() => { const v = document.querySelector('#movie_player video'); if (v) v.currentTime = ${Number(arg) || 0}; })()`);
  });
};
