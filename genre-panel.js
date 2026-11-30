// Contents of the genre window: what a genre is (Wikipedia / Wikidata), quick facts, where
// it sits in the MusicBrainz taxonomy (clickable) and artists to start listening with.
// Data: data/genre_info/genre_info.json (built by scripts/build_genre_info.py) plus the
// MusicBrainz genre model. The Spotify player is only loaded when the user asks for it.

import { fingerprintGenres } from './artist.js';
import { playSpotify, autoplayEnabled, setAutoplay } from './spotify.js';

export const GENRE_INFO_FILE = 'data/genre_info/genre_info.json';
export const GENRE_TRACKS_FILE = 'data/genre_info/genre_tracks.json';   // genre-tagged albums to play
const LIST_LIMIT = 10;   // genre names shown per relation before "+N more"

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const languageName = code => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch { return code; } };
const kb = bytes => `${Math.round(bytes / 1000)} kB`;

/** Fetch the genre information file; resolves to { snapshot, genres } or null if missing. */
export async function loadGenreInfo(fetchJson = url => fetch(url).then(r => r.ok ? r.json() : null)) {
  try { return await fetchJson(GENRE_INFO_FILE); } catch { return null; }
}
/** Fetch the genre-tagged albums; resolves to { snapshot, genres } or null if missing. */
export async function loadGenreTracks(fetchJson = url => fetch(url).then(r => r.ok ? r.json() : null)) {
  try { return await fetchJson(GENRE_TRACKS_FILE); } catch { return null; }
}

/** Plain-data view of everything the window shows for one genre (also used by the tests). */
export function panelContent(model, info, id, tracks = null) {
  const g = model.byId.get(id), extra = info?.genres?.[id] ?? null;
  const subgenres = model.links.filter(l => l.source === id).map(l => l.target);
  const names = ids => ids.map(x => ({ id: x, name: model.byId.get(x).name }));
  return {
    id, name: g.name, url: g.url,
    family: model.familyById.get(g.family)?.name ?? '',
    description: extra?.description || g.disambiguation || '',
    summary: extra?.summary ?? null,
    other: extra?.other ? { ...extra.other, language: languageName(extra.other.lang) } : null,
    image: extra?.image ?? null,
    facts: [
      ['Emerged', extra?.inception != null ? (extra.inception < 0 ? `${-extra.inception} BCE` : String(extra.inception)) : ''],
      ['Country of origin', (extra?.countries ?? []).join(', ')],
      ['Origin areas (MusicBrainz)', g.origins.join(', ')],
      ['Also known as', g.aliases.join(', ')],
    ].filter(([, value]) => value),
    relations: [
      ['Subgenre of', names(g.subgenreOf)],
      ['Fusion of', names(g.fusionOf)],
      ['Influenced by', names(g.influencedBy)],
      ['Led to', names(subgenres)],
      ['Influenced', names(g.influenced)],
    ].filter(([, list]) => list.length),
    artists: extra?.artists ?? [],
    notable: extra?.notable ?? [],   // linked from the genre's Wikipedia article
    album: tracks?.genres?.[id] ?? null,   // a release tagged with this genre, played on arrival
    wikidata: extra?.wikidata ? `https://www.wikidata.org/wiki/${extra.wikidata}` : null,
  };
}

/**
 * Fill the window. onTravel(id) moves the drill-down to a genre.
 * The Spotify embed (an iframe from open.spotify.com) is inserted only on click.
 */
