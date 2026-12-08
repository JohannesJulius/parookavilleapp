/* Parookaville Sets — renderer */
const bridge = window.api || {
  // Fallback so the UI can be opened in a plain browser for a look.
  platform: 'web',
  load: async () => JSON.parse(localStorage.getItem('pv') || 'null'),
  save: async (d) => localStorage.setItem('pv', JSON.stringify(d)),
  dataPath: async () => 'localStorage',
  openExternal: async (u) => window.open(u),
  search: async () => ({ results: [], errors: ['Search only works inside the desktop app'] }),
  onSearchProgress: () => {},
};

const DAYS = [
  { id: 'thu', label: 'Thursday', short: 'Thu' },
  { id: 'fri', label: 'Friday', short: 'Fri' },
  { id: 'sat', label: 'Saturday', short: 'Sat' },
  { id: 'sun', label: 'Sunday', short: 'Sun' },
];
const DEFAULT_STAGES = ['Mainstage'];
const PX_PER_MIN = 1.7;
const DAY_ROLLOVER_H = 8; // times before 08:00 belong to the previous festival night

let state;
let view = 'inbox';
const ui = { ttYear: null, ttDay: null, inboxQuery: '', inboxSort: 'new', lib: { q: '', year: '', stage: '' }, tuneTime: '22:00', tuneStage: '' };
let searching = false;

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toMin(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (isNaN(h)) return null;
  return (h < DAY_ROLLOVER_H ? h + 24 : h) * 60 + (m || 0);
}
function fromMin(min) {
  min = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}
function fmtDur(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function hue(name) {
  let h = 0;
  for (const c of String(name || '').toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 360;
  const idx = state.stages.findIndex((s) => s.toLowerCase() === String(name).toLowerCase());
  const palette = [335, 28, 265, 190, 140, 50, 300, 210, 0, 95];
  return idx >= 0 ? palette[idx % palette.length] : h;
}
const dayLabel = (id) => (DAYS.find((d) => d.id === id) || {}).label || '';
const dayShort = (id) => (DAYS.find((d) => d.id === id) || {}).short || '';
const sets = () => Object.values(state.sets);
const isClip = (s) => s && s.kind === 'clip';
// Timetable sets (YouTube + blank slots). Your own videos are kept apart.
const sorted = () => sets().filter((s) => s.status === 'sorted' && !isClip(s));
const myClips = () => sets().filter((s) => isClip(s) && s.status === 'sorted');
const newClips = () => sets().filter((s) => isClip(s) && s.status === 'inbox');
const startMinOf = (s) => toMin(s.start) + (isClip(s) ? (s.sec || 0) / 60 : 0);
const SLOT_DEFAULT_MIN = 60;
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
// A blank slot without its own end time ends when the next slot on the same stage starts.
function smartEnd(s) {
  const st = toMin(s.start);
  const next = sorted()
    .filter((x) => x.id !== s.id && Number(x.year) === Number(s.year) && x.day === s.day && x.stage === s.stage && toMin(x.start) > st)
    .map((x) => toMin(x.start));
  return next.length ? Math.min(...next) : st + SLOT_DEFAULT_MIN;
}
const isAutoEnd = (s) => s.placeholder && !s.end;
const endMin = (s) => {
  const st = toMin(s.start);
  if (isClip(s)) return startMinOf(s) + Math.max(1, (s.duration || 60) / 60);
  if (isAutoEnd(s)) return smartEnd(s);
  let en = toMin(s.end);
  if (en == null) en = st + Math.round((s.duration || 3600) / 60);
  if (en <= st) en += 1440;
  return en;
};
const isComplete = (s) => s.artist && s.year && s.day && s.stage && s.start;

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => bridge.save(state), 250);
}

function toast(html, ms = 4000) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = html;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
  return el;
}

/* ---------- title parsing ---------- */
const NOISE = /\b(full|live|dj|hd|4k|official|video|set|mix|stream|aftermovie|recap|highlights?)\b/gi;
function guessArtist(title) {
  const cleaned = title.replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ');
  const parts = cleaned.split(/\s*[|│｜•·–—]\s*|\s+-\s+|\s+@\s+|\s*:\s+/);
  for (let p of parts) {
    p = p.replace(/\b(live\s+)?(at|@|from|on)\s+parookaville.*$/i, '');
    if (/parookaville/i.test(p)) continue;
    if (state.stages.some((s) => p.toLowerCase().includes(s.toLowerCase()))) continue;
    p = p.replace(/\b20\d\d\b/g, '').replace(NOISE, '').replace(/\s+/g, ' ').trim();
    if (p.length > 1) return p;
  }
  return '';
}
function guessYear(v) {
  const m = `${v.title} ${v.snippet || ''}`.match(/\b(20(1[5-9]|2\d))\b/);
  if (m) return Number(m[1]);
  const ago = (v.published || '').match(/(\d+)\s+year/);
  if (ago) return new Date().getFullYear() - Number(ago[1]);
  return '';
}
function guessStage(title) {
  return state.stages.find((s) => title.toLowerCase().includes(s.toLowerCase())) || '';
}
function guessDay(title) {
  const t = title.toLowerCase();
  if (/\b(thursday|donnerstag)\b/.test(t)) return 'thu';
  if (/\b(friday|freitag)\b/.test(t)) return 'fri';
  if (/\b(saturday|samstag)\b/.test(t)) return 'sat';
  if (/\b(sunday|sonntag)\b/.test(t)) return 'sun';
  return '';
}

/* ---------- search ---------- */
function buildQueries() {
  const qs = ['parookaville live set', 'parookaville full set', 'parookaville mainstage', 'parookaville dj set'];
  const now = new Date().getFullYear();
  for (let y = now; y >= 2015; y--) qs.push(`parookaville ${y} live set`, `parookaville ${y} full set`);
  (state.settings.extraQueries || '').split('\n').map((s) => s.trim()).filter(Boolean).forEach((q) => qs.push(q));
  return [...new Set(qs)];
}

async function runSearch() {
  if (searching) return;
  searching = true;
  renderStatus();
  if (view === 'inbox') render();
  try {
    const { results, errors } = await bridge.search({
      queries: buildQueries(),
      minSeconds: state.settings.minMinutes * 60,
      pages: state.settings.pages,
    });
    let added = 0;
    for (const v of results) {
      const existing = state.sets[v.id];
      if (existing) {
        Object.assign(existing, { title: v.title, channel: v.channel, duration: v.duration || existing.duration, thumb: v.thumb });
        continue;
      }
      state.sets[v.id] = {
        id: v.id, title: v.title, channel: v.channel, duration: v.duration, published: v.published,
        thumb: v.thumb, status: 'inbox', addedAt: Date.now(),
        artist: guessArtist(v.title), year: guessYear(v), day: guessDay(v.title), stage: guessStage(v.title), start: '', end: '',
      };
      added++;
    }
    state.settings.lastSearch = Date.now();
    save();
    if (added) toast(`<b>${added}</b> new set${added > 1 ? 's' : ''} landed in your inbox`);
    else toast('Search finished — nothing new');
    if (errors.length && !results.length) toast(`Search problem: ${esc(errors[0])}`, 7000);
  } catch (e) {
    toast(`Search failed: ${esc(e.message)}`, 7000);
  }
  searching = false;
  renderStatus();
  render();
}

bridge.onSearchProgress((p) => {
  const el = $('#search-status');
  if (!searching) return;
  el.innerHTML = `<span class="spin"></span>Searching YouTube… ${p.done}/${p.total}<br><span style="color:var(--dim)">${p.found} matching videos</span>`;
});

