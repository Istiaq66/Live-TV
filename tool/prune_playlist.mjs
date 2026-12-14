// Probes every stream in assets/playlist.m3u and removes the ones that do not
// answer with a playable response. Run it from the audience's region (e.g.
// Bangladesh): a geo-blocked stream that fails here fails for users too.
//
//   node tool/prune_playlist.mjs            # dry run, just reports
//   node tool/prune_playlist.mjs --write    # rewrite the playlist
//   node tool/prune_playlist.mjs --lenient  # only drop hard-dead (404/410,
//                                           # DNS, refused); keep 403/timeouts
//
// A stream counts as alive when it answers 2xx/3xx and, for .m3u8, the body
// starts like a playlist. Each entry's own headers (#EXTVLCOPT / #EXTHTTP /
// user-agent="") are sent, so header-gated origins are judged fairly. Failing
// streams get a second, slower attempt before they are dropped.
//
// Requires Node 18+ (global fetch).

import { readFile, writeFile } from 'node:fs/promises';

const FILE = 'assets/playlist.m3u';
const WRITE = process.argv.includes('--write');
const LENIENT = process.argv.includes('--lenient');
const CONCURRENCY = 24;
const UA = 'VLC/3.0.20 LibVLC/3.0.20';

const raw = await readFile(FILE, 'utf8');

// Pair each #EXTINF (+ any #EXT directives) with its following URL line and
// collect the headers the app would send for it.
const entries = []; // { extLines, url, headers }
let pending = [];
let headers = {};
for (const line of raw.split(/\r?\n/)) {
  const t = line.trim();
  if (t === '' || t === '#EXTM3U') continue;
  if (t.startsWith('#EXTINF')) {
    pending = [line];
    headers = {};
    const ua = /user-agent="([^"]*)"/.exec(t);
    if (ua && ua[1]) headers['User-Agent'] = ua[1];
  } else if (t.startsWith('#EXTVLCOPT:')) {
    pending.push(line);
    const opt = t.slice('#EXTVLCOPT:'.length);
    const eq = opt.indexOf('=');
    if (eq > 0) {
      const key = opt.slice(0, eq).trim().toLowerCase();
      const value = opt.slice(eq + 1).trim();
      if (key === 'http-user-agent') headers['User-Agent'] = value;
      if (key === 'http-referrer' || key === 'http-referer') headers.Referer = value;
      if (key === 'http-origin') headers.Origin = value;
    }
  } else if (t.startsWith('#EXTHTTP:')) {
    pending.push(line);
    try {
      Object.assign(headers, JSON.parse(t.slice('#EXTHTTP:'.length)));
    } catch {
      // malformed — the app skips it too
    }
  } else if (t.startsWith('#')) {
    if (pending.length) pending.push(line);
  } else {
    // The app identifies channels by URL, so a repeated URL is dropped.
    if (!entries.some((e) => e.url === t)) {
      entries.push({ extLines: pending, url: t, headers });
    }
    pending = [];
    headers = {};
  }
}

// Returns 'alive', or a short reason string for a failure.
async function probe(entry, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(entry.url, {
      headers: { 'User-Agent': UA, Accept: '*/*', ...entry.headers },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      resp.body?.cancel().catch(() => {});
      return `http-${resp.status}`;
    }
    if (!/\.m3u8/i.test(entry.url)) {
      resp.body?.cancel().catch(() => {});
      return 'alive';
    }
    // HLS: make sure it's a playlist, not an HTML error page.
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let body = '';
    while (body.length < 512) {
      const { done, value } = await reader.read();
      if (done) break;
      body += dec.decode(value);
    }
    reader.cancel().catch(() => {});
    return body.includes('#EXTM3U') ? 'alive' : 'not-a-playlist';
  } catch (e) {
    const code = String(e?.cause?.code || e?.name || e);
    return /Abort/.test(code) ? 'timeout' : code;
  } finally {
    clearTimeout(timer);
  }
}

// Whether a failure reason means "remove".
function isDead(reason) {
  if (reason === 'alive') return false;
  // mpv/ffmpeg don't verify TLS certificates by default, so a bad cert still
  // plays in the app.
  if (/CERT/i.test(reason)) return false;
  if (!LENIENT) return true;
  return /^http-(404|410)$|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ERR_INVALID_URL/.test(reason);
}

async function probeAll(list, timeoutMs) {
  const out = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      out[i] = await probe(list[i], timeoutMs);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return out;
}

console.log(`Probing ${entries.length} channels (${LENIENT ? 'lenient' : 'strict'})…`);
const verdicts = await probeAll(entries, 12000);

// Second, slower pass for anything that failed, to absorb transient errors.
const retryIdx = verdicts.flatMap((v, i) => (isDead(v) ? [i] : []));
if (retryIdx.length) {
  console.log(`Retrying ${retryIdx.length} failures with a longer timeout…`);
  const again = await probeAll(retryIdx.map((i) => entries[i]), 25000);
  retryIdx.forEach((i, k) => {
    verdicts[i] = again[k];
  });
}

const nameOf = (e) => (e.extLines[0]?.split(',').pop() || e.url).trim();
const dead = entries.filter((_, i) => isDead(verdicts[i]));
const kept = entries.filter((_, i) => !isDead(verdicts[i]));

console.log(`\nDead (will remove): ${dead.length}`);
entries.forEach((e, i) => {
  if (isDead(verdicts[i])) console.log(`  ✗ ${nameOf(e)}  [${verdicts[i]}]`);
});
console.log(`\nKept: ${kept.length}`);

if (!WRITE) {
  console.log('\nDry run. Re-run with --write to apply.');
} else {
  const out = ['#EXTM3U'];
  for (const e of kept) out.push(...e.extLines, e.url);
  await writeFile(FILE, out.join('\n') + '\n', 'utf8');
  console.log(`\nWrote ${FILE} — ${kept.length} channels kept, ${dead.length} removed.`);
}
