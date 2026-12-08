// Your own videos: finds when each one was recorded and serves the files to
// the player. Videos stay where they are on disk; the app only stores the path.
const fs = require('fs');
const path = require('path');

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', '3gp'];
const MAC_EPOCH = 2082844800; // seconds between 1904-01-01 and 1970-01-01

const pad = (n) => String(n).padStart(2, '0');
const wallClock = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

function atoms(read, from, to) {
  const out = [];
  let pos = from;
  while (pos + 8 <= to) {
    const h = read(pos, 16);
    if (h.length < 8) break;
    let size = h.readUInt32BE(0);
    const type = h.toString('latin1', 4, 8);
    let hdr = 8;
    if (size === 1 && h.length >= 16) {
      size = Number(h.readBigUInt64BE(8));
      hdr = 16;
    } else if (size === 0) size = to - pos;
    if (size < hdr) break;
    out.push({ type, data: pos + hdr, end: pos + size });
    pos += size;
  }
  return out;
}

// Reads the "moov" box of MP4 / MOV files: recording time and length.
function probeMp4(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const read = (pos, len) => {
      const b = Buffer.alloc(len);
      const n = fs.readSync(fd, b, 0, len, pos);
      return b.subarray(0, n);
    };
    const moov = atoms(read, 0, size).find((a) => a.type === 'moov');
    if (!moov) return {};
    const buf = read(moov.data, Math.min(moov.end - moov.data, 64 * 1024 * 1024));
    const inBuf = (pos, len) => buf.subarray(pos, pos + len);
    const res = {};

    const mvhd = atoms((p, l) => inBuf(p, l), 0, buf.length).find((a) => a.type === 'mvhd');
    if (mvhd) {
      const d = mvhd.data;
      const v1 = buf[d] === 1;
      const created = v1 ? Number(buf.readBigUInt64BE(d + 4)) : buf.readUInt32BE(d + 4);
      const timescale = buf.readUInt32BE(d + (v1 ? 20 : 12));
      const duration = v1 ? Number(buf.readBigUInt64BE(d + 24)) : buf.readUInt32BE(d + 16);
      if (timescale) res.duration = duration / timescale;
      const unix = created - MAC_EPOCH;
      if (unix > 1262304000) res.utc = new Date(unix * 1000); // after 2010: real value
    }

    // Phones (iPhone and many Android models) also store the local time with its offset.
    const text = buf.toString('latin1');
    const m = text.match(/(20\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?([+-]\d\d:?\d\d|Z)/);
    if (m && m[7] !== 'Z') res.local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
    return res;
  } finally {
    fs.closeSync(fd);
  }
}

// e.g. 20250719_223512.mp4, VID_20250719_223512, PXL_20250719_223512123, 2025-07-19 22.35.12.mov
function fromFileName(name) {
  const m = name.match(/(20\d\d)[-_.]?(\d\d)[-_.]?(\d\d)[-_ T.]?(\d\d)[-_.:h]?(\d\d)[-_.:m]?(\d\d)/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}`;
}

function probe(file) {
  const name = path.basename(file);
  const out = { file, name, duration: null, recorded: null, source: null };
  try {
    const st = fs.statSync(file);
    out.size = st.size;
    let meta = {};
    if (/\.(mp4|mov|m4v|3gp)$/i.test(name)) {
      try {
        meta = probeMp4(file);
      } catch {
        meta = {};
      }
    }
    out.duration = meta.duration || null;
    const fromName = fromFileName(name);
    if (meta.local) Object.assign(out, { recorded: meta.local, source: 'video metadata' });
    else if (fromName) Object.assign(out, { recorded: fromName, source: 'file name' });
    else if (meta.utc) Object.assign(out, { recorded: wallClock(meta.utc), source: 'video metadata' });
    else Object.assign(out, { recorded: wallClock(st.mtime), source: 'file date' });
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

function serveMedia(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err) {
      res.writeHead(404);
      return res.end();
    }
    const ext = path.extname(file).toLowerCase();
    const type = { '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo' }[ext] || 'video/mp4';
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (!range) {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
      return fs.createReadStream(file).pipe(res);
    }
    let start = range[1] ? Number(range[1]) : 0;
    let end = range[2] ? Number(range[2]) : st.size - 1;
    if (!range[1] && range[2]) {
      start = Math.max(0, st.size - Number(range[2]));
      end = st.size - 1;
    }
    if (start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    end = Math.min(end, st.size - 1);
    res.writeHead(206, {
      'Content-Type': type,
      'Content-Range': `bytes ${start}-${end}/${st.size}`,
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
    });
    fs.createReadStream(file, { start, end }).pipe(res);
  });
}

module.exports = { VIDEO_EXT, probe, serveMedia };