function renderStatus() {
  const el = $('#search-status');
  if (searching) {
    el.innerHTML = '<span class="spin"></span>Searching YouTube…';
    return;
  }
  const t = state.settings.lastSearch;
  el.innerHTML = t ? `Last search ${new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : '';
}

/* ---------- rendering ---------- */
function renderCounts() {
  const all = sets();
  $('#c-inbox').textContent = all.filter((s) => s.status === 'inbox' && !isClip(s)).length || '';
  $('#c-sorted').textContent = sorted().length || '';
  const toSort = newClips().length;
  $('#c-clips').textContent = toSort || myClips().length || '';
  $('#c-clips').classList.toggle('hot', !!toSort);
  $('#c-hidden').textContent = all.filter((s) => s.status === 'hidden').length || '';
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#stages-dl').innerHTML = allStages().map((s) => `<option value="${esc(s)}">`).join('');
}

function allStages() {
  const used = new Set(sets().map((s) => s.stage).filter(Boolean));
  const list = [...state.stages];
  for (const s of used) if (!list.some((x) => x.toLowerCase() === s.toLowerCase())) list.push(s);
  return list;
}

function render() {
  renderCounts();
  const main = $('#main');
  const scroll = main.scrollTop;
  main.innerHTML = ({ inbox: renderInbox, timetable: renderTimetable, library: renderLibrary, hidden: renderHidden, settings: renderSettings, clips: renderClips }[view])();
  main.scrollTop = scroll;
  if (view === 'timetable') {
    scrollTimetableToNow();
    tick();
  }
  if (view === 'clips' || view === 'timetable') queueThumbs();
  if (view === 'settings') drawUpdate();
}

function formFields(s) {
  const dayOpts = ['<option value="">—</option>', ...DAYS.map((d) => `<option value="${d.id}" ${s.day === d.id ? 'selected' : ''}>${d.label}</option>`)].join('');
  const miss = (v) => (v ? '' : 'missing');
  return `
    <div class="form">
      <label>Artist<input class="input ${miss(s.artist)}" data-f="artist" value="${esc(s.artist)}" placeholder="Who played?"></label>
      <label>Year<input class="input ${miss(s.year)}" data-f="year" type="number" min="2015" max="2100" value="${esc(s.year)}"></label>
      <label>Day<select class="input ${miss(s.day)}" data-f="day">${dayOpts}</select></label>
      <label>Stage<input class="input ${miss(s.stage)}" data-f="stage" list="stages-dl" value="${esc(s.stage)}" placeholder="Stage"></label>
      <label>Start<input class="input ${miss(s.start)}" data-f="start" type="time" value="${esc(s.start)}"></label>
      <label><span>End${s.placeholder ? ' <span class="auto-hint">empty = auto</span>' : ''}</span><input class="input" data-f="end" type="time" value="${esc(s.end)}"></label>
    </div>`;
}

function renderInbox() {
  const q = ui.inboxQuery.toLowerCase();
  let list = sets().filter((s) => s.status === 'inbox' && !isClip(s) && (!q || `${s.title} ${s.channel} ${s.artist}`.toLowerCase().includes(q)));
  if (ui.inboxSort === 'new') list.sort((a, b) => b.addedAt - a.addedAt || a.title.localeCompare(b.title));
  else if (ui.inboxSort === 'year') list.sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title));
  else list.sort((a, b) => (a.artist || a.title).localeCompare(b.artist || b.title));

  const head = `
    <div class="page-head">
      <div><h1>Inbox</h1><div class="sub">Sets found on YouTube. Give each one a day, stage and start time to put it in the timetable.</div></div>
      <div class="spacer"></div>
      <div class="toolbar">
        <input class="input" id="inbox-q" placeholder="Filter…" value="${esc(ui.inboxQuery)}" style="width:180px">
        <select class="input" id="inbox-sort">
          <option value="new" ${ui.inboxSort === 'new' ? 'selected' : ''}>Newest found</option>
          <option value="year" ${ui.inboxSort === 'year' ? 'selected' : ''}>By year</option>
          <option value="artist" ${ui.inboxSort === 'artist' ? 'selected' : ''}>By artist</option>
        </select>
        <button class="btn primary" data-action="search" ${searching ? 'disabled' : ''}>${searching ? 'Searching…' : '⟳ Search YouTube'}</button>
      </div>
    </div>`;

  if (!list.length) {
    return head + `<div class="empty"><div class="big">${searching ? '📡' : '🎪'}</div><h3>${searching ? 'Scanning YouTube for sets…' : q ? 'Nothing matches that filter' : 'Inbox zero'}</h3>
      <div>${searching ? 'New finds appear here when the search is done.' : 'Everything is sorted. Search again to look for new uploads.'}</div></div>`;
  }

  return head + `<div class="inbox-list">${list.map((s) => `
    <div class="card ${player.current === s.id ? 'playing' : ''}" data-id="${s.id}">
      <div class="thumb" data-action="play"><img loading="lazy" src="${esc(s.thumb)}"><span class="dur">${fmtDur(s.duration)}</span><div class="playov">▶</div></div>
      <div class="info">
        <div class="title">${esc(s.title)}</div>
        <div class="meta">${esc(s.channel)}${s.published ? ' · ' + esc(s.published) : ''} · <a data-action="yt">YouTube ↗</a></div>
        ${formFields(s)}
        ${matchingSlot(s) ? `<div class="slot-match">Fills your blank slot <b>${esc(matchingSlot(s).artist)}</b> · ${esc(matchingSlot(s).stage)} · ${dayLabel(matchingSlot(s).day)} ${matchingSlot(s).year} ${matchingSlot(s).start} <button class="btn sm primary" data-action="fill-slot">Use this video</button></div>` : ''}
      </div>
      <div class="actions">
        <button class="btn primary" data-action="file">Add to timetable</button>
        <button class="btn ghost" data-action="hide">Dismiss</button>
      </div>
    </div>`).join('')}</div>`;
}

function ttData() {
  const all = sorted();
  const clipsAll = myClips().filter((c) => c.day && c.stage);
  const both = [...all, ...clipsAll];
  const years = [...new Set(both.map((s) => Number(s.year)))].sort((a, b) => b - a);
  if (!years.includes(Number(ui.ttYear))) ui.ttYear = years[0] ?? null;
  const yearItems = both.filter((s) => Number(s.year) === Number(ui.ttYear));
  const days = DAYS.filter((d) => yearItems.some((s) => s.day === d.id));
  if (!days.some((d) => d.id === ui.ttDay)) ui.ttDay = days[0]?.id ?? null;
  const daySets = all.filter((s) => Number(s.year) === Number(ui.ttYear) && s.day === ui.ttDay);
  const dayClips = clipsAll.filter((s) => Number(s.year) === Number(ui.ttYear) && s.day === ui.ttDay);
  const order = allStages();
  const stages = [...new Set([...daySets, ...dayClips].map((s) => s.stage))].sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
  });
  return { years, days, daySets, dayClips, stages };
}

function renderTimetable() {
  const { years, days, daySets, dayClips, stages } = ttData();
  const items = [...daySets, ...dayClips];
  const head = `<div class="page-head"><div><h1>Timetable</h1><div class="sub">Click anywhere in a set to start playing from that moment. Double-click an empty spot to add a blank slot.</div></div>
    <div class="spacer"></div><div class="toolbar"><button class="btn" data-action="add-slot">＋ Blank slot</button></div></div>`;
  if (!years.length) {
    return head + `<div class="empty"><div class="big">🗓️</div><h3>Your timetable is empty</h3><div>Sort sets from the inbox — give them a day, stage and start time — and they show up here.</div>
      <div style="margin-top:16px"><button class="btn primary" data-nav="inbox">Go to inbox</button></div></div>`;
  }
  if (!ui.tuneStage || !stages.includes(ui.tuneStage)) ui.tuneStage = '';

  const minT = Math.floor(Math.min(...items.map((s) => toMin(s.start))) / 60) * 60;
  const maxT = Math.ceil(Math.max(...items.map(endMin)) / 60) * 60;
  const height = (maxT - minT) * PX_PER_MIN;
  ui.ttRange = { minT, maxT };

  let lines = '';
  let hours = '';
  for (let t = minT; t <= maxT; t += 30) {
    const y = (t - minT) * PX_PER_MIN;
    lines += `<div class="tt-line ${t % 60 ? 'half' : ''}" style="top:${y}px"></div>`;
    if (t % 60 === 0) hours += `<div class="tt-hour" style="top:${y}px">${fromMin(t)}</div>`;
  }

  const cols = stages.map((stage) => {
    const blocks = daySets.filter((s) => s.stage === stage).map((s) => {
      const st = toMin(s.start), en = endMin(s);
      const top = (st - minT) * PX_PER_MIN, h = Math.max(28, (en - st) * PX_PER_MIN - 3);
      if (s.placeholder) {
        return `<div class="block slot" data-id="${s.id}" data-action="edit" style="--h:${hue(stage)};top:${top}px;height:${h}px" title="${esc(s.artist)} · no video yet${isAutoEnd(s) ? '\nEnd time follows the next slot on this stage' : ''}">
        <div class="a">${esc(s.artist)}</div><div class="t">${s.start} – ${fromMin(en)}${isAutoEnd(s) ? ' <span class="auto">auto</span>' : ''}</div><div class="slot-tag">No video yet</div></div>`;
      }
      return `<div class="block ${player.current === s.id ? 'playing' : ''}" data-id="${s.id}" data-action="tt-play" style="--h:${hue(stage)};top:${top}px;height:${h}px" title="${esc(s.artist)} · ${s.start}–${fromMin(en)}\n${esc(s.title)}">
        <div class="bprog"></div><div class="hoverline"></div><div class="hovertime"></div>
        <div class="a">${esc(s.artist)}</div><div class="t">${s.start} – ${fromMin(en)}</div></div>`;
    }).join('');
    const marks = dayClips.filter((c) => c.stage === stage).map((c) => {
      const top = (startMinOf(c) - minT) * PX_PER_MIN;
      const h = Math.max(22, ((c.duration || 60) / 60) * PX_PER_MIN);
      return `<div class="clipmark ${player.current === c.id ? 'playing' : ''}" data-id="${c.id}" data-action="play" style="top:${top}px;height:${h}px" title="Your video · ${clipTime(c)} · ${fmtDur(c.duration)}${clipArtist(c) ? ' · ' + esc(clipArtist(c)) : ''}">
        <span class="cm-ico">●</span><span class="cm-t">${clipTime(c)}</span></div>`;
    }).join('');
    return `<div class="tt-col" data-stage="${esc(stage)}" style="height:${height}px">${lines}${blocks}${marks}</div>`;
  }).join('');

  const tmpl = `64px repeat(${stages.length}, minmax(190px, 1fr))`;
  return head + `
    <div class="tt-controls">
      <div class="seg">${years.map((y) => `<button data-year="${y}" class="${y === Number(ui.ttYear) ? 'on' : ''}">${y}</button>`).join('')}</div>
      <div class="seg">${days.map((d) => `<button data-day="${d.id}" class="${d.id === ui.ttDay ? 'on' : ''}">${d.label}</button>`).join('')}</div>
      <div class="tunein">
        <span class="lbl">Tune in at</span>
        <input class="input" type="time" id="tune-time" value="${esc(ui.tuneTime)}">
        <select class="input" id="tune-stage"><option value="">any stage</option>${stages.map((s) => `<option ${s === ui.tuneStage ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <button class="btn primary" data-action="tune">▶ Play</button>
      </div>
    </div>
    <div class="tt-wrap" id="tt-wrap">
      <div class="tt" style="grid-template-columns:${tmpl}">
        <div class="tt-corner"></div>
        ${stages.map((s) => `<div class="tt-stage"><span class="dot" style="background:hsl(${hue(s)},85%,62%)"></span>${esc(s)}</div>`).join('')}
        <div class="tt-gutter" style="height:${height}px;position:sticky">${hours}</div>
        ${cols}
        <div class="nowline" id="nowline" style="display:none"></div>
      </div>
    </div>`;
}

function scrollTimetableToNow() {
  const wrap = $('#tt-wrap');
  const s = state.sets[player.current];
  if (!wrap || !s || !ui.ttRange || s.day !== ui.ttDay || Number(s.year) !== Number(ui.ttYear)) return;
  const y = (toMin(s.start) - ui.ttRange.minT) * PX_PER_MIN;
  wrap.scrollTop = Math.max(0, y - 120);
}

function renderLibrary() {
  const all = sorted();
  const years = [...new Set(all.map((s) => Number(s.year)))].sort((a, b) => b - a);
  const f = ui.lib;
  const list = all
    .filter((s) => (!f.year || Number(s.year) === Number(f.year)) && (!f.stage || s.stage === f.stage) && (!f.q || `${s.artist} ${s.title}`.toLowerCase().includes(f.q.toLowerCase())))
    .sort((a, b) => b.year - a.year || DAYS.findIndex((d) => d.id === a.day) - DAYS.findIndex((d) => d.id === b.day) || toMin(a.start) - toMin(b.start));
  const head = `
    <div class="page-head">
      <div><h1>Library</h1><div class="sub">${all.length} sorted set${all.length === 1 ? '' : 's'}</div></div>
      <div class="spacer"></div>
      <div class="toolbar">
        <input class="input" id="lib-q" placeholder="Search artist…" value="${esc(f.q)}" style="width:200px">
        <select class="input" id="lib-year"><option value="">All years</option>${years.map((y) => `<option ${Number(f.year) === y ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <select class="input" id="lib-stage"><option value="">All stages</option>${allStages().map((s) => `<option ${f.stage === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      </div>
    </div>`;
  if (!all.length) return head + `<div class="empty"><div class="big">📚</div><h3>No sorted sets yet</h3><div>Sets you file from the inbox are listed here.</div></div>`;
  return head + `<table class="lib"><thead><tr><th></th><th>Artist</th><th>Year</th><th>Day</th><th>Time</th><th>Stage</th><th>Length</th><th></th></tr></thead><tbody>
    ${list.map((s) => `<tr data-id="${s.id}" class="${player.current === s.id ? 'playing' : ''}">
      <td style="width:40px">${s.placeholder ? '<span class="slot-dot" title="No video yet">○</span>' : '<button class="icon-btn" data-action="play">▶</button>'}</td>
      <td class="artist">${esc(s.artist)}</td><td>${s.year}</td><td>${dayShort(s.day)}</td>
      <td>${s.start}–${fromMin(endMin(s))}</td>
      <td><span class="pill"><span class="dot" style="background:hsl(${hue(s.stage)},85%,62%)"></span>${esc(s.stage)}</span></td>
      <td>${s.placeholder ? '<span class="muted">no video yet</span>' : fmtDur(s.duration)}</td>
      <td class="row-actions"><button class="btn sm" data-action="edit">Edit</button> ${s.placeholder ? '' : '<button class="btn sm ghost" data-action="yt">↗</button>'}</td>
    </tr>`).join('')}</tbody></table>`;
}

function renderHidden() {
  const list = sets().filter((s) => s.status === 'hidden').sort((a, b) => a.title.localeCompare(b.title));
  const head = `<div class="page-head"><div><h1>Dismissed</h1><div class="sub">Videos you dismissed stay here so new searches don't bring them back.</div></div></div>`;
  if (!list.length) return head + `<div class="empty"><div class="big">🧹</div><h3>Nothing dismissed</h3></div>`;
  return head + `<div class="panel small-list">${list.map((s) => `<div class="row" data-id="${s.id}">
      <img loading="lazy" src="${esc(s.thumb)}"><div class="t"><div>${esc(s.title)}</div><div>${esc(s.channel)} · ${fmtDur(s.duration)}</div></div>
      <button class="btn sm" data-action="play">▶</button><button class="btn sm" data-action="restore">Back to inbox</button></div>`).join('')}</div>`;
}

function renderSettings() {
  const counts = {};
  sets().forEach((s) => s.stage && (counts[s.stage] = (counts[s.stage] || 0) + 1));
  return `
    <div class="page-head"><div><h1>Settings</h1><div class="sub">Stages, search and your data.</div></div></div>
    <div class="settings">
      <div class="panel">
        <h3>Stages</h3>
        <p class="hint">The order here is the column order in the timetable. Renaming a stage updates every set on it. New stage names you type in the inbox are added automatically.</p>
        <div id="stage-list">${allStages().map((s, i) => `<div class="stage-row" data-i="${i}">
          <span class="dot" style="background:hsl(${hue(s)},85%,62%)"></span>
          <input class="input" data-stage="${esc(s)}" value="${esc(s)}">
          <span class="n">${counts[s] || 0} sets</span>
          <button class="btn sm ghost" data-action="stage-up" title="Move up">↑</button>
          <button class="btn sm ghost danger" data-action="stage-del" title="Remove">✕</button></div>`).join('')}</div>
        <div class="stage-row"><input class="input" id="new-stage" placeholder="Add a stage…"><button class="btn" data-action="stage-add">Add</button></div>
      </div>
      <div class="panel">
        <h3>YouTube search</h3>
        <p class="hint">The app searches YouTube for Parookaville sets from every year when it starts (at most every 6 hours) and puts new finds in the inbox.</p>
        <label class="field"><span>Ignore videos shorter than (minutes)</span><input class="input" type="number" min="1" id="set-min" value="${state.settings.minMinutes}" style="width:120px"></label>
        <label class="field"><span>Result pages per search query</span><input class="input" type="number" min="1" max="10" id="set-pages" value="${state.settings.pages}" style="width:120px"></label>
        <label class="field"><span>Extra search queries (one per line)</span><textarea class="input" id="set-queries" placeholder="parookaville 2024 bill's factory&#10;parookaville afrojack">${esc(state.settings.extraQueries)}</textarea></label>
        <label class="toggle" style="margin-bottom:14px"><input type="checkbox" id="set-auto" ${state.settings.autoSearch ? 'checked' : ''}><span></span>Search automatically on start</label>
        <div><button class="btn primary" data-action="search" ${searching ? 'disabled' : ''}>⟳ Search now</button></div>
      </div>
      <div class="panel">
        <h3>App updates</h3>
        <p class="hint">The app checks for new versions on its own and installs them when you restart it.</p>
        <div id="update-box" class="update-box"></div>
      </div>
      <div class="panel">
        <h3>Your data</h3>
        <p class="hint">Everything is stored in one file on this computer:<br><code style="user-select:text" id="data-path"></code></p>
        <div class="toolbar">
          <button class="btn" data-action="export">Export backup</button>
          <label class="btn">Import backup<input type="file" accept=".json" id="import-file" hidden></label>
        </div>
      </div>
    </div>`;
}

/* ---------- actions ---------- */
function fileSet(id, card) {
  const s = state.sets[id];
  if (!isComplete(s)) {
    card?.querySelectorAll('.input').forEach((i) => i.classList.toggle('missing', !s[i.dataset.f] && i.dataset.f !== 'end'));
    toast('Fill in artist, year, day, stage and start time first');
    return false;
  }
  if (!s.end && s.duration) s.end = fromMin(toMin(s.start) + Math.round(s.duration / 60));
  s.status = 'sorted';
  learnStage(s.stage);
  for (const x of sorted()) {
    if (x.placeholder && Number(x.year) === Number(s.year) && x.day === s.day && x.stage === s.stage && x.start === s.start) delete state.sets[x.id];
  }
  save();
  return true;
}

function matchingSlot(s) {
  const a = norm(s.artist);
  if (!a) return null;
  return sorted().find((x) => x.placeholder && norm(x.artist) === a && (!s.year || Number(x.year) === Number(s.year))) || null;
}

function fillSlot(id) {
  const s = state.sets[id];
  const slot = matchingSlot(s);
  if (!slot) return;
  Object.assign(s, { year: slot.year, day: slot.day, stage: slot.stage, start: slot.start, status: 'sorted', _autoEnd: false });
  s.end = slot.end || (s.duration ? fromMin(toMin(slot.start) + Math.round(s.duration / 60)) : fromMin(endMin(slot)));
  delete state.sets[slot.id];
  save();
  return s;
}

function newSlot(prefill = {}) {
  return {
    id: 'slot-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    placeholder: true, status: 'sorted', title: '', channel: '', duration: 0, thumb: '', addedAt: Date.now(),
    artist: '', year: ui.ttYear || new Date().getFullYear(), day: ui.ttDay || 'sat', stage: '', start: '', end: '',
    ...prefill,
  };
}

function learnStage(name) {
  if (name && !state.stages.some((s) => s.toLowerCase() === name.toLowerCase())) state.stages.push(name);
}

function updateField(id, f, value, root) {
  const s = state.sets[id];
  if (f === 'year') value = value ? Number(value) : '';
  s[f] = value;
  if (isClip(s)) {
    if (f === 'start') s.sec = 0;
    if (f === 'stage' || f === 'day' || f === 'start' || f === 'year') {
      const a = root?.querySelector('[data-f="artist"]');
      if (a) a.placeholder = artistAt(s) || 'Unknown';
    }
    save();
    return;
  }
  if (f === 'start' && value && s.duration && (!s.end || s._autoEnd)) {
    s.end = fromMin(toMin(value) + Math.round(s.duration / 60));
    s._autoEnd = true;
    const endInput = root?.querySelector('[data-f="end"]');
    if (endInput) endInput.value = s.end;
  }
  if (f === 'end') s._autoEnd = false;
  save();
}

function openEdit(id, fresh) {
  setExpanded(false);
  const s = fresh || state.sets[id];
  id = s.id;
  const draft = { ...s };
  const slot = !!s.placeholder;
  const left = slot
    ? `${fresh ? '' : '<button class="btn ghost danger" data-action="m-delete">Delete slot</button>'}
       <button class="btn ghost" data-action="m-ytsearch">Search on YouTube ↗</button>`
    : `<button class="btn ghost" data-action="m-inbox">Move back to inbox</button>
       <button class="btn ghost danger" data-action="m-hide">Dismiss</button>`;
  $('#modal-root').innerHTML = `<div class="modal ${slot ? 'is-slot' : ''}" data-id="${id}">
      <h2>${slot ? (fresh ? 'New blank slot' : 'Blank slot') : 'Edit set'}</h2>
      <div class="meta">${slot ? 'A placeholder for a set that isn\'t on YouTube yet. Leave the end time empty and it ends when the next slot on the same stage starts.' : `${esc(s.title)} · ${fmtDur(s.duration)}`}</div>
      ${formFields(draft)}
      <div class="foot">
        ${left}
        <div class="spacer"></div>
        <button class="btn" data-action="m-cancel">Cancel</button>
        <button class="btn primary" data-action="m-save">Save</button>
      </div></div>`;
  const modal = $('.modal');
  modal.addEventListener('input', (e) => {
    const f = e.target.dataset.f;
    if (!f) return;
    draft[f] = f === 'year' ? Number(e.target.value) || '' : e.target.value;
    if (f === 'start' && draft.duration && !draft.placeholder && draft._autoEnd !== false) {
      draft.end = fromMin(toMin(draft.start) + Math.round(draft.duration / 60));
      modal.querySelector('[data-f="end"]').value = draft.end;
    }
    if (f === 'end') draft._autoEnd = false;
  });
  modal.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]')?.dataset.action;
    if (!a) return;
    if (a === 'm-ytsearch') {
      return bridge.openExternal(`https://www.youtube.com/results?search_query=${encodeURIComponent(`${draft.artist || ''} parookaville ${draft.year || ''}`.trim())}`);
    }
    if (a === 'm-save') {
      if (!isComplete(draft)) return toast('Fill in artist, year, day, stage and start time');
      Object.assign(s, draft);
      learnStage(s.stage);
      if (fresh) state.sets[s.id] = s;
      if (s.placeholder) { ui.ttYear = Number(s.year); ui.ttDay = s.day; }
    }
    if (a === 'm-delete') delete state.sets[id];
    if (a === 'm-inbox') s.status = 'inbox';
    if (a === 'm-hide') s.status = 'hidden';
    $('#modal-root').innerHTML = '';
    save();
    render();
  });
}

function setsAt(year, day, minute, stage) {
  return sorted().filter((s) => Number(s.year) === Number(year) && s.day === day && (!stage || s.stage === stage) && toMin(s.start) <= minute && endMin(s) > minute);
}

document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-view],[data-nav]');
  if (nav) {
    view = nav.dataset.view || nav.dataset.nav;
    $('#main').scrollTop = 0;
    return render();
  }
  if (e.target.closest('[data-year]')) {
    ui.ttYear = Number(e.target.closest('[data-year]').dataset.year);
    ui.ttDay = null;
    return render();
  }
  if (e.target.closest('[data-day]')) {
    ui.ttDay = e.target.closest('[data-day]').dataset.day;
    return render();
  }
  const el = e.target.closest('[data-action]');
  if (!el || el.closest('.modal')) return;
  const holder = el.closest('[data-id]');
  const id = holder?.dataset.id;
  const a = el.dataset.action;
  const s = state.sets[id];

  if (a === 'search') runSearch();
  else if (a === 'import-clips') importClips();
  else if (a === 'clip-save') saveClip(id, holder);
  else if (a === 'clip-edit') { s.status = 'inbox'; save(); render(); }
  else if (a === 'clip-remove') {
    delete state.sets[id];
    if (player.current === id) stopLocal();
    save();
    render();
    toast('Removed from the app. The video file itself was not touched.');
  } else if (a === 'clip-folder') bridge.clips?.reveal(s.file);
  else if (a === 'update-check') bridge.update?.check().then(drawUpdate);
  else if (a === 'update-install') bridge.update?.install();
  else if (a === 'play') playSet(id, 0);
  else if (a === 'yt') bridge.openExternal(`https://www.youtube.com/watch?v=${id}`);
  else if (a === 'hide') {
    s.status = 'hidden';
    save();
    holder.style.transition = 'opacity .2s';
    holder.style.opacity = '0';
    setTimeout(render, 180);
  } else if (a === 'restore') {
    s.status = 'inbox';
    save();
    render();
  } else if (a === 'file') {
    if (fileSet(id, holder)) {
      toast(`<b>${esc(s.artist)}</b> filed under ${esc(s.stage)} · ${dayLabel(s.day)} ${s.year}`);
      holder.style.transition = 'opacity .2s, transform .2s';
      holder.style.opacity = '0';
      holder.style.transform = 'translateX(30px)';
      setTimeout(render, 180);
    }
  } else if (a === 'edit') openEdit(id);
  else if (a === 'add-slot') openEdit(null, newSlot());
  else if (a === 'fill-slot') {
    const done = fillSlot(id);
    if (done) {
      toast(`<b>${esc(done.artist)}</b> now fills its slot on ${esc(done.stage)}`);
      render();
    }
  }
  else if (a === 'tt-play') {
    const rect = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const lenMin = endMin(s) - toMin(s.start);
    const off = frac < 0.04 ? 0 : frac * lenMin * 60;
    playSet(id, off);
  } else if (a === 'tune') {
    const minute = toMin(ui.tuneTime);
    const hit = setsAt(ui.ttYear, ui.ttDay, minute, ui.tuneStage);
    if (!hit.length) return toast(`Nothing was playing at ${ui.tuneTime}${ui.tuneStage ? ' on ' + esc(ui.tuneStage) : ''} — or that set isn't sorted yet`);
    const playable = hit.filter((x) => !x.placeholder);
    if (!playable.length) return toast(`<b>${esc(hit[0].artist)}</b> was on at ${ui.tuneTime}, but there's no video of that set yet`);
    hit.splice(0, hit.length, ...playable);
    const order = allStages();
    hit.sort((x, y) => order.indexOf(x.stage) - order.indexOf(y.stage));
    playSet(hit[0].id, (minute - toMin(hit[0].start)) * 60);
  } else if (a === 'stage-add') {
    const v = $('#new-stage').value.trim();
    if (v) {
      learnStage(v);
      save();
      render();
    }
  } else if (a === 'stage-up' || a === 'stage-del') {
    const name = el.closest('.stage-row').querySelector('input').dataset.stage;
    const list = allStages();
    const i = list.indexOf(name);
    if (a === 'stage-up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
    if (a === 'stage-del') {
      const n = sets().filter((x) => x.stage === name).length;
      if (n) return toast(`${n} set${n > 1 ? 's are' : ' is'} still on ${esc(name)} — rename the stage instead, or move those sets first`);
      list.splice(i, 1);
    }
    state.stages = list;
    save();
    render();
  } else if (a === 'export') {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `parookaville-sets-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
  }
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.closest('.modal')) return;
  if (t.dataset.f) {
    const card = t.closest('[data-id]');
    updateField(card.dataset.id, t.dataset.f, t.value, card);
    t.classList.toggle('missing', !t.value && t.dataset.f !== 'end' && !t.hasAttribute('data-optional'));
    return;
  }
  if (t.id === 'inbox-q') {
    ui.inboxQuery = t.value;
    render();
    const i = $('#inbox-q');
    i.focus();
    i.setSelectionRange(i.value.length, i.value.length);
  } else if (t.id === 'lib-q') {
    ui.lib.q = t.value;
    render();
    const i = $('#lib-q');
    i.focus();
    i.setSelectionRange(i.value.length, i.value.length);
  } else if (t.id === 'tune-time') ui.tuneTime = t.value;
  else if (t.id === 'set-queries') {
    state.settings.extraQueries = t.value;
    save();
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.f === 'stage') {
    learnStage(t.value.trim());
    save();
    renderCounts();
  }
  if (t.id === 'inbox-sort') { ui.inboxSort = t.value; render(); }
  if (t.id === 'lib-year') { ui.lib.year = t.value; render(); }
  if (t.id === 'lib-stage') { ui.lib.stage = t.value; render(); }
  if (t.id === 'tune-stage') ui.tuneStage = t.value;
  if (t.id === 'set-min') { state.settings.minMinutes = Math.max(1, Number(t.value) || 20); save(); }
  if (t.id === 'set-pages') { state.settings.pages = Math.min(10, Math.max(1, Number(t.value) || 3)); save(); }
  if (t.id === 'set-auto') { state.settings.autoSearch = t.checked; save(); }
  if (t.dataset.stage !== undefined && t.dataset.stage !== t.value.trim() && t.value.trim()) {
    const from = t.dataset.stage, to = t.value.trim();
    sets().forEach((s) => s.stage === from && (s.stage = to));
    state.stages = allStages().map((s) => (s === from ? to : s)).filter((s, i, arr) => arr.indexOf(s) === i);
    save();
    render();
  }
  if (t.id === 'import-file' && t.files[0]) {
    t.files[0].text().then((txt) => {
      try {
        const data = JSON.parse(txt);
        if (!data.sets) throw new Error('not a backup file');
        state = normalize(data);
        save();
        render();
        toast('Backup imported');
      } catch (err) {
        toast(`Import failed: ${esc(err.message)}`);
      }
    });
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset?.f && !e.target.closest('.modal')) {
    e.target.closest('.card')?.querySelector('[data-action="file"],[data-action="clip-save"]')?.click();
  }
  if (e.key === 'Escape') {
    $('#modal-root').innerHTML = '';
    setExpanded(false);
  }
  if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) {
    e.preventDefault();
    togglePlay();
  }
});

document.addEventListener('dblclick', (e) => {
  const col = e.target.closest('.tt-col');
  if (!col || e.target.closest('.block,.clipmark') || !ui.ttRange) return;
  const y = e.clientY - col.getBoundingClientRect().top;
  const minute = Math.round((ui.ttRange.minT + y / PX_PER_MIN) / 15) * 15;
  openEdit(null, newSlot({ stage: col.dataset.stage, start: fromMin(minute) }));
});

/* hover time indicator on timetable blocks */
document.addEventListener('mousemove', (e) => {
  const b = e.target.closest('.block');
  if (!b) return;
  const s = state.sets[b.dataset.id];
  const rect = b.getBoundingClientRect();
  const y = Math.min(rect.height, Math.max(0, e.clientY - rect.top));
  const minute = toMin(s.start) + (y / rect.height) * (endMin(s) - toMin(s.start));
  b.querySelector('.hoverline').style.top = `${y}px`;
  const ht = b.querySelector('.hovertime');
  ht.style.top = `${y}px`;
  ht.textContent = fromMin(minute);
});

/* ---------- player ---------- */
// The video itself is a native YouTube view placed over #video-wrap by the main process.
const player = { current: null, started: false, last: null, endedHandled: false, errShown: false, mode: 'yt' };
const localVideo = () => $('#local-video');

function sendBounds() {
  if (!bridge.player) return;
  if (!player.started || player.mode === 'local') return bridge.player.bounds({ x: 0, y: 0, width: 0, height: 0 });
  const r = $('#video-wrap').getBoundingClientRect();
  bridge.player.bounds({ x: r.left, y: r.top, width: r.width, height: r.height });
}
window.addEventListener('resize', sendBounds);

function setExpanded(on) {
  $('#player').classList.toggle('expanded', on);
  requestAnimationFrame(sendBounds);
}

function playSet(id, startSec = 0) {
  const s = state.sets[id];
  if (!s) return;
  if (!bridge.player) return toast('Playback only works inside the desktop app');
  player.current = id;
  player.started = true;
  player.endedHandled = false;
  player.errShown = false;
  player.last = null;
  $('#player').classList.add('has-video');
  if (isClip(s)) {
    if (player.mode === 'yt') bridge.player.cmd('pause');
    player.mode = 'local';
    $('#player').classList.add('local');
    const v = localVideo();
    bridge.clips.register(s.id, s.file).then(() => {
      v.src = `/media/${encodeURIComponent(s.id)}`;
      v.currentTime = Math.max(0, startSec);
      v.play().catch(() => {});
    });
  } else {
    stopLocal(true);
    player.mode = 'yt';
    bridge.player.load(id, Math.max(0, Math.floor(startSec)));
  }
  requestAnimationFrame(sendBounds);
  updateNowPlaying();
  highlightPlaying();
}

function stopLocal(keepState) {
  const v = localVideo();
  v.pause();
  v.removeAttribute('src');
  v.load();
  $('#player').classList.remove('local');
  if (!keepState && player.mode === 'local') {
    player.started = false;
    player.current = null;
    $('#player').classList.remove('has-video');
    $('#np-artist').textContent = 'Pick a set';
    $('#np-sub').textContent = 'Click a block in the timetable to tune in';
  }
}

async function playerState() {
  if (player.mode !== 'local') return bridge.player.state();
  const v = localVideo();
  if (!v.src) return null;
  return { t: v.currentTime, d: v.duration || 0, paused: v.paused, ended: v.ended, ad: false, loading: v.readyState < 1 && !v.error };
}

function playerCmd(cmd, arg) {
  if (player.mode !== 'local') return bridge.player.cmd(cmd, arg);
  const v = localVideo();
  if (cmd === 'play') return v.play().catch(() => {});
  if (cmd === 'pause') return Promise.resolve(v.pause());
  if (cmd === 'seek') { v.currentTime = arg; return Promise.resolve(); }
  return Promise.resolve();
}

async function pollPlayer() {
  if (!player.started || !bridge.player) return;
  const st = await playerState();
  player.last = st;
  if (!st || st.loading) return drawPlayer();
  if (st.err && !player.errShown) {
    player.errShown = true;
    const id = player.current;
    const t = toast(`This video can't be played (removed or private). <a>Open on YouTube ↗</a>`, 8000);
    t.querySelector('a').onclick = () => bridge.openExternal(`https://www.youtube.com/watch?v=${id}`);
  }
  if (!st.ad && (st.ended || st.drifted) && !player.endedHandled) {
    player.endedHandled = true;
    const nxt = $('#radio').checked && neighbour(1);
    if (nxt) {
      toast(isClip(nxt) ? `Next video: ${esc(nxt.stage)} · ${clipTime(nxt)}` : `Up next on ${esc(nxt.stage)}: <b>${esc(nxt.artist)}</b>`);
      return playSet(nxt.id, 0);
    }
    playerCmd('pause');
  }
  drawPlayer();
}

function neighbour(dir) {
  const s = state.sets[player.current];
  if (!s || s.status !== 'sorted') return null;
  if (isClip(s)) {
    // Your videos play in the order you filmed them that night, across stages.
    const night = myClips().filter((x) => Number(x.year) === Number(s.year) && x.day === s.day).sort((a, b) => startMinOf(a) - startMinOf(b));
    return night[night.findIndex((x) => x.id === s.id) + dir] || null;
  }
  const same = sorted().filter((x) => Number(x.year) === Number(s.year) && x.day === s.day && x.stage === s.stage && (!x.placeholder || x.id === s.id)).sort((a, b) => toMin(a.start) - toMin(b.start));
  return same[same.findIndex((x) => x.id === s.id) + dir] || null;
}

function updateNowPlaying() {
  const s = state.sets[player.current];
  if (!s) return;
  $('#np-artist').textContent = isClip(s) ? clipArtist(s) || 'My video' : s.artist || s.title;
  $('#np-sub').textContent = isClip(s)
    ? `Your video · ${s.stage || 'no stage yet'} · ${dayLabel(s.day)} ${s.year} · ${clipTime(s)}`
    : s.status === 'sorted'
    ? `${s.stage} · ${dayLabel(s.day)} ${s.year} · ${s.start}–${fromMin(endMin(s))}`
    : `${s.channel} · not sorted yet`;
  $('#btn-prev').disabled = !neighbour(-1);
  $('#btn-next').disabled = !neighbour(1);
}

function highlightPlaying() {
  document.querySelectorAll('.playing').forEach((x) => x.classList.remove('playing'));
  document.querySelectorAll(`[data-id="${player.current}"]`).forEach((x) => x.matches('.block,.clipmark,.clip-tile,tr,.card') && x.classList.add('playing'));
}

function togglePlay() {
  const st = player.last;
  if (!st || st.loading) return;
  playerCmd(st.paused ? 'play' : 'pause').then(pollPlayer);
}

function drawPlayer() {
  const st = player.last;
  const s = state.sets[player.current];
  const nl = $('#nowline');
  if (!st || st.loading || st.ad) {
    $('#t-cur').textContent = st && st.ad ? 'Ad' : player.started ? '…' : '0:00';
    $('#btn-play').textContent = st && st.ad && !st.paused ? '❚❚' : '▶';
    $('#clock').textContent = s && s.status === 'sorted' && s.start ? s.start : '--:--';
    return;
  }
  const cur = st.t || 0;
  const dur = st.d || s?.duration || 0;
  $('#btn-play').textContent = st.paused ? '▶' : '❚❚';
  $('#t-cur').textContent = fmtDur(cur);
  $('#t-dur').textContent = fmtDur(dur);
  $('#bar-fill').style.width = dur ? `${(cur / dur) * 100}%` : '0';
  if (s && s.status === 'sorted' && s.start) {
    const minute = startMinOf(s) + cur / 60;
    $('#clock').textContent = fromMin(minute);
    const block = document.querySelector(`.block[data-id="${s.id}"],.clipmark[data-id="${s.id}"]`);
    if (block && ui.ttRange && nl) {
      const len = endMin(s) - startMinOf(s);
      const bp = block.querySelector('.bprog');
      if (bp) bp.style.height = `${Math.min(100, (cur / 60 / len) * 100)}%`;
      nl.style.display = 'block';
      nl.style.top = `${(minute - ui.ttRange.minT) * PX_PER_MIN + (document.querySelector('.tt-col')?.offsetTop || 0)}px`;
    } else if (nl) nl.style.display = 'none';
  } else {
    $('#clock').textContent = '--:--';
    if (nl) nl.style.display = 'none';
  }
}
const tick = drawPlayer;

$('#btn-play').onclick = togglePlay;
$('#btn-next').onclick = () => { const n = neighbour(1); if (n) playSet(n.id, 0); };
$('#btn-prev').onclick = () => { const n = neighbour(-1); if (n) playSet(n.id, 0); };
$('#btn-expand').onclick = () => setExpanded(!$('#player').classList.contains('expanded'));
$('#btn-yt').onclick = () => {
  if (!player.current) return;
  const s = state.sets[player.current];
  if (isClip(s)) return bridge.clips?.reveal(s.file);
  const t = Math.floor(player.last?.t || 0);
  bridge.player?.cmd('pause');
  bridge.openExternal(`https://www.youtube.com/watch?v=${player.current}&t=${t}s`);
};
$('#local-video').addEventListener('error', () => {
  const s = state.sets[player.current];
  if (!isClip(s) || player.errShown) return;
  player.errShown = true;
  bridge.clips.exists(s.file).then((ok) => {
    toast(ok ? `This video's format can't be played in the app: ${esc(s.title)}` : `Video file not found. Was it moved or deleted?<br><small>${esc(s.file)}</small>`, 8000);
  });
});
$('#local-video').addEventListener('dblclick', () => setExpanded(!$('#player').classList.contains('expanded')));
$('#bar').onclick = (e) => {
  const st = player.last;
  if (!st || !st.d || st.ad) return;
  const r = e.currentTarget.getBoundingClientRect();
  playerCmd('seek', ((e.clientX - r.left) / r.width) * st.d).then(pollPlayer);
};
$('#radio').onchange = (e) => { state.settings.radio = e.target.checked; save(); };

/* ---------- boot ---------- */
function normalize(data) {
  const d = data || {};
  d.sets = d.sets || {};
  d.stages = d.stages && d.stages.length ? d.stages : [...DEFAULT_STAGES];
  d.settings = Object.assign({ minMinutes: 20, pages: 3, autoSearch: true, extraQueries: '', lastSearch: 0, radio: true }, d.settings || {});
  return d;
}

(async function init() {
  if (bridge.platform === 'darwin') document.body.classList.add('mac');
  state = normalize(await bridge.load());
  $('#radio').checked = state.settings.radio;
  const path = await bridge.dataPath();
  render();
  renderStatus();
  new MutationObserver(() => { const p = $('#data-path'); if (p && !p.textContent) p.textContent = path; }).observe($('#main'), { childList: true });
  setInterval(pollPlayer, 1000);
  if (bridge.update) {
    bridge.update.onStatus((st) => { updateStatus = st; drawUpdate(); });
    updateStatus = await bridge.update.status();
    drawUpdate();
  }
  if (state.settings.autoSearch && Date.now() - state.settings.lastSearch > 6 * 3600e3) runSearch();
})();

/* ---------- your own videos ---------- */
const WEEKDAY_TO_DAY = { 4: 'thu', 5: 'fri', 6: 'sat', 0: 'sun' };

// "2025-07-19T22:41:12" -> festival year/day (after-midnight belongs to the night before) and time
function festivalFromRecorded(rec) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)/.exec(rec || '');
  if (!m) return {};
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const night = new Date(d);
  if (d.getHours() < DAY_ROLLOVER_H) night.setDate(night.getDate() - 1);
  return {
    year: night.getFullYear(),
    day: WEEKDAY_TO_DAY[night.getDay()] || '',
    start: `${m[4]}:${m[5]}`,
    sec: +m[6],
  };
}

