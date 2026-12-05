// YouTube search without an API key: reads the public search results page
// (ytInitialData) and follows continuation pages through the web client API.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = {
  'User-Agent': UA,
  'Accept-Language': 'en-US,en;q=0.9',
  // Skip the EU cookie-consent interstitial
  Cookie: 'SOCS=CAI; CONSENT=YES+1',
};
const VIDEOS_ONLY = 'EgIQAQ%3D%3D';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseDuration(text) {
  if (!text) return 0;
  const parts = String(text).split(':').map((n) => parseInt(n, 10));
  if (parts.some(isNaN)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function textOf(node) {
  if (!node) return '';
  if (node.simpleText) return node.simpleText;
  if (node.runs) return node.runs.map((r) => r.text).join('');
  if (node.content) return node.content;
  return '';
}

function walk(obj, visit) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const v of obj) walk(v, visit);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (visit(k, v) === false) continue;
    walk(v, visit);
  }
}

function collect(data) {
  const videos = [];
  let token = null;
  walk(data, (k, v) => {
    if (k === 'videoRenderer' && v && v.videoId) {
      const snippet =
        (v.detailedMetadataSnippets || []).map((s) => textOf(s.snippetText)).join(' ') ||
        textOf(v.descriptionSnippet);
      const thumbs = (v.thumbnail && v.thumbnail.thumbnails) || [];
      videos.push({
        id: v.videoId,
        title: textOf(v.title),
        channel: textOf(v.ownerText) || textOf(v.longBylineText),
        duration: parseDuration(textOf(v.lengthText)),
        published: textOf(v.publishedTimeText),
        views: textOf(v.viewCountText),
        snippet,
        thumb: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        thumbFallback: thumbs.length ? thumbs[thumbs.length - 1].url : '',
      });
      return false;
    }
    if (k === 'continuationCommand' && v && v.token) token = v.token;
  });
  return { videos, token };
}

function extractJson(html, marker) {
  const start = html.indexOf(marker);
  if (start < 0) return null;
  let i = html.indexOf('{', start);
  const begin = i;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(begin, i + 1));
    }
  }
  return null;
}

async function searchQuery(query, pages = 3) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=${VIDEOS_ONLY}&hl=en`;
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  const html = await res.text();
  const data = extractJson(html, 'var ytInitialData');
  if (!data) throw new Error('Could not read YouTube results page');
  const apiKey = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1];
  const clientVersion = (html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/) || [])[1] || '2.20250101.00.00';

  let { videos, token } = collect(data);
  const all = [...videos];
  for (let p = 1; p < pages && token; p++) {
    await sleep(250);
    const r = await fetch(
      `https://www.youtube.com/youtubei/v1/search?prettyPrint=false${apiKey ? `&key=${apiKey}` : ''}`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion, hl: 'en', gl: 'DE' } },
          continuation: token,
        }),
      }
    );
    if (!r.ok) break;
    const more = collect(await r.json());
    all.push(...more.videos);
    token = more.token;
  }
  return all;
}

/**
 * Runs every query, de-duplicates, and keeps only long videos that mention Parookaville.
 */
async function searchAll(queries, { minSeconds = 1200, pages = 3, onProgress = () => {} } = {}) {
  const found = new Map();
  const errors = [];
  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    onProgress({ done: i, total: queries.length, query: q, found: found.size });
    try {
      const vids = await searchQuery(q, pages);
      console.log(`[search] "${q}": ${vids.length} videos`);
      for (const v of vids) {
        const hay = `${v.title} ${v.snippet} ${v.channel}`.toLowerCase();
        if (!hay.includes('parookaville')) continue;
        if (v.duration && v.duration < minSeconds) continue;
        if (!v.duration) continue; // live streams / premieres without length
        if (!found.has(v.id)) found.set(v.id, v);
      }
    } catch (e) {
      errors.push(`${q}: ${e.message}`);
      console.log(`[search] "${q}" failed: ${e.message}`);
    }
    await sleep(300);
  }
  onProgress({ done: queries.length, total: queries.length, query: '', found: found.size });
  return { results: [...found.values()], errors };
}

module.exports = { searchAll, searchQuery, parseDuration };