export function renderGenrePanel(el, content, { onTravel, onArtist, autoplay = false }) {
  const c = content;
  // An artist's name opens their side B (genre fingerprint) when MusicBrainz knows them.
  const artistName = (name, mbid, extra = '') => mbid && onArtist
    ? `<button class="gp-artist" data-mbid="${escapeHtml(mbid)}" data-name="${escapeHtml(name)}" title="Show ${escapeHtml(name)}'s genres (side B)">${escapeHtml(name)}</button>${extra}`
    : `${escapeHtml(name)}${extra}`;
  const artistRow = a => `<li>
          ${a.spotify ? `<button class="gp-play" data-spotify="${escapeHtml(a.spotify)}" aria-label="Play ${escapeHtml(a.name)} on Spotify">▶</button>` : '<span class="gp-play-none" aria-hidden="true"></span>'}
          <span>${artistName(a.name, a.musicbrainz, a.lead ? ' <span class="gp-lead" title="Named in the introduction of the article">✦</span>' : '')}</span>
          ${a.musicbrainz ? `<a href="https://musicbrainz.org/artist/${escapeHtml(a.musicbrainz)}" target="_blank" rel="noopener" class="gp-small">MusicBrainz ↗</a>` : ''}</li>`;
  const relation = ([label, list]) => {
    const shown = list.slice(0, LIST_LIMIT), rest = list.length - shown.length;
    return `<div class="gp-relation"><dt>${label}</dt><dd>${shown.map(x => `<button class="gp-genre" data-id="${escapeHtml(x.id)}">${escapeHtml(x.name)}</button>`).join('')}${rest > 0 ? `<button class="gp-more" data-rest='${escapeHtml(JSON.stringify(list.slice(LIST_LIMIT)))}'>+${rest} more</button>` : ''}</dd></div>`;
  };
  const otherNote = c.other ? `<p class="gp-note">${c.summary
    ? `The English article is short (${kb(c.other.englishBytes ?? 0)}). There is a more in-depth article in <strong>${escapeHtml(c.other.language)}</strong> (${kb(c.other.bytes)}):`
    : `The English Wikipedia has no article on this genre, but there is one in <strong>${escapeHtml(c.other.language)}</strong> (${kb(c.other.bytes)}):`}
      <a href="${escapeHtml(c.other.url)}" target="_blank" rel="noopener">${escapeHtml(c.other.title)} ↗</a></p>` : '';

  const { scroll } = panelParts(el);
  scroll.innerHTML = `
      <header class="gp-head">
        <div class="eyebrow">${escapeHtml(c.family.toUpperCase())}</div>
        <h2>${escapeHtml(c.name)}</h2>
        ${c.description ? `<p class="gp-description">${escapeHtml(c.description)}</p>` : ''}
      </header>
      ${c.image ? `<figure class="gp-image"><img src="${escapeHtml(c.image.thumb)}" alt="" loading="lazy">
        <figcaption><a href="${escapeHtml(c.image.page)}" target="_blank" rel="noopener">${escapeHtml(c.image.author || 'Wikimedia Commons')}</a>${c.image.license ? `, ${c.image.licenseUrl ? `<a href="${escapeHtml(c.image.licenseUrl)}" target="_blank" rel="noopener">${escapeHtml(c.image.license)}</a>` : escapeHtml(c.image.license)}` : ''}</figcaption></figure>` : ''}
      ${c.summary ? `<section class="gp-summary"><p>${escapeHtml(c.summary.text)}</p>
        <p class="gp-credit">Excerpt (shortened) from Wikipedia: <a href="${escapeHtml(c.summary.url)}" target="_blank" rel="noopener">${escapeHtml(c.summary.title)} ↗</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a></p></section>` : ''}
      ${otherNote}
      ${c.facts.length ? `<dl class="gp-facts">${c.facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>` : ''}
      ${c.relations.length ? `<section><h3>Where it sits</h3><dl class="gp-relations">${c.relations.map(relation).join('')}</dl></section>` : ''}
      ${c.album || c.artists.length || c.notable.length ? `<section class="gp-listen"><h3>Start listening ${autoplaySwitch()}</h3>
        ${c.album ? `<div class="gp-album"><button class="gp-play" data-kind="album" data-spotify="${escapeHtml(c.album.spotify)}" aria-label="Play ${escapeHtml(c.album.title)} on Spotify">▶</button>
          <div><span class="gp-album-title">${escapeHtml(c.album.title)}</span><small>${[c.album.artist && artistName(c.album.artist, c.album.artistMusicbrainz), ...[c.album.type, c.album.year].filter(Boolean).map(escapeHtml)].filter(Boolean).join(' · ')}</small></div></div>
        <p class="gp-credit">Genre pick: tagged ${escapeHtml(c.name)} by ${c.album.tagVotes} MusicBrainz ${c.album.tagVotes === 1 ? 'user' : 'users'}. Autoplay plays this first.</p>` : ''}
        ${c.artists.length ? `<ul>${c.artists.map(artistRow).join('')}</ul>
        <p class="gp-credit">Musicians and bands tagged ${escapeHtml(c.name)} on Wikidata, genre specialists first.</p>` : ''}
        ${c.notable.length ? `<h4>Mentioned in Wikipedia's article on ${escapeHtml(c.summary?.title ?? c.name)}</h4>
        <ul class="gp-notable">${c.notable.map(artistRow).join('')}</ul>
        <p class="gp-credit">Artists the article links to; ✦ marks those named in its introduction.</p>` : ''}
        <p class="gp-credit">Click an artist's name to flip the record to their genres (side B). ▶ next to an artist plays their own top tracks on Spotify, which may be outside this genre (Spotify's player and cookies load from open.spotify.com; full tracks need a Spotify login, otherwise 30-second previews).</p></section>` : ''}
      <p class="gp-links">${[c.summary && `<a href="${escapeHtml(c.summary.url)}" target="_blank" rel="noopener">Wikipedia ↗</a>`, c.wikidata && `<a href="${escapeHtml(c.wikidata)}" target="_blank" rel="noopener">Wikidata ↗</a>`, `<a href="${escapeHtml(c.url)}" target="_blank" rel="noopener">MusicBrainz ↗</a>`].filter(Boolean).join(' · ')}</p>`;

  el.querySelectorAll('.gp-genre').forEach(b => b.addEventListener('click', () => onTravel(b.dataset.id)));
  el.querySelectorAll('.gp-artist').forEach(b => b.addEventListener('click', () => onArtist(b.dataset.mbid, b.dataset.name)));
  el.querySelectorAll('.gp-more').forEach(b => b.addEventListener('click', () => {
    const rest = JSON.parse(b.dataset.rest), frag = document.createDocumentFragment();
    for (const x of rest) {
      const btn = document.createElement('button');
      btn.className = 'gp-genre'; btn.dataset.id = x.id; btn.textContent = x.name;
      btn.addEventListener('click', () => onTravel(x.id));
      frag.append(btn);
    }
    b.replaceWith(frag);
  }));
  bindPlayers(el, autoplay);
}