const clipTime = (c) => (c.start ? `${c.start}${c.sec ? ':' + String(c.sec).padStart(2, '0') : ''}` : '--:--');

function recordedLabel(c) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d:\d\d)/.exec(c.recorded || '');
  if (!m) return 'Recording time unknown';
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return `Filmed ${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${m[4]}`;
}

// Which set was on at that stage when the video was filmed?
function artistAt(c) {
  if (!c.stage || !c.day || !c.start) return '';
  const minute = startMinOf(c);
  const hit = sorted().find((s) => Number(s.year) === Number(c.year) && s.day === c.day && s.stage === c.stage && toMin(s.start) <= minute && endMin(s) > minute);
  return hit ? hit.artist : '';
}
const clipArtist = (c) => c.artist || artistAt(c);

async function importClips() {
  if (!bridge.clips) return toast('Importing videos only works in the desktop app');
  const list = await bridge.clips.pick();
  if (list.length) addProbed(list);
}

// The closest stage you already used around that time is a good first guess.
function guessClipStage(c) {
  const near = sets()
    .filter((x) => isClip(x) && x.id !== c.id && x.stage && Number(x.year) === Number(c.year) && x.day === c.day && c.start && x.start)
    .map((x) => ({ x, gap: Math.abs(startMinOf(x) - startMinOf(c)) }))
    .filter((o) => o.gap <= 20)
    .sort((a, b) => a.gap - b.gap)[0];
  return near ? near.x.stage : '';
}

