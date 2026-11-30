// Artists for side B, fetched live from MusicBrainz (CC0) while the user searches:
//   searchArtists(query)  -> [{ id, name, disambiguation, type, country, score }]
//   loadArtist(id)        -> { id, name, …, genres: [{ id, name, count }], spotify, wikidata }
//   loadArtistSummary(q)  -> opening of the English Wikipedia article (via Wikidata), or null
// MusicBrainz allows about one request per second and answers 503 when busy, so requests
// are queued at least REQUEST_GAP apart and a busy answer is retried with growing pauses.
// A request that gets no answer at all is given up after TIMEOUT (one queued request that
// hangs would otherwise hold up every later one) and tried once more. MusicBrainz limits its
// API per network, separately from its website; when it stops answering this network (a
// request with no answer twice, or two in a row that stay busy), requests fail at once with
// a BlockedError for BLOCK.coolDown instead of making every lookup wait.

const MB = 'https://musicbrainz.org/ws/2';
const REQUEST_GAP = 1100, BUSY_RETRIES = 4, TIMEOUT = 7000;
const BLOCK = { until: 0, busyInARow: 0, coolDown: 2 * 60 * 1000 };
const cache = new Map();
let queue = Promise.resolve(), lastRequest = 0;

export class BusyError extends Error {}
/** MusicBrainz is not answering this network (rate limit or block); a kind of BusyError. */
export class BlockedError extends BusyError {}
/** "Try again": forget a detected block and ask MusicBrainz again. */
export function resetMusicBrainzBlock() { BLOCK.until = 0; BLOCK.busyInARow = 0; }
const blocked = () => new BlockedError('MusicBrainz is not answering requests from this network');

// Demo mode (open the page with ?demo): artist search and lookup use a few made-up test
// artists from data/demo/artists.json and send nothing to MusicBrainz, ListenBrainz or
// Wikidata, so side B can be tested offline or while MusicBrainz is refusing requests.
// The artists are named "Demo · …"; their genre IDs are real, their votes invented.
export const DEMO = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');
let demoList = null;
const demoArtists = () => (demoList ??= fetch('data/demo/artists.json').then(r => r.json()).then(d => d.artists));

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); }, { once: true });
});

// One MusicBrainz request at a time, spaced out; cached by URL.
function mbFetch(path, signal) {
  const url = `${MB}${path}${path.includes('?') ? '&' : '?'}fmt=json`;
  if (cache.has(url)) return cache.get(url);
  if (Date.now() < BLOCK.until) return Promise.reject(blocked());
  const run = queue.then(async () => {
    let silent = 0;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      if (Date.now() < BLOCK.until) throw blocked();
      await sleep(Math.max(0, lastRequest + REQUEST_GAP - Date.now()), signal);
      lastRequest = Date.now();
      const limit = new AbortController(), timer = setTimeout(() => limit.abort(), TIMEOUT);
      const stop = () => limit.abort();
      signal?.addEventListener('abort', stop, { once: true });
      let response;
      try { response = await fetch(url, { signal: limit.signal, headers: { Accept: 'application/json' } }); }
      catch (error) {   // no answer in time, or a refused connection
        if (signal?.aborted) throw signal.reason ?? error;
        if (++silent < 2) { await sleep(1500, signal); continue; }
        BLOCK.until = Date.now() + BLOCK.coolDown;
        throw blocked();
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
      if (response.ok) { BLOCK.busyInARow = 0; return response.json(); }
      if ((response.status === 503 || response.status === 429) && attempt < BUSY_RETRIES) { await sleep(1200 * (attempt + 1), signal); continue; }   // busy: back off and retry
      if (response.status === 503 || response.status === 429) {
        if (++BLOCK.busyInARow >= 2) { BLOCK.until = Date.now() + BLOCK.coolDown; throw blocked(); }
        throw new BusyError('MusicBrainz is busy');
      }
      throw new Error(`MusicBrainz answered ${response.status}`);
    }
  });
  queue = run.catch(() => {});
  const result = run.catch(error => { cache.delete(url); throw error; });
  cache.set(url, result);
  return result;
}

// Lucene query that forgives typos and unfinished names: the exact name ranks highest, then
// a name starting with what was typed, then names within a small edit distance ("radiohed"
// finds Radiohead). Aliases count too ("Sonny Moore" finds Skrillex).
export function artistQuery(text) {
  // Lucene special characters become spaces.
  const words = text.replace(/[\\+\-!(){}[\]^"~*?:/]|&&|\|\|/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const exact = words.join(' '), prefix = [...words.slice(0, -1), `${words.at(-1)}*`].join(' ');
  const fuzzy = words.map(w => (w.length >= 4 ? `${w}~` : w)).join(' ');
  return `artist:"${exact}"^4 OR alias:"${exact}"^3 OR artist:(${prefix})^2 OR artist:(${fuzzy})`;
}

/**
 * Listen counts from ListenBrainz for MusicBrainz artist IDs ({ id: listens }); empty if
 * ListenBrainz cannot be reached, so search still works without it.
 */
async function listenCounts(ids, signal) {
  if (!ids.length) return {};
  try {
    const response = await fetch('https://api.listenbrainz.org/1/popularity/artist', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artist_mbids: ids }),
    });
    if (!response.ok) return {};
    return Object.fromEntries((await response.json()).map(r => [r.artist_mbid, r.total_listen_count ?? 0]));
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return {};
  }
}