// The window: scrolling content (re-rendered freely) above a player dock that is never
// re-rendered, because rebuilding or moving the Spotify iframe would stop the music.
function panelParts(el) {
  if (!el.querySelector(':scope > .gp-scroll')) el.innerHTML = '<div class="gp-scroll"></div><div class="gp-player gp-dock" hidden></div>';
  return { scroll: el.querySelector(':scope > .gp-scroll'), player: el.querySelector(':scope > .gp-dock') };
}

// ▶ buttons play that artist in the dock. With autoplay (on arrival, if the switch is on
// and nothing is playing yet) the first playable artist starts.
function bindPlayers(el, autoplay) {
  const player = el.querySelector('.gp-dock');
  const mark = id => el.querySelectorAll('.gp-play').forEach(x => x.classList.toggle('playing', x.dataset.spotify === id));
  const start = b => { player.dataset.current = b.dataset.spotify; mark(b.dataset.spotify); playSpotify(player, b.dataset.kind || 'artist', b.dataset.spotify); };
  el.querySelectorAll('.gp-play').forEach(b => b.addEventListener('click', () => start(b)));
  mark(player.dataset.current);
  const toggle = el.querySelector('.gp-autoplay input');
  toggle?.addEventListener('change', () => setAutoplay(toggle.checked));
  // Autoplay: the genre pick (a release tagged with the genre) when there is one, otherwise
  // the top listed artist; on side B the artist.
  const first = el.querySelector('.gp-play[data-kind="album"]') ?? el.querySelector('.gp-play');
  if (autoplay && first && autoplayEnabled() && !player.dataset.current) start(first);
}
const autoplaySwitch = () => `<label class="gp-autoplay" title="Start the first artist's Spotify player when you arrive"><input type="checkbox"${autoplayEnabled() ? ' checked' : ''}> Autoplay</label>`;

/**
 * Side B window: an artist from MusicBrainz, the opening of its Wikipedia article (when it
 * has loaded), its genres with vote counts (each travels to the genre) and Spotify's player.
 */