function addProbed(list) {
  const known = new Set(sets().filter(isClip).map((c) => (c.file || '').toLowerCase()));
  let added = 0, dupes = 0;
  for (const p of list) {
    if (p.error) continue;
    if (known.has(p.file.toLowerCase())) { dupes++; continue; }
    const c = {
      id: 'clip-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      kind: 'clip', status: 'inbox', file: p.file, title: p.name, channel: 'Your video',
      recorded: p.recorded, source: p.source, duration: p.duration || 0, thumb: '', addedAt: Date.now(),
      artist: '', stage: '', end: '', ...festivalFromRecorded(p.recorded),
    };
    c.stage = guessClipStage(c);
    state.sets[c.id] = c;
    known.add(p.file.toLowerCase());
    bridge.clips.register(c.id, c.file);
    added++;
  }
  save();
  view = 'clips';
  $('#main').scrollTop = 0;
  render();
  if (added) toast(`<b>${added}</b> video${added > 1 ? 's' : ''} imported. Add the stage and they're sorted.`);
  if (dupes) toast(`${dupes} video${dupes > 1 ? 's were' : ' was'} already in the app`);
}

function saveClip(id, card) {
  const c = state.sets[id];
  const missing = ['stage', 'day', 'year', 'start'].filter((f) => !c[f]);
  if (missing.length) {
    card?.querySelectorAll('[data-f]').forEach((i) => i.classList.toggle('missing', missing.includes(i.dataset.f)));
    card?.querySelector('[data-f="' + missing[0] + '"]')?.focus();
    return toast(missing.includes('stage') ? 'Which stage was this at?' : 'Fill in the day, year and time');
  }
  c.status = 'sorted';
  learnStage(c.stage);
  // Videos filmed within 20 minutes of this one were probably at the same stage.
  for (const o of newClips()) {
    if (!o.stage && Number(o.year) === Number(c.year) && o.day === c.day && o.start && Math.abs(startMinOf(o) - startMinOf(c)) <= 20) o.stage = c.stage;
  }
  save();
  toast(`Saved: ${esc(c.stage)} · ${dayLabel(c.day)} ${clipTime(c)}${artistAt(c) ? ` · <b>${esc(artistAt(c))}</b>` : ''}`);
  if (card) {
    card.style.transition = 'opacity .2s, transform .2s';
    card.style.opacity = '0';
    card.style.transform = 'translateX(30px)';
    setTimeout(() => {
      render();
      $('.clip-card [data-f="stage"]')?.focus();
    }, 180);
  } else render();
}