/**
 * Artists matching a name. MusicBrainz finds the candidates (forgiving typos); they are then
 * ordered by how well the name matches and by how much people listen to them (ListenBrainz),
 * so a well-known artist comes before an obscure one with a similar name.
 */
export async function searchArtists(query, { signal, limit = 8 } = {}) {
  const q = query.trim();
  if (q.length < 2) return [];
  if (DEMO) {
    const text = q.toLowerCase();
    return (await demoArtists()).filter(a => a.name.toLowerCase().includes(text) || 'demo'.startsWith(text) || text.startsWith('demo'))
      .slice(0, limit).map(a => ({ id: a.id, name: a.name, disambiguation: a.disambiguation, type: 'Test artist', country: '', score: 100, listens: 0 }));
  }
  const data = await mbFetch(`/artist?query=${encodeURIComponent(artistQuery(q))}&limit=25`, signal);
  const artists = (data.artists ?? []).map(a => ({
    id: a.id, name: a.name, disambiguation: a.disambiguation ?? '', type: a.type ?? '',
    country: a.area?.name ?? a.country ?? '', score: a.score ?? 0,
  }));
  const listens = await listenCounts(artists.map(a => a.id), signal);
  for (const a of artists) a.listens = listens[a.id] ?? 0;
  return rankArtists(artists).slice(0, limit);
}

/** Match quality (MusicBrainz score, 0–100) weighed against popularity (log of listens). */
export function rankArtists(artists) {
  const value = a => a.score / 100 + 0.12 * Math.log10(1 + a.listens);
  return [...artists].sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name));
}

/** An artist with its MusicBrainz genres (with vote counts) and Spotify / Wikidata links. */
export async function loadArtist(id, { signal } = {}) {
  if (id.startsWith('demo-')) {
    const a = (await demoArtists()).find(x => x.id === id);
    if (!a) throw new Error('unknown demo artist');
    return { id: a.id, name: a.name, disambiguation: a.disambiguation, type: 'Test artist', area: '', begin: '', end: '', ended: false,
      genres: a.genres.filter(g => g.count > 0).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)),
      spotify: null, wikidata: null, url: 'data/demo/artists.json' };
  }
  const a = await mbFetch(`/artist/${encodeURIComponent(id)}?inc=genres+url-rels`, signal);
  const urls = (a.relations ?? []).map(r => r.url?.resource ?? '');
  const matches = pattern => [...new Set(urls.map(u => u.match(pattern)?.[1]).filter(Boolean))];
  const match = pattern => matches(pattern)[0] ?? null;
  const wikidata = match(/wikidata\.org\/wiki\/(Q\d+)/);
  const spotify = await chooseSpotify(matches(/open\.spotify\.com\/artist\/([A-Za-z0-9]+)/), wikidata, signal);
  return {
    id: a.id, name: a.name, disambiguation: a.disambiguation ?? '', type: a.type ?? '',
    area: a.area?.name ?? '', begin: a['life-span']?.begin ?? '', end: a['life-span']?.end ?? '', ended: !!a['life-span']?.ended,
    genres: (a.genres ?? []).filter(g => g.count > 0).map(g => ({ id: g.id, name: g.name, count: g.count })).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)),
    spotify, wikidata,
    url: `https://musicbrainz.org/artist/${a.id}`,
  };
}

// MusicBrainz sometimes links several Spotify profiles to one artist (Flume has two; one is
// empty, so nothing plays). Wikidata's Spotify ID (P1902) then decides, and it is also used
// when MusicBrainz has none.
async function chooseSpotify(ids, wikidata, signal) {
  if (ids.length === 1 || !wikidata) return ids[0] ?? null;
  try {
    const data = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${wikidata}&props=claims&format=json&origin=*`, { signal }).then(r => r.json());
    const fromWikidata = (data.entities?.[wikidata]?.claims?.P1902 ?? []).map(c => c.mainsnak?.datavalue?.value).filter(Boolean);
    return ids.find(id => fromWikidata.includes(id)) ?? ids[0] ?? fromWikidata[0] ?? null;
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return ids[0] ?? null;
  }
}

/** Opening of the artist's English Wikipedia article, found through Wikidata. */
export async function loadArtistSummary(wikidata, { signal } = {}) {
  if (!wikidata) return null;
  try {
    const entity = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${wikidata}&props=sitelinks&sitefilter=enwiki&format=json&origin=*`, { signal }).then(r => r.json());
    const title = entity.entities?.[wikidata]?.sitelinks?.enwiki?.title;
    if (!title) return null;
    const page = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replaceAll(' ', '_'))}`, { signal }).then(r => r.ok ? r.json() : null);
    if (!page?.extract) return null;
    return { text: page.extract, title: page.title, url: page.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}` };
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return null;
  }
}

/**
 * The genres side B shows: those in the genre dataset, without single-vote genres (one
 * user's tag is too weak a signal). If every genre has a single vote, all are kept so the
 * record is not empty. Returns { shown, hidden } where hidden counts the dropped genres.
 */
export function fingerprintGenres(artist, known) {
  const inData = artist.genres.filter(g => known(g.id));
  const strong = inData.filter(g => g.count >= 2);
  const shown = strong.length ? strong : inData;
  return { shown, hidden: inData.length - shown.length };
}