export function renderArtistPanel(el, artist, summary, { model, onTravel, autoplay = false, colorOf = g => model.colorOf(g), families = [], onFamily = () => {} }) {
  const life = artist.begin ? `${artist.begin.slice(0, 4)}–${artist.ended ? (artist.end || '?').slice(0, 4) : ''}` : '';
  const facts = [['Type', artist.type], ['Area', artist.area], [artist.type === 'Person' ? 'Born' : 'Active', artist.type === 'Person' ? artist.begin : life]].filter(([, v]) => v);
  const { shown: known, hidden } = fingerprintGenres(artist, id => model.byId.has(id));
  const { scroll } = panelParts(el);
  scroll.innerHTML = `
      <header class="gp-head">
        <div class="eyebrow">SIDE B · ARTIST</div>
        <h2>${escapeHtml(artist.name)}</h2>
        ${artist.disambiguation ? `<p class="gp-description">${escapeHtml(artist.disambiguation)}</p>` : ''}
      </header>
      ${summary ? `<section class="gp-summary"><p>${escapeHtml(summary.text)}</p>
        <p class="gp-credit">Excerpt from Wikipedia: <a href="${escapeHtml(summary.url)}" target="_blank" rel="noopener">${escapeHtml(summary.title)} ↗</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a></p></section>` : ''}
      ${facts.length ? `<dl class="gp-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>` : ''}
      ${families.length > 1 ? `<section><h3>Share of the votes by genre family</h3><ul class="gp-shares">${families.map(f => `<li style="--dot:${f.color}" data-family="${escapeHtml(f.id)}" tabindex="0" title="${f.votes} ${f.votes === 1 ? 'vote' : 'votes'}"><i></i><span>${escapeHtml(f.name)}${f.members ? `<small>${f.members.map(m => `${escapeHtml(m.name)} ${m.votes}`).join(' · ')}</small>` : ''}</span><b>${f.percent}%</b></li>`).join('')}</ul></section>` : ''}
      <section><h3>Genres on MusicBrainz</h3>
        ${known.length ? `<div class="gp-artist-genres">${known.map(g => `<button class="gp-genre" data-id="${escapeHtml(g.id)}" style="--dot:${colorOf(model.byId.get(g.id))}"><i></i>${escapeHtml(model.byId.get(g.id).name)} <span>${g.count}</span></button>`).join('')}</div>
        <p class="gp-credit">Numbers are votes by MusicBrainz users${hidden ? `; ${hidden} ${hidden === 1 ? 'genre' : 'genres'} with a single vote not shown` : ''}. Click a genre to flip to side A and travel there.</p>`
        : `<p class="gp-note">No genres tagged yet. <a href="${escapeHtml(artist.url)}" target="_blank" rel="noopener">Add them on MusicBrainz ↗</a></p>`}
      </section>
      ${artist.spotify ? `<section class="gp-listen"><h3>Listen ${autoplaySwitch()}</h3><ul><li><button class="gp-play" data-spotify="${escapeHtml(artist.spotify)}" aria-label="Play ${escapeHtml(artist.name)} on Spotify">▶</button><span>${escapeHtml(artist.name)} on Spotify</span></li></ul>
        <p class="gp-credit">▶ plays on Spotify (Spotify's player and cookies load from open.spotify.com; full tracks need a Spotify login, otherwise 30-second previews).</p></section>` : ''}
      <p class="gp-links">${[summary && `<a href="${escapeHtml(summary.url)}" target="_blank" rel="noopener">Wikipedia ↗</a>`, artist.wikidata && `<a href="https://www.wikidata.org/wiki/${escapeHtml(artist.wikidata)}" target="_blank" rel="noopener">Wikidata ↗</a>`, `<a href="${escapeHtml(artist.url)}" target="_blank" rel="noopener">MusicBrainz ↗</a>`].filter(Boolean).join(' · ')}</p>`;
  el.querySelectorAll('.gp-genre').forEach(b => b.addEventListener('click', () => onTravel(b.dataset.id)));
  // Rows of the share list highlight their family on the record (and back, see app.js).
  el.querySelectorAll('.gp-shares li').forEach(li => {
    for (const type of ['mouseenter', 'focus']) li.addEventListener(type, () => onFamily(li.dataset.family));
    for (const type of ['mouseleave', 'blur']) li.addEventListener(type, () => onFamily(''));
  });
  if (artist.spotify) bindPlayers(el, autoplay && 'artist');
}