function clipFields(c) {
  const dayOpts = ['<option value="">—</option>', ...DAYS.map((d) => `<option value="${d.id}" ${c.day === d.id ? 'selected' : ''}>${d.label}</option>`)].join('');
  const miss = (v) => (v ? '' : 'missing');
  return `
    <div class="form clip-form">
      <label>Stage<input class="input ${miss(c.stage)}" data-f="stage" list="stages-dl" value="${esc(c.stage)}" placeholder="Which stage?"></label>
      <label>Day<select class="input ${miss(c.day)}" data-f="day">${dayOpts}</select></label>
      <label>Year<input class="input ${miss(c.year)}" data-f="year" type="number" min="2015" max="2100" value="${esc(c.year)}"></label>
      <label>Time<input class="input ${miss(c.start)}" data-f="start" type="time" value="${esc(c.start)}"></label>
      <label><span>Artist <span class="auto-hint">optional</span></span><input class="input" data-f="artist" data-optional value="${esc(c.artist)}" placeholder="${esc(artistAt(c) || 'From the timetable')}"></label>
    </div>`;
}

const thumbHtml = (c) => `<img class="lthumb" ${c.thumb ? `src="${c.thumb}"` : ''} alt="">`;

function renderClips() {
  const fresh = newClips().sort((a, b) => (a.recorded || '').localeCompare(b.recorded || ''));
  const done = myClips();
  const head = `
    <div class="page-head">
      <div><h1>My videos</h1><div class="sub">Your own videos from the festival, sorted by stage and time. The files stay where they are on your computer.</div></div>
      <div class="spacer"></div>
      <div class="toolbar"><button class="btn primary" data-action="import-clips">＋ Import videos</button></div>
    </div>`;
  if (!fresh.length && !done.length) {
    return head + `<div class="empty drop-zone"><div class="big">🎥</div><h3>Bring your own festival videos</h3>
      <div>Import videos from your phone or camera, or drag them into this window. The app reads when each one was filmed,<br>so you only have to say which stage you were at.</div>
      <div style="margin-top:16px"><button class="btn primary" data-action="import-clips">Import videos</button></div></div>`;
  }
  let html = head;
  if (fresh.length) {
    html += `<h2 class="sec-h">New videos <span class="muted">· add the stage, then press Enter</span></h2><div class="inbox-list">${fresh.map((c) => `
      <div class="card clip-card ${player.current === c.id ? 'playing' : ''}" data-id="${c.id}">
        <div class="thumb lthumb-wrap" data-action="play">${thumbHtml(c)}<span class="dur">${c.duration ? fmtDur(c.duration) : '🎥'}</span><div class="playov">▶</div></div>
        <div class="info">
          <div class="title">${esc(c.title)}</div>
          <div class="meta">${recordedLabel(c)} · <span class="${c.source === 'file date' ? 'warn' : ''}">${c.source === 'file date' ? 'from the file date, please check' : 'from the ' + esc(c.source || 'file')}</span></div>
          ${clipFields(c)}
        </div>
        <div class="actions">
          <button class="btn primary" data-action="clip-save">Save</button>
          <button class="btn ghost" data-action="clip-remove">Remove</button>
        </div>
      </div>`).join('')}</div>`;
  }
  if (done.length) {
    const order = allStages();
    const groups = {};
    for (const c of done) (groups[`${c.year}|${c.day}`] ||= []).push(c);
    const keys = Object.keys(groups).sort((a, b) => {
      const [ya, da] = a.split('|'), [yb, db] = b.split('|');
      return yb - ya || DAYS.findIndex((d) => d.id === da) - DAYS.findIndex((d) => d.id === db);
    });
    html += keys.map((k) => {
      const [y, d] = k.split('|');
      const byStage = {};
      for (const c of groups[k]) (byStage[c.stage] ||= []).push(c);
      const stages = Object.keys(byStage).sort((a, b) => ((order.indexOf(a) + 1) || 999) - ((order.indexOf(b) + 1) || 999) || a.localeCompare(b));
      return `<h2 class="sec-h">${dayLabel(d)} ${y} <span class="muted">· ${groups[k].length} video${groups[k].length > 1 ? 's' : ''}</span></h2>
        ${stages.map((st) => `<div class="stage-group"><div class="sg-h"><span class="dot" style="background:hsl(${hue(st)},85%,62%)"></span>${esc(st)}</div>
          <div class="tiles">${byStage[st].sort((a, b) => startMinOf(a) - startMinOf(b)).map((c) => `
            <div class="clip-tile ${player.current === c.id ? 'playing' : ''}" data-id="${c.id}">
              <div class="thumb lthumb-wrap" data-action="play">${thumbHtml(c)}<span class="dur">${c.duration ? fmtDur(c.duration) : ''}</span><div class="playov">▶</div></div>
              <div class="ct-row"><span class="ct-time">${clipTime(c)}</span><span class="ct-artist">${esc(clipArtist(c))}</span></div>
              <div class="ct-actions">
                <button class="btn sm ghost" data-action="clip-edit" title="Change stage or time">Edit</button>
                <button class="btn sm ghost" data-action="clip-folder" title="Show the file">Show file</button>
                <button class="btn sm ghost danger" data-action="clip-remove" title="Remove from the app (keeps the file)">✕</button>
              </div>
            </div>`).join('')}</div></div>`).join('')}`;
    }).join('');
  }
  return html;
}

