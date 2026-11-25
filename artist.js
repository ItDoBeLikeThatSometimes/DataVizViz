// Artists for side B, fetched live from MusicBrainz (CC0) while the user searches:
//   searchArtists(query)  -> [{ id, name, disambiguation, type, country, score }]
//   loadArtist(id)        -> { id, name, …, genres: [{ id, name, count }], spotify, wikidata }
//   loadArtistSummary(q)  -> opening of the English Wikipedia article (via Wikidata), or null
// MusicBrainz allows about one request per second and answers 503 when busy, so requests
// are queued at least REQUEST_GAP apart and a busy answer is retried a few times.

const MB = 'https://musicbrainz.org/ws/2';
const REQUEST_GAP = 1100, RETRIES = 3;
const cache = new Map();
let queue = Promise.resolve(), lastRequest = 0;

export class BusyError extends Error {}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); }, { once: true });
});

// One MusicBrainz request at a time, spaced out; cached by URL.
function mbFetch(path, signal) {
  const url = `${MB}${path}${path.includes('?') ? '&' : '?'}fmt=json`;
  if (cache.has(url)) return cache.get(url);
  const run = queue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      await sleep(Math.max(0, lastRequest + REQUEST_GAP - Date.now()), signal);
      lastRequest = Date.now();
      const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
      if (response.ok) return response.json();
      if (response.status === 503 && attempt < RETRIES) { await sleep(1500 * (attempt + 1), signal); continue; }
      throw response.status === 503 ? new BusyError('MusicBrainz is busy') : new Error(`MusicBrainz answered ${response.status}`);
    }
  });
  queue = run.catch(() => {});
  const result = run.catch(error => { cache.delete(url); throw error; });
  cache.set(url, result);
  return result;
}

/** Artists matching a name, best match first. */
export async function searchArtists(query, { signal, limit = 8 } = {}) {
  const q = query.trim();
  if (q.length < 2) return [];
  const data = await mbFetch(`/artist?query=${encodeURIComponent(`artist:(${q.replace(/[\\+\-!(){}[\]^"~*?:/]|&&|\|\|/g, ' ')})`)}&limit=${limit}`, signal);
  return (data.artists ?? []).map(a => ({
    id: a.id, name: a.name, disambiguation: a.disambiguation ?? '', type: a.type ?? '',
    country: a.area?.name ?? a.country ?? '', score: a.score ?? 0,
  }));
}

/** An artist with its MusicBrainz genres (with vote counts) and Spotify / Wikidata links. */
export async function loadArtist(id, { signal } = {}) {
  const a = await mbFetch(`/artist/${encodeURIComponent(id)}?inc=genres+url-rels`, signal);
  const urls = (a.relations ?? []).map(r => r.url?.resource ?? '');
  const match = pattern => urls.map(u => u.match(pattern)?.[1]).find(Boolean) ?? null;
  return {
    id: a.id, name: a.name, disambiguation: a.disambiguation ?? '', type: a.type ?? '',
    area: a.area?.name ?? '', begin: a['life-span']?.begin ?? '', end: a['life-span']?.end ?? '', ended: !!a['life-span']?.ended,
    genres: (a.genres ?? []).filter(g => g.count > 0).map(g => ({ id: g.id, name: g.name, count: g.count })).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)),
    spotify: match(/open\.spotify\.com\/artist\/([A-Za-z0-9]+)/),
    wikidata: match(/wikidata\.org\/wiki\/(Q\d+)/),
    url: `https://musicbrainz.org/artist/${a.id}`,
  };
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