/* thumbnails are made once from the video itself and kept small */
const thumbQueue = new Set();
let thumbBusy = false;
function queueThumbs() {
  if (!bridge.clips) return;
  for (const c of sets()) if (isClip(c) && !c.thumb && !c.thumbFailed) thumbQueue.add(c.id);
  pumpThumbs();
}
async function pumpThumbs() {
  if (thumbBusy) return;
  const id = thumbQueue.values().next().value;
  if (!id) return;
  thumbQueue.delete(id);
  thumbBusy = true;
  try {
    await makeThumb(state.sets[id]);
  } finally {
    thumbBusy = false;
    pumpThumbs();
  }
}
function makeThumb(c) {
  return new Promise((resolve) => {
    if (!c) return resolve();
    bridge.clips.register(c.id, c.file).then(() => {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'auto';
      const finish = (ok) => {
        clearTimeout(timer);
        if (!ok) c.thumbFailed = true;
        v.removeAttribute('src');
        v.load();
        save();
        resolve();
      };
      const timer = setTimeout(() => finish(false), 15000);
      v.onloadedmetadata = () => {
        if (!c.duration && isFinite(v.duration)) {
          c.duration = v.duration;
          document.querySelectorAll(`[data-id="${c.id}"] .dur`).forEach((e) => (e.textContent = fmtDur(c.duration)));
        }
        v.currentTime = Math.min(1.5, (v.duration || 3) / 3);
      };
      v.onseeked = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = 320;
          cv.height = 180;
          const g = cv.getContext('2d');
          g.fillStyle = '#000';
          g.fillRect(0, 0, 320, 180);
          const r = Math.max(320 / v.videoWidth, 180 / v.videoHeight);
          g.drawImage(v, (320 - v.videoWidth * r) / 2, (180 - v.videoHeight * r) / 2, v.videoWidth * r, v.videoHeight * r);
          c.thumb = cv.toDataURL('image/jpeg', 0.72);
          document.querySelectorAll(`[data-id="${c.id}"] img.lthumb`).forEach((i) => (i.src = c.thumb));
          finish(true);
        } catch {
          finish(false);
        }
      };
      v.onerror = () => finish(false);
      v.src = `/media/${encodeURIComponent(c.id)}`;
    });
  });
}

/* drag videos into the window */
document.addEventListener('dragover', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  document.body.classList.add('dropping');
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dropping');
});
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  document.body.classList.remove('dropping');
  if (!bridge.clips) return;
  const paths = [...e.dataTransfer.files].map((f) => bridge.clips.pathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  const list = await bridge.clips.probe(paths);
  if (!list.length) return toast('Only video files can be imported');
  addProbed(list);
});

/* ---------- app updates ---------- */
let updateStatus = null;
function drawUpdate() {
  const st = updateStatus;
  const pill = $('#update-pill');
  if (pill) {
    const ready = st && st.state === 'ready';
    pill.hidden = !ready;
    if (ready) pill.innerHTML = `<span>Version ${esc(st.next)} is ready</span><button class="btn sm primary" data-action="update-install">Restart</button>`;
  }
  const box = $('#update-box');
  if (!box) return;
  if (!bridge.update) {
    box.textContent = 'Updates work in the installed app.';
    return;
  }
  const line = {
    checking: 'Checking for updates…',
    downloading: `Downloading version ${esc(st?.next || '')}… ${st?.percent || 0}%`,
    ready: `Version ${esc(st?.next || '')} is downloaded and installs when you restart.`,
    current: 'You have the latest version.',
    error: `Couldn't check for updates: ${esc(st?.error || '')}`,
    dev: 'Updates are off when the app runs from source code (npm start).',
  }[st?.state] || '';
  const busy = st?.state === 'checking' || st?.state === 'downloading';
  box.innerHTML = `<div class="uv">Version <b>${esc(st?.version || '')}</b></div><div class="us">${line}</div>
    <div class="toolbar">${st?.state === 'ready'
      ? '<button class="btn primary" data-action="update-install">Restart and update</button>'
      : `<button class="btn" data-action="update-check" ${busy ? 'disabled' : ''}>Check for updates</button>`}</div>`;
}
