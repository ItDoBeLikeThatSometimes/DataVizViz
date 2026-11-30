import { loadGenreModel, LINK_LABEL, DATA_FILES, NO_PARENT_FAMILY, COLOR_MODES, normalizeText } from './genres.js';
import { selectGraph, selectUnconnected, searchGenres } from './graph.js';
import { svgElement } from './svg.js';
import { radialView, setSpinning, spinTransform, spinAngle } from './radial-view.js';
import { startFpsMeter } from './fps-meter.js';
import { loadGenreInfo, loadGenreTracks, panelContent, renderGenrePanel, renderArtistPanel } from './genre-panel.js';
import { artistView } from './artist-side.js';
import { searchArtists, loadArtist, loadArtistSummary, BusyError, BlockedError, resetMusicBrainzBlock, DEMO } from './artist.js';
import { navigationPath, isUpstream, layoutRadial, CENTER_DOT, NODE_DOT } from './radial.js';

const $ = id => document.getElementById(id);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const chart = $('chart'), container = $('chart-container'), stage = $('chart-stage'), recordBox = $('chart-record'), fxWorld = $('chart-fx').querySelector('g');

let view = radialView;
let model, graph, layout, world, unconnected = [];
const defaults = () => ({ families: new Set(model.families.map(f => f.id)), query: '', selectedId: '', artist: null });
let state;
let scale = 1, viewOffset = { x: 16, y: 16 }, hoveredId = '', renderPending = false, searchTimer;

// ---------------------------------------------------------------- controls

function initializeControls() {
  for (const family of model.families) {
    const button = document.createElement('button');
    button.className = 'family-pill'; button.style.setProperty('--family-color', family.color); button.dataset.family = family.id;
    button.innerHTML = `<i aria-hidden="true"></i><span>${escapeHtml(family.name)}</span><span class="family-count">${family.count}</span>`;
    button.addEventListener('click', () => {
      if (state.families.has(family.id)) state.families.delete(family.id); else state.families.add(family.id);
      render();
    });
    $('family-filters').append(button);
  }
  initializeFamilyFold();
  $('select-all-families').addEventListener('click', () => { state.families = defaults().families; render(); });
  $('clear-families').addEventListener('click', () => { state.families.clear(); render(); });
  initializeSearch();
  $('clear-search').addEventListener('click', () => { clearTimeout(searchTimer); state.query = ''; if (!state.families.size) state.families = defaults().families; render(); });
  $('reset').addEventListener('click', () => { clearTimeout(searchTimer); state = defaults(); render(); });
  // Using any control stops a search walk in progress (choosing a search result then starts a new one).
  for (const bar of document.querySelectorAll('.explorer-toolbar, .filter-bar')) for (const type of ['click', 'change']) bar.addEventListener(type, stopWalk, true);
  $('record-select').addEventListener('change', event => selectGenre(event.target.value, true));
  $('color-mode').addEventListener('change', event => setColorMode(event.target.value));
  $('zoom-in').addEventListener('click', () => zoomAt(1.2));
  $('zoom-out').addEventListener('click', () => zoomAt(1 / 1.2));
  $('fit').addEventListener('click', resetView);
  $('export').addEventListener('click', exportSvg);
  new ResizeObserver(() => {
    if (!layout || renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => { renderPending = false; applyTransform(); });
  }).observe(container);
}

// The main-genre buttons take two rows and a fading part of the third until "Show all" is
// pressed, so the 115 buttons do not push the chart down the page. Tabbing into a hidden
// button opens the list.
const familyFold = { open: false };
function initializeFamilyFold() {
  const list = $('family-filters'), toggle = $('family-more');
  list.classList.add('collapsible');
  const layoutFold = () => {
    const first = list.firstElementChild;
    if (!first) return;
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0, row = first.offsetHeight + gap;
    const closed = 2 * row + 0.55 * first.offsetHeight, fits = list.scrollHeight <= closed + row * 0.5;
    toggle.hidden = fits;
    const open = familyFold.open || fits;
    list.classList.toggle('collapsed', !open);
    list.style.setProperty('--fade', `${Math.round(first.offsetHeight * 0.9)}px`);
    list.style.maxHeight = `${open ? list.scrollHeight : closed}px`;
    toggle.textContent = familyFold.open ? 'Show fewer main genres ▴' : `Show all ${model.families.length} main genres ▾`;
    toggle.setAttribute('aria-expanded', String(familyFold.open));
  };
  toggle.addEventListener('click', () => { familyFold.open = !familyFold.open; layoutFold(); });
  list.addEventListener('focusin', () => { if (!familyFold.open && !toggle.hidden) { familyFold.open = true; layoutFold(); } });
  new ResizeObserver(layoutFold).observe(list.parentElement);
  layoutFold();
}

function syncControls() {
  if (document.activeElement !== $('search')) $('search').value = state.query;
  for (const button of $('family-filters').children) {
    button.setAttribute('aria-pressed', String(state.families.has(button.dataset.family)));
    button.style.setProperty('--family-color', model.familyById.get(button.dataset.family).color);   // side B may recolour a family
  }
  $('family-selection-count').textContent = `${state.families.size} of ${model.families.length} selected`;
  $('select-all-families').disabled = state.families.size === model.families.length;
  $('clear-families').disabled = !state.families.size;
}

// ---------------------------------------------------------------- search dropdown
// Type-ahead lookup (combobox pattern): typing lists matching genres without touching the
// chart; choosing one goes to it. "Show all matches" keeps search-as-filter available.

let searchOptions = [], activeOption = -1;
// The dropdown has two columns: genres (instant, from the dataset) and artists (from
// MusicBrainz, after a short pause in typing). Arrow keys move within a column, ←/→ switch.
const ARTIST_DELAY = 450;
let artistTimer = 0, artistSearch = null, artistState = { query: '', status: 'idle', results: [] };

function initializeSearch() {
  const input = $('search'), list = $('search-results');
  input.addEventListener('input', () => {
    updateSearchList();
    scheduleArtistSearch(input.value);
    if (!input.value.trim() && state.query) { state.query = ''; render(); }
  });
  input.addEventListener('keydown', event => {
    if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key) && !list.hidden && searchOptions.length) {
      const current = searchOptions[activeOption], column = current?.column ?? 'genre';
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (!current) return;
        const target = event.key === 'ArrowRight' ? 'artist' : 'genre', first = searchOptions.findIndex(o => o.column === target);
        if (first >= 0 && target !== column) { event.preventDefault(); setActiveOption(first); }
        return;
      }
      event.preventDefault();
      const indices = searchOptions.map((o, i) => o.column === column ? i : -1).filter(i => i >= 0);
      const at = indices.indexOf(activeOption), step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveOption(indices[(at + step + indices.length) % indices.length]);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); updateSearchList();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!list.hidden && activeOption >= 0) chooseOption(searchOptions[activeOption]);
      else if (input.value.trim()) showAllMatches(input.value);
    } else if (event.key === 'Escape') {
      if (!list.hidden) closeSearch();
      else if (input.value) { input.value = ''; if (state.query) { state.query = ''; render(); } }
    }
  });
  input.addEventListener('focus', () => { if (input.value.trim() && input.value !== state.query) updateSearchList(); });
  input.addEventListener('blur', () => setTimeout(closeSearch, 120));
  list.addEventListener('mousedown', event => event.preventDefault());   // keep focus in the input
  list.addEventListener('click', event => {
    const item = event.target.closest('[data-index]');
    if (item) chooseOption(searchOptions[Number(item.dataset.index)]);
  });
}

function scheduleArtistSearch(text) {
  clearTimeout(artistTimer); artistSearch?.abort();
  const q = text.trim();
  if (q.length < 2) { artistState = { query: q, status: 'idle', results: [] }; return; }
  artistState = { query: q, status: 'waiting', results: [] };
  artistTimer = setTimeout(async () => {
    const request = artistSearch = new AbortController();
    artistState = { query: q, status: 'loading', results: [] }; updateSearchList();
    try {
      const results = await searchArtists(q, { signal: request.signal });
      if (request.signal.aborted) return;
      artistState = { query: q, status: 'done', results };
    } catch (error) {
      if (error.name === 'AbortError') return;
      artistState = { query: q, status: error instanceof BlockedError ? 'blocked' : error instanceof BusyError ? 'busy' : 'error', results: [] };
    }
    if ($('search').value.trim() === q) updateSearchList();
  }, ARTIST_DELAY);
}

// Wrap the part of the name that matches the query (accent-insensitive) in <mark>.
function highlightMatch(text, query) {
  const q = normalizeText(query).trim();
  let flat = '', map = [];
  [...text].forEach((ch, i) => { const n = normalizeText(ch); flat += n; for (let k = 0; k < n.length; k++) map.push(i); });
  const at = q ? flat.indexOf(q) : -1, chars = [...text];
  if (at < 0) return escapeHtml(text);
  const from = map[at], to = map[at + q.length - 1] + 1;
  return `${escapeHtml(chars.slice(0, from).join(''))}<mark>${escapeHtml(chars.slice(from, to).join(''))}</mark>${escapeHtml(chars.slice(to).join(''))}`;
}

function searchContext(g) {
  if (g.subgenreOf.length) return g.paths[0].split(' > ').slice(0, -1).join(' › ');
  if (g.fusionOf.length) return `Fusion of ${g.fusionOf.map(id => model.byId.get(id).name).join(' + ')}`;
  if (model.children.get(g.id).length) return 'Top-level genre';
  return g.origins.length ? g.origins.join(', ') : 'No subgenre or fusion links';
}

function updateSearchList() {
  const input = $('search'), list = $('search-results'), text = input.value;
  if (!text.trim()) { closeSearch(); return; }
  const previous = searchOptions[activeOption];
  const { results, total } = searchGenres(model, text);
  const genres = results.map(r => ({ type: 'genre', column: 'genre', ...r }));
  if (total > 1) genres.push({ type: 'all', column: 'genre', total });
  const artists = artistState.query === text.trim() ? artistState.results.map(a => ({ type: 'artist', column: 'artist', artist: a })) : [];
  searchOptions = [...genres, ...artists];

  const option = (o, i) => {
    const item = document.createElement('li');
    item.id = `search-option-${i}`; item.setAttribute('role', 'option'); item.dataset.index = i;
    if (o.type === 'all') {
      item.className = 'search-all';
      item.innerHTML = `Show all ${o.total} matches in the chart <span aria-hidden="true">↵</span>`;
    } else if (o.type === 'artist') {
      const a = o.artist, info = [a.disambiguation, a.type, a.country].filter(Boolean).join(' · ');
      item.innerHTML = `<span class="search-name search-artist">${highlightMatch(a.name, text)}</span><small>${escapeHtml(info || 'Artist')}</small>`;
    } else {
      const g = o.genre, note = o.matchedOn === 'alias' ? `also “${highlightMatch(o.matched, text)}” · ` : o.matchedOn === 'origin' ? `from ${highlightMatch(o.matched, text)} · ` : o.matchedOn === 'spelling' ? 'similar spelling · ' : '';
      item.innerHTML = `<span class="search-name" style="--dot:${model.colorOf(g)}">${o.matchedOn === 'name' ? highlightMatch(g.name, text) : escapeHtml(g.name)}</span><small>${note}${escapeHtml(searchContext(g))}</small>`;
    }
    return item;
  };
  const note = textContent => { const li = document.createElement('li'); li.className = 'search-empty'; li.setAttribute('aria-disabled', 'true'); li.textContent = textContent; return li; };
  const column = (title, id, items, empty) => {
    const col = document.createElement('div');
    col.className = 'search-col'; col.setAttribute('role', 'group'); col.setAttribute('aria-labelledby', id);
    const head = document.createElement('div'); head.className = 'search-col-title'; head.id = id; head.textContent = title;
    const ul = document.createElement('ul'); ul.append(...(items.length ? items : [note(empty)]));
    col.append(head, ul);
    return col;
  };
  const artistEmpty = { idle: 'Type 2 letters or more', waiting: 'Searching MusicBrainz…', loading: 'Searching MusicBrainz…', busy: 'MusicBrainz is busy right now (it limits how often it can be asked); try again in a minute', blocked: 'MusicBrainz is not answering requests from your network right now (its API is limited separately from the website). Try again in a few minutes, or open the page with ?demo for test artists', error: 'MusicBrainz could not be reached', done: `No artist matches “${text.trim()}”` }[artistState.query === text.trim() ? artistState.status : 'waiting'];
  list.replaceChildren(
    column('Genres', 'search-genres-title', genres.map((o, i) => option(o, i)), `No genre matches “${text.trim()}”`),
    column('Artists · MusicBrainz', 'search-artists-title', artists.map((o, i) => option(o, genres.length + i)), artistEmpty));
  list.hidden = false; input.setAttribute('aria-expanded', 'true');
  // Keep the highlighted option when the artist column fills in.
  const keep = previous ? searchOptions.findIndex(o => o.type === previous.type && (o.genre?.id ?? o.artist?.id ?? o.type) === (previous.genre?.id ?? previous.artist?.id ?? previous.type)) : -1;
  setActiveOption(keep >= 0 ? keep : searchOptions.length ? 0 : -1);
}

function setActiveOption(index) {
  activeOption = index;
  for (const item of $('search-results').querySelectorAll('[role="option"]')) item.setAttribute('aria-selected', String(Number(item.dataset.index) === index));
  const active = index >= 0 ? $(`search-option-${index}`) : null;
  if (active) { $('search').setAttribute('aria-activedescendant', active.id); active.scrollIntoView({ block: 'nearest' }); }
  else $('search').removeAttribute('aria-activedescendant');
}

function closeSearch() {
  $('search-results').hidden = true; $('search').setAttribute('aria-expanded', 'false'); $('search').removeAttribute('aria-activedescendant');
  activeOption = -1;
}

function chooseOption(option) {
  if (option.type === 'all') return showAllMatches($('search').value);
  if (option.type === 'artist') return showArtist(option.artist.id, option.artist.name);
  goToGenre(option.genre.id);
}

// Go to one genre: the drill-down walks to it and centres it.
function goToGenre(id) {
  const g = model.byId.get(id);
  if (state.artist) { closeSearch(); $('search').value = ''; return leaveArtist(id); }
  closeSearch(); $('search').value = ''; state.query = '';
  if (!g.familyIds.some(f => state.families.has(f))) for (const f of g.familyIds) state.families.add(f);
  walkTo(id);   // walks up and down the trail to it
}

// The drill-down shows a search result by walking to it one level at a time: up to the
// genre the current position shares with it (or the overview), then down its subgenre
// trail. Every step is one continuous camera move, so it reads as travelling through the
// layers rather than as a cut:
//   down  pan until the next genre is in the middle, then zoom straight into it while the
//         rest fades; at the moment its dot is as large as a centre dot, the next level is
//         drawn with it at the centre and its neighbours grow out of it.
//   up    (to a parent, fusion component or influence: any arrow into the centre)
//         the current neighbours fold into the centre genre, then the level above is drawn
//         with the camera on that genre (same place, same size) and zooms out to fit.
// Esc skips to the end; clicking anything stops the walk.
// Durations in ms. Tuned for smooth frames: with the chart no longer redrawn per frame the
// moves stopped losing time to lag, so they were lengthened to keep the same feel.
const WALK = { pan: 750, zoomIn: 820, fold: 480, zoomOut: 1150, pause: 450 };
const EASE = { inOut: 'cubic-bezier(.45,0,.55,1)', in: 'cubic-bezier(.55,0,.85,.35)', out: 'cubic-bezier(.15,.65,.35,1)' };
let walk = null;
// Stopping part-way redraws the current genre plainly (no zoomed camera or faded marks left).
function stopWalk() { if (walk) { walk = null; setSpinning(false); render(); } }

// A camera puts world point (x, y) at the centre of the visible chart area at scale s.
const camera = (s, x, y) => {
  const cx = container.scrollLeft + container.clientWidth / 2, cy = container.scrollTop + container.clientHeight / 2;
  return { s, x: cx - x * s, y: cy - y * s };
};
const fitted = () => ({ s: scale, x: viewOffset.x, y: viewOffset.y });
const done = animation => animation.finished.catch(() => {});
// Camera moves on the GPU. The world keeps its fitted transform attribute; instead the
// chart stage (record, chart and effects layers) is moved with a CSS transform on its own compositor layer (will-change),
// set every frame from requestAnimationFrame. The browser draws the chart once at 1× and
// only scales that image while the camera moves, so nothing is re-rendered per frame
// (the image is slightly soft while enlarged and sharp again when it lands at 1×).
// Scale changes geometrically and the screen-centre point moves linearly, which keeps the
// zoom speed even. `alive()` stops the move when the walk is cancelled.
// The image is enlarged at most GPU_MAX_ZOOM times; beyond that the 1× image turns blocky.
// The level must be drawn without fades (entry mode 'still'), or the image is redrawn
// every frame. It is shown at its start position for two frames before moving, so the
// browser has finished drawing it.
const GPU_MAX_ZOOM = 3.5;
function prepareGpuLayer() { stage.style.transformOrigin = '0 0'; stage.style.willChange = 'transform'; container.classList.add('camera-moving'); }
// A GPU camera move. Cameras are { s, x, y }: the scale and the world point at the centre
// of the visible chart. The world keeps its fitted transform attribute; the <svg> element
// is moved with a CSS transform on its own layer, so the chart is not redrawn per frame.
// Scale changes geometrically and the centre point linearly (an even-feeling zoom). The
// transform is left in place at the end (call releaseGpu); if the page draws no frames (a
// background tab) the move jumps to its end after a timeout instead of waiting forever.
const centreOf = cam => ({ s: cam.s, x: (container.scrollLeft + container.clientWidth / 2 - cam.x) / cam.s, y: (container.scrollTop + container.clientHeight / 2 - cam.y) / cam.s });
function gpuMove(from, to, ms, ease, alive) {
  const end = fitted();
  prepareGpuLayer();
  const place = e => holdCamera({ s: from.s * Math.pow(to.s / from.s, e), x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }, end);
  place(0);   // before the next paint
  return new Promise(resolve => {
    let start = 0, finished = false;
    const finish = () => { if (!finished) { finished = true; place(1); resolve(); } };
    const fallback = setTimeout(finish, ms + 600);
    const frame = now => {
      if (finished) return;
      const t = Math.min(1, (now - start) / ms);
      if (!alive() || t >= 1) { clearTimeout(fallback); return finish(); }
      place(ease(t));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(() => requestAnimationFrame(now => { start = now; frame(now); }));   // drawn before moving
  });
}
// Show the chart through camera { s, x, y } (world point x, y at the centre) by moving the
// stage, relative to the fitted world transform `end`.
function holdCamera(at, end = fitted()) {
  const cam = camera(at.s, at.x, at.y), r = cam.s / end.s;
  stage.style.transform = `translate(${cam.x - r * end.x}px, ${cam.y - r * end.y}px) scale(${r})`;
}
function releaseGpu() {
  stage.style.transform = ''; stage.style.willChange = ''; stage.style.transformOrigin = ''; container.classList.remove('camera-moving');
  for (const a of chartFades) a.cancel();
  chartFades = []; fxClear();
  moveLens();
}
const EASE_FN = {
  out: t => 1 - Math.pow(1 - t, 3),
  in: t => t * t * t,
  inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};
// Zoom out of a genre into the level above: from the old genre, enlarged, to the fitted view.
async function gpuZoomOut(fromScale, fromX, fromY, ms, alive) {
  const end = fitted();
  await gpuMove({ s: Math.min(fromScale, end.s * GPU_MAX_ZOOM), x: fromX, y: fromY }, centreOf(end), ms, EASE_FN.out, alive);
  releaseGpu();
}
const dotRadius = id => Number(world.querySelector(`.radial-node[data-id="${CSS.escape(id)}"] .node-dot`)?.getAttribute('r') || 0);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// After a dive the new level opens out of its centre genre. Every genre moving outward from
// the centre by the same factor is the same as the whole chart growing from the centre, so
// the level is drawn once, in place, and the chart is scaled up from the centre on the GPU
// while it fades in (no redraw per frame, however many genres). The centre genre waits on
// the effects layer, so it keeps its size; the record fades in under it.
const EXPAND = { ms: 650, from: 0.25 };
async function expandLevel(keepId, alive) {
  if (reducedMotion()) return;
  const ox = viewOffset.x + layout.center.x * scale, oy = viewOffset.y + layout.center.y * scale;
  lift([world.querySelector(`.radial-node[data-id="${CSS.escape(keepId)}"]`)]);
  chart.style.transformOrigin = `${ox}px ${oy}px`; chart.style.willChange = 'transform, opacity';
  const grow = chart.animate([{ transform: `scale(${EXPAND.from})`, opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: EXPAND.ms, easing: 'cubic-bezier(.2,.75,.2,1)' });
  recordBox.animate([{ opacity: 0 }, { opacity: 1 }], { duration: EXPAND.ms });
  await Promise.race([done(grow), sleep(EXPAND.ms + 400)]);   // a tab that draws no frames still moves on
  grow.cancel();
  chart.style.transformOrigin = ''; chart.style.willChange = '';
  if (alive()) fxClear();
}
// While the camera pans to the next genre, everything else fades: first all but the genre,
// its link to the centre and the centre itself dim, then all but the genre go, its label
// too. The genre, the centre and their link are copied to the effects layer and the chart
// fades as one image underneath, so no frame of the pan redraws the chart.
function panFades(nextId, here, alive) {
  view.highlight(world, layout, nextId);
  const node = id => world.querySelector(`.radial-node[data-id="${CSS.escape(id)}"]`);
  const links = [...world.querySelectorAll('.radial-edge')].filter(el => [el.dataset.source, el.dataset.target].includes(nextId) && [el.dataset.source, el.dataset.target].includes(here));
  // Copies keep the draw order: links first, then the centre, then the genre on top.
  const rest = lift([...links, here && node(here)]), [target] = lift([node(nextId)]);
  fadeChart([{ opacity: 1 }, { opacity: .3, offset: .5 }, { opacity: 0 }], WALK.pan);
  setTimeout(() => {
    if (!alive()) return;
    const out = { duration: WALK.pan * .45, fill: 'forwards' };
    for (const el of rest) el.animate([{ opacity: 1 }, { opacity: 0 }], out);
    target?.querySelector('.graph-label')?.animate([{ opacity: 1 }, { opacity: 0 }], out);
  }, WALK.pan * .5);
}
// Fade every node and link that `keep` rejects.
// Reads every start value before starting any animation: reading a computed style right
// after starting an animation forces a full style recalculation, once per element.
function fadeMarks(keep, opacity, ms) {
  const marks = [...world.querySelectorAll('.radial-node, .radial-edge')].filter(el => !keep(el));
  const from = marks.map(el => getComputedStyle(el).opacity);
  return Promise.all(marks.map((el, i) => done(el.animate([{ opacity: from[i] }, { opacity }], { duration: ms, fill: 'forwards' }))));
}

async function walkTo(id) {
  stopWalk();
  const steps = navigationPath(model, state.query.trim() ? '' : state.selectedId, id);
  if (!steps.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return selectGenre(id);
  const w = walk = { target: id };
  await closePanelAnimated();   // the window closes the way it opened, backwards
  if (walk !== w) { if (!walk && panelWanted() && !panel.open) openPanel(); return; }
  const draw = (nextId, entry) => { radialView.entry = entry; state.selectedId = nextId; state.query = ''; render(); };

  // Down: pan, then zoom into the next genre until its dot matches the coming centre dot.
  const goDown = async (nextId, here) => {
    const alive = () => walk === w;
    const node = layout.byId.get(nextId);
    if (!node) {
      // Not on screen (e.g. a genre without subgenre or fusion links, which the overview
      // does not show): with no dot to aim at, the camera dives into the record's centre
      // while this level fades, and the new level opens out of the centre.
      const c = { s: scale, x: layout.center.x, y: layout.center.y };
      prepareGpuLayer();
      fadeChart([{ opacity: 1 }, { opacity: 0 }], WALK.zoomIn * 0.8);
      await gpuMove(centreOf(fitted()), { ...c, s: scale * GPU_MAX_ZOOM * 0.6 }, WALK.zoomIn, EASE_FN.in, alive);
      if (!alive()) return releaseGpu();
      draw(nextId, { keep: nextId, mode: 'still' });
      releaseGpu();
      return expandLevel(nextId, alive);
    }
    const coming = layoutRadial(model, { center: nextId, families: [...state.families] });
    const endScale = CENTER_DOT * coming.emphasis * fitScale(coming.bounds) / dotRadius(nextId);
    // Pan (GPU) while the rest fades: first dim everything but the genre, its link and the
    // centre, then let all but the genre go. The fades finish during the pan, so the zoom
    // that follows scales an image that no longer changes.
    panFades(nextId, here, alive);
    const target = { s: scale, x: node.x, y: node.y };
    await gpuMove(centreOf(fitted()), target, WALK.pan, EASE_FN.inOut, alive);
    if (!alive()) return releaseGpu();
    // Zoom (GPU) straight into the genre until its dot matches the coming centre dot.
    await gpuMove(target, { ...target, s: endScale }, WALK.zoomIn, EASE_FN.in, alive);
    if (!alive()) return releaseGpu();
    draw(nextId, { keep: nextId, mode: 'still' });   // the new level, at the same camera…
    releaseGpu();                                     // …so dropping the zoomed image does not jump
    const opening = expandLevel(nextId, alive);
    // The new centre sits mid-screen at fit already; only a clamped fit needs a nudge.
    const at = { s: scale, x: layout.center.x, y: layout.center.y }, end = centreOf(fitted());
    if (Math.hypot(at.x - end.x, at.y - end.y) * scale > 1) { await gpuMove(at, end, 400, EASE_FN.out, alive); releaseGpu(); }
    await opening;
  };

  // Up to a genre whose view shows the current one (its parent, a fusion component, an
  // influence): the dive played backwards. The neighbours fade while the camera zooms out of
  // the current genre until its dot is the size it has in the level above; that level then
  // takes over around it, at the same camera, and fades in while the camera pans to its
  // centre. On the last step that pan is also the window's pan (see openPanel), so the
  // record goes straight to the left instead of to the middle first.
  let handoff = null;
  const goUpTo = async (nextId, here, coming, last) => {
    const alive = () => walk === w;
    const c = layout.center, oldRadius = dotRadius(here) || CENTER_DOT;
    const node = coming.byId.get(here), size = NODE_DOT * (coming.emphasis ?? 1) * fitScale(coming.bounds);
    prepareGpuLayer();
    const [copy] = lift([world.querySelector('.radial-center')]);
    const out = { duration: WALK.zoomOut * .45, fill: 'forwards' };
    copy?.querySelector('.graph-label')?.animate([{ opacity: 1 }, { opacity: 0 }], out);
    fadeChart([{ opacity: 1 }, { opacity: 0 }], out.duration, [chart, recordBox]);   // the record too, as it fades in after a dive
    await gpuMove({ s: scale, x: c.x, y: c.y }, { s: size / oldRadius, x: c.x, y: c.y }, WALK.zoomOut, EASE_FN.out, alive);
    if (!alive()) return releaseGpu();
    draw(nextId, { keep: here, mode: 'still' });
    releaseGpu();
    const from = { s: scale, x: node.x, y: node.y }, ms = last ? PANEL.pan : WALK.pan;
    prepareGpuLayer();
    const [kept] = lift([world.querySelector(`.radial-node[data-id="${CSS.escape(here)}"]`)]);
    kept?.querySelector('.graph-label')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, fill: 'backwards' });
    fadeChart([{ opacity: 0 }, { opacity: 1 }], ms, [chart, recordBox]);
    if (last) { handoff = from; return holdCamera(from); }   // openPanel pans on from here
    await gpuMove(from, centreOf(fitted()), ms, EASE_FN.inOut, alive);
    releaseGpu();
  };

  const goUp = async (nextId, here, last) => {
    const coming = nextId ? layoutRadial(model, { center: nextId, families: [...state.families] }) : null;
    if (coming?.byId.has(here) && dotRadius(here)) return goUpTo(nextId, here, coming, last);
    // Out to the overview (no dot to pan to): fold into the current genre and pull back.
    const c = layout.center, centreScreen = here ? dotRadius(here) * scale : 0;
    // Promote the chart to its own GPU layer now, at normal size: the browser then keeps
    // drawing it at that size, also the new level, instead of at the enlarged start of the
    // zoom-out (up to 3.5×, many times the pixels).
    prepareGpuLayer();
    const folding = [...world.querySelectorAll('.radial-node')].filter(el => el.dataset.id !== here);
    const from = folding.map(el => getComputedStyle(el).transform);   // all reads first (see fadeMarks)
    const edges = fadeMarks(el => el.classList.contains('radial-node'), 0, WALK.fold * .6);
    const folds = folding.map((el, i) => done(el.animate([{ transform: from[i], opacity: 1 }, { transform: `translate(${c.x}px, ${c.y}px)`, opacity: 0 }], { duration: WALK.fold, easing: EASE.in, fill: 'forwards' })));
    world.querySelector(`.radial-node[data-id="${CSS.escape(here)}"] .graph-label`)?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: WALK.fold, fill: 'forwards' });
    await Promise.race([Promise.all([...folds, edges]), sleep(WALK.fold + 400)]);   // a tab that draws no frames still moves on
    if (walk !== w) return releaseGpu();
    draw(nextId, { keep: here, mode: 'still' });
    const old = here && layout.byId.get(here), r = here ? dotRadius(here) : 0;
    if (old && r) await gpuZoomOut(centreScreen / r, old.x, old.y, WALK.zoomOut, () => walk === w);
    else await gpuZoomOut(scale * 1.8, layout.center.x, layout.center.y, WALK.zoomOut, () => walk === w);
  };

  for (const [i, nextId] of steps.entries()) {
    if (walk !== w || !view.centerOnSelect) return;
    if (i) { await sleep(WALK.pause); if (walk !== w) return; }
    const here = state.selectedId;
    const up = isUpstream(model, here, nextId);
    setSpinning(up ? -1 : 1);   // the record turns back when zooming out
    await (up ? goUp : goDown)(nextId, here, i === steps.length - 1);
  }
  const from = handoff;
  handoff = null;
  if (walk === w) { walk = null; setSpinning(false); recordView(); if (panelWanted()) return openPanel(from); }
  if (from) releaseGpu();
}
// ---------------------------------------------------------------- genre panel
// When the drill-down comes to rest on a genre, the camera pans so the record sits on the
// left, then a line is drawn from the centre genre: 45° up to the right, then straight
// across to the window, where it splits up and down to draw the window's outline. The
// window (#genre-panel) will hold information about the genre.
const PANEL = { pan: 750, line: 420, outline: 650, left: 0.55, margin: 28 };
const panel = { open: false, animating: false };
let genreInfo = null;   // data/genre_info/genre_info.json, or null until loaded / if missing
let genreTracks = null; // data/genre_info/genre_tracks.json: a genre-tagged album per genre
let holdPanel = false;   // while a back / forward step swaps the view, the window waits
const panelWanted = () => (view?.centerOnSelect && layout?.mode === 'focus' || layout?.mode === 'artist') && !walk && !flipping && !holdPanel;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// The part of the chart the drawing is fitted into: all of it, or left of the window.
let keepBeside = false;   // keep the chart left of the window while it is closed (during a flip)
function chartArea() {
  return panel.open || keepBeside ? { x: 0, width: Math.min(container.clientWidth, panelRect().x0) - 12 } : { x: 0, width: container.clientWidth };
}
// The window's place, measured on the chart frame (not the chart area, which shrinks to
// the space left of the window while it is open).
const frame = container.parentElement;
function panelRect() {   // in chart-area coordinates (the chart area starts at the frame's left edge)
  const W = frame.clientWidth, H = container.clientHeight, m = PANEL.margin;
  return { x0: Math.round(W * PANEL.left), x1: W - m, y0: m, y1: H - m };
}
// While the window is open the chart area ends where the window begins, so zooming and
// scrolling stay on the left and nothing slides under the window.
function setChartBeside(on) {
  const width = on ? `${panelRect().x0}px` : '';
  if (container.style.width === width) return;
  container.style.width = width;
  if (layout) applyTransform();
}
function closePanel() {
  panel.open = false; panel.animating = false;
  setChartBeside(keepBeside);
  $('callout').replaceChildren(); $('genre-panel').hidden = true;
  $('genre-panel').getAnimations().forEach(a => a.cancel());   // e.g. the faded-out end of a close
  $('genre-panel').replaceChildren(); delete $('genre-panel').dataset.shown;   // also stops a playing Spotify player
  world?.querySelector('.callout-link')?.remove(); fxWorld.querySelector('.callout-link')?.remove();
}
// Pan from the centred view to the left area, then draw the line and the outline.
// start: a camera ({ s, x, y }, the world point at the centre) to pan from instead, held by
// a walk that zoomed out (its fades are still running and end with this pan).
async function openPanel(start = null) {
  const from = fitted();
  panel.animating = !reducedMotion();   // set first: resetView would draw the finished outline
  panel.open = true; resetView();      // fits into the left area and sets the end camera
  if (!panel.animating) { releaseGpu(); setChartBeside(true); drawCallout(false); return fillPanel(false, true); }   // reduced motion: still an arrival
  const a = start ?? centreOf(from), b = centreOf(fitted());
  if (Math.hypot(a.x - b.x, a.y - b.y) * b.s > 1 || Math.abs(a.s / b.s - 1) > .01) {   // already in place after a flip
    await gpuMove(a, b, PANEL.pan, EASE_FN.inOut, () => panel.open);
  }
  releaseGpu();
  if (!panel.open) return;
  setChartBeside(true);   // after the pan: the record is already left of the window
  await drawCallout(true);
  if (!panel.open) return;
  panel.animating = false;
  fillPanel(true);
}
// Contents of the window for the centre genre; fades in after the outline is drawn.
// arrival: the window has just opened on this genre or artist (autoplay may start). Other
// calls only refresh it, and skip that when nothing it shows has changed.
function fillPanel(animated, arrival = animated) {
  const el = $('genre-panel'), id = state.selectedId;
  if (!panel.open) return;
  const key = state.artist ? `artist:${state.artist.id}:${artistSummary ? 1 : 0}:${model.colorMode}` : `genre:${id}:${genreInfo ? 1 : 0}${genreTracks ? 1 : 0}`;
  if (!arrival && el.dataset.shown === key) return;
  if (state.artist) renderArtistPanel(el, state.artist, artistSummary, { model, onTravel: travelTo, autoplay: arrival,
    families: layout?.mode === 'artist' ? layout.slices.map(s => ({ id: s.id, name: s.name, percent: s.percent, votes: s.votes, color: s.color, members: s.members })) : [],
    onFamily: id => focusFamily(id),
    colorOf: g => (layout?.mode === 'artist' && layout.byId.get(g.id)?.color) || model.colorOf(g) });   // match the slices
  else if (model.byId.has(id)) renderGenrePanel(el, panelContent(model, genreInfo, id, genreTracks), { onTravel: travelTo, onArtist: showArtist, autoplay: arrival });
  else return;
  el.dataset.shown = key;
  if (animated && !reducedMotion()) el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'ease-out' });
}
// The line and outline in container coordinates; animated draws them in order.
function drawCallout(animated) {
  const svg = $('callout'), box = $('genre-panel'), r = panelRect();
  for (const el of [svg, box]) Object.assign(el.style, { left: `${container.offsetLeft}px`, top: `${container.offsetTop}px` });
  Object.assign(svg.style, { width: `${frame.clientWidth}px`, height: `${container.clientHeight}px` });
  Object.assign(box.style, { left: `${container.offsetLeft + r.x0}px`, top: `${container.offsetTop + r.y0}px`, width: `${r.x1 - r.x0}px`, height: `${r.y1 - r.y0}px` });
  box.hidden = false;
  // Centre genre on screen.
  const cx = viewOffset.x + layout.center.x * scale - container.scrollLeft, cy = viewOffset.y + layout.center.y * scale - container.scrollTop;
  const rise = Math.max(0, Math.min(r.x0 - cx - 40, cy - r.y0 - 40, container.clientHeight * 0.16));
  const joinY = cy - rise, mid = (r.y0 + r.y1) / 2;
  // The line from the genre lives inside the drawing, above the record but below the
  // links' dots and labels, so it never covers a genre; it is converted to world units.
  // The window outline stays in the overlay on top.
  const toWorld = (x, y) => `${(x + container.scrollLeft - viewOffset.x) / scale},${(y + container.scrollTop - viewOffset.y) / scale}`;
  world.querySelector('.callout-link')?.remove(); fxWorld.querySelector('.callout-link')?.remove();
  // It starts at the rim of the centre dot (side A) or, on side B, just outside the band of
  // family names around the paper label, so it never runs through a name.
  const rim = ((layout.mode === 'artist' ? layout.rIn - 28 : CENTER_DOT * (layout.emphasis ?? 1)) ?? 0) * scale + 3;
  const dir = rise > 0 ? [Math.SQRT1_2, -Math.SQRT1_2] : [1, 0];
  const sx = cx + dir[0] * Math.min(rim, rise > 0 ? rise * Math.SQRT2 : r.x0 - cx), sy = cy + dir[1] * Math.min(rim, rise > 0 ? rise * Math.SQRT2 : r.x0 - cx);
  const link = svgElement('path', { class: 'callout-link', d: `M${toWorld(sx, sy)} L${toWorld(cx + rise, joinY)} L${toWorld(r.x0, joinY)}`, 'stroke-width': 2 / scale });
  // While it is being drawn it sits on the effects layer (drawing it inside the chart would
  // redraw every genre each frame); once drawn it moves under the genres' dots and labels.
  const settle = () => { if (!animated || link.isConnected) world.insertBefore(link, world.querySelector('.nodes')); };   // (after an animated draw: unless the window closed meanwhile)
  if (animated) fxWorld.append(link); else settle();
  const paths = [link, ...[
    `M${r.x0},${joinY} V${r.y0} H${r.x1} V${mid}`,                             // up, across the top, half down
    `M${r.x0},${joinY} V${r.y1} H${r.x1} V${mid}`,                             // down, across the bottom, half up
  ].map(d => svgElement('path', { d }))];
  svg.replaceChildren(paths[1], paths[2]);
  if (!animated) return Promise.resolve();
  const draw = (path, ms, easing, delay = 0) => {
    const length = path.getTotalLength();
    path.style.strokeDasharray = `${length}`;
    return done(path.animate([{ strokeDashoffset: length }, { strokeDashoffset: 0 }], { duration: ms, delay, easing, fill: 'backwards' }));
  };
  return Promise.all([draw(paths[0], PANEL.line, 'cubic-bezier(.4,0,.6,1)').then(settle),
    draw(paths[1], PANEL.outline, 'cubic-bezier(.3,0,.3,1)', PANEL.line), draw(paths[2], PANEL.outline, 'cubic-bezier(.3,0,.3,1)', PANEL.line)]);
}
window.addEventListener('resize', () => { if (panel.open && layout) { if (!panel.animating) setChartBeside(true); resetView(); } });
container.addEventListener('scroll', () => { if (panel.open && !panel.animating) drawCallout(false); });

// Clicks in the chart and on the trail travel with the same camera moves as a search
// (one step for a neighbour, several for a breadcrumb further up).
function travelTo(id) {
  if (state.artist) return leaveArtist(id);
  if (view.centerOnSelect && id !== state.selectedId) walkTo(id); else selectGenre(id);
}

// ---------------------------------------------------------------- side B (artists)
// Choosing an artist flips the record over: side B shows the artist's genre fingerprint.
// Choosing a genre there (or "All genres", or Esc) flips back to side A and travels to it.
const FLIP = { half: 280 };
let flipping = false, artistSummary = null, artistRequest = null;
let flipQueue = Promise.resolve();
function flip(change) {   // one flip at a time: a second click waits for the first to finish
  const run = flipQueue.then(() => flipOnce(change));
  flipQueue = run.catch(() => {});
  return run;
}
async function flipOnce(change) {
  // The record flips where it is: with the window open it stays on the left (the window
  // closes, the chart area does not widen) and turns about its own centre.
  keepBeside = panel.open;
  flipping = true; closePanel(); stopWalk();
  // Each half turn also ends after a short timeout, so a page that draws no frames (a
  // background tab) still flips instead of waiting for an animation that never runs.
  const turn = (from, to, easing) => {
    stage.style.transformOrigin = `${viewOffset.x + layout.center.x * scale}px ${viewOffset.y + layout.center.y * scale}px`;
    const animation = stage.animate([{ transform: `perspective(1600px) rotateY(${from}deg)` }, { transform: `perspective(1600px) rotateY(${to}deg)` }], { duration: FLIP.half, easing });
    return Promise.race([done(animation), new Promise(resolve => setTimeout(resolve, FLIP.half + 400))]).then(() => animation.cancel());
  };
  const motion = !reducedMotion();
  if (motion) { setSpinning(1); await turn(0, 90, 'cubic-bezier(.5,0,.9,.6)'); }
  change();
  if (motion) { await turn(-90, 0, 'cubic-bezier(.1,.4,.5,1)'); setSpinning(0); }
  stage.style.transformOrigin = '';
  flipping = false;
  recordView();
  const beside = keepBeside;
  keepBeside = false;
  if (panelWanted()) return openPanel();   // the chart is already left of the window: only the outline is drawn
  if (beside) await recentre();
}
// The chart area widens back to the full frame; the record glides to the middle.
// old: the camera it glides from (by default where the chart is now).
async function recentre(old = fitted(), ms = PANEL.pan, alive = () => !panel.open && !walk) {
  setChartBeside(false); resetView();
  const cx = container.scrollLeft + container.clientWidth / 2, cy = container.scrollTop + container.clientHeight / 2;
  if (reducedMotion()) return;
  await gpuMove({ s: old.s, x: (cx - old.x) / old.s, y: (cy - old.y) / old.s }, centreOf(fitted()), ms, EASE_FN.inOut, alive);
  releaseGpu();
}
// Close the window by playing its opening backwards, a little faster: the contents fade
// out, the outline draws back to where the line meets it, the line draws back into the
// centre genre, and the record glides back to the middle. Resolves when it is done; a
// second call while it runs waits for the same close.
const CLOSE_SPEED = 0.7;
let closing = null;
function closePanelAnimated() {
  if (closing) return closing;
  if (!panel.open) return Promise.resolve();
  if (reducedMotion() || panel.animating) { closePanel(); return Promise.resolve(); }
  return closing = (async () => {
    panel.animating = true;
    const el = $('genre-panel'), ms = t => t * CLOSE_SPEED;
    await done(el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(6px)' }], { duration: ms(350), easing: 'ease-in', fill: 'forwards' }));
    el.replaceChildren(); delete el.dataset.shown;   // stops a playing Spotify player
    const undraw = (path, duration, easing) => {
      if (!path?.isConnected) return Promise.resolve();
      const length = path.getTotalLength();
      path.style.strokeDasharray = `${length}`;
      return done(path.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: length }], { duration, easing, fill: 'forwards' }));
    };
    await Promise.all([...$('callout').querySelectorAll('path')].map(path => undraw(path, ms(PANEL.outline), 'cubic-bezier(.7,0,.7,1)')));
    await undraw(world?.querySelector('.callout-link'), ms(PANEL.line), 'cubic-bezier(.4,0,.6,1)');
    const old = fitted();
    closePanel();
    await recentre(old, ms(PANEL.pan), () => !panel.open);
  })().finally(() => { closing = null; });
}
// A small card on the chart while an artist loads, or with the reason it failed and a
// "Try again" button (MusicBrainz answers "busy" when it gets too many requests).
function chartStatus(text, retry) {
  const box = $('chart-status');
  if (!text) { box.hidden = true; return; }
  box.innerHTML = `<span>${escapeHtml(text)}</span>${retry ? '<button>Try again</button>' : ''}`;
  box.querySelector('button')?.addEventListener('click', retry);
  box.classList.toggle('loading', !retry);
  box.hidden = false;
}
async function showArtist(id, name, { instant = false } = {}) {
  closeSearch();
  artistRequest?.abort(); const request = artistRequest = new AbortController();
  chartStatus(`Loading ${name ?? 'artist'} from MusicBrainz…`);
  let artist;
  try { artist = await loadArtist(id, { signal: request.signal }); }
  catch (error) {
    if (error.name === 'AbortError') return;
    const who = name ?? 'the artist';
    chartStatus(error instanceof BlockedError ? `MusicBrainz is not answering requests from your network right now, so ${who} could not be loaded. Its API is limited per network, separately from the website. Try again in a few minutes, or use ?demo to test with demo artists.`
      : error instanceof BusyError ? `MusicBrainz is busy, so ${who} could not be loaded.` : `Could not load ${who} (${error.message}).`,
      () => { resetMusicBrainzBlock(); showArtist(id, name); });
    return;
  }
  if (request.signal.aborted) return;
  chartStatus(''); $('search').value = '';
  artistSummary = null;
  loadArtistSummary(artist.wikidata, { signal: request.signal }).then(summary => {
    if (state.artist?.id !== artist.id || !summary) return;
    artistSummary = summary;
    if (panel.open && !panel.animating) fillPanel(false);
  }).catch(() => {});
  const change = () => { state.artist = artist; state.selectedId = ''; state.query = ''; render(); };
  return instant ? swapView(change) : flip(change);   // back / forward: no flip
}
// Back / forward: the new view replaces the old one where the record is (left of the window
// if it was open, as during a flip), without walking or flipping; then the window opens
// with its usual animation (and autoplay), or, with no window, the record glides back to
// the middle.
async function swapView(change) {
  keepBeside = panel.open; holdPanel = true;
  try { stopWalk(); closePanel(); chartStatus(''); change(); }
  finally { holdPanel = false; }
  const beside = keepBeside;
  keepBeside = false;
  if (panelWanted()) return openPanel();
  if (beside) await recentre();
}
async function leaveArtist(id = '') {
  artistRequest?.abort();
  nav.passing = !!id;   // the overview between side B and the genre is not a view of its own
  try { await flip(() => { state.artist = null; artistSummary = null; state.selectedId = ''; render(); }); }
  finally { nav.passing = false; }
  if (id) walkTo(id);
}
function finishWalk() { const target = walk?.target; stopWalk(); if (target) selectGenre(target); return !!target; }

// Search as a filter: the drill-down shows a ring of all matches.
function showAllMatches(text) {
  closeSearch(); state.query = text.trim(); state.selectedId = '';
  render();
}

// ---------------------------------------------------------------- render

// Selections depend only on the filters, which stay the same while the drill-down travels,
// so each step of a walk reuses them instead of scanning every genre again.
const memoCache = new Map();
function memo(name, filters, compute) {
  const key = JSON.stringify(filters), hit = memoCache.get(name);
  if (hit?.key === key) return hit.value;
  const value = compute(); memoCache.set(name, { key, value });
  return value;
}

function render() {
  syncControls();
  const filters = { families: [...state.families], query: state.query };
  graph = memo('graph', filters, () => selectGraph(model, filters));
  view = state.artist ? artistView : radialView;   // side B replaces the chart while an artist is shown
  layout = view.layout(graph, { model, center: state.selectedId, families: [...state.families], query: state.query, artist: state.artist });
  unconnected = memo('unconnected', filters, () => selectUnconnected(model, filters));
  if (!isSelectable(state.selectedId)) state.selectedId = '';
  hoveredId = ''; $('tooltip').hidden = true;

  $('loading-state').hidden = true;
  const shown = view.listed ? view.listed(layout).length : graph.nodes.length;
  $('empty-state').hidden = shown > 0;
  $('empty-hint').textContent = 'Try another genre name or turn on a main genre.';
  $('export').disabled = !shown;
  $('graph-count').textContent = view.countText(layout);
  $('data-note-text').innerHTML = view.note(graph, layout, state);
  $('chart-title').textContent = view.title;

  panel.open = panelWanted(); if (!panel.open) closePanel(); else if (!panel.animating) setChartBeside(true);
  drawChart(); $('connection-legend').innerHTML = view.legend;   // after drawing: the legend follows the colour mode
  updateBreadcrumb(); updateRecordOptions(); updateUnconnectedList(); updateDetails(); resetView();
  if (panel.open) fillPanel(false);
  recordView();
}

function drawChart() {
  chart.replaceChildren(); focusedFamily = '';
  chart.append(svgElement('title', {}, 'Music genres from MusicBrainz'), svgElement('desc', {}, `${graph.nodes.length} genres and ${graph.edges.length} subgenre and fusion links. Use the genre list below the chart for keyboard navigation.`));
  const defs = svgElement('defs');
  world = svgElement('g', { id: 'graph-world' });
  chart.append(defs, world);
  const still = radialView.entry?.mode === 'still';
  fxClear();
  view.draw({ defs, world, layout, graph, model, state });
  liftRecord(defs, still);
}

// ---------------------------------------------------------------- layers
// The record is drawn by the view but moved out of the chart into its own layer under it
// (#chart-record), and its printed label into a small layer of its own that turns with a
// CSS transform. The browser then draws the costly grooves once, and turning the label
// only moves an image on the GPU instead of redrawing the whole chart every frame.
let recordWorld = null, spinBox = null, spinAt = null;
function liftRecord(defs, still) {
  recordBox.getAnimations().forEach(a => a.cancel());
  recordBox.replaceChildren(); recordWorld = spinBox = spinAt = null;
  const vinyl = world.querySelector('.vinyl');
  if (!vinyl) return;
  const svg = svgElement('svg', {}), ownDefs = svgElement('defs');
  for (const id of ['vinyl-grooves', 'vinyl-sheen']) { const d = defs.querySelector(`#${id}`); if (d) ownDefs.append(d); }
  recordWorld = svgElement('g', { id: 'record-world' });
  svg.append(ownDefs, recordWorld);
  const spin = vinyl.querySelector('.vinyl-spin');
  spin?.remove();
  recordWorld.append(vinyl);
  recordBox.append(svg);
  if (spin) {
    const { cx, cy, r } = spin.dataset, R = Number(r) * 1.08;   // a little room for the rim arcs' stroke
    spinAt = { x: Number(cx) - R, y: Number(cy) - R, size: 2 * R };
    spin.removeAttribute('transform'); spin.id = 'record-spin';
    const box = svgElement('svg', { viewBox: `${spinAt.x} ${spinAt.y} ${spinAt.size} ${spinAt.size}` }), spinDefs = svgElement('defs');
    const path = defs.querySelector('#vinyl-print-path'); if (path) spinDefs.append(path);
    box.append(spinDefs, spin);
    spinBox = document.createElement('div');
    spinBox.className = 'vinyl-spin-layer';
    spinBox.style.transform = spinTransform();
    spinBox.append(box);
    recordBox.append(spinBox);
  }
  if (!still && !reducedMotion()) recordBox.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600 });   // opacity of a layer: no redraw
}
function placeLayers(transform) {
  recordWorld?.setAttribute('transform', transform);
  fxWorld.setAttribute('transform', transform);
  if (spinBox && spinAt) Object.assign(spinBox.style, { left: `${viewOffset.x + spinAt.x * scale}px`, top: `${viewOffset.y + spinAt.y * scale}px`, width: `${spinAt.size * scale}px`, height: `${spinAt.size * scale}px` });
}
// Effects layer (#chart-fx, above the chart): copies of the few marks that fade or grow
// during a camera move, so the chart under them stays still and is not redrawn per frame.
// lift() copies elements there and hides the originals; fxClear() brings them back.
let fxHidden = [], chartFades = [];
function lift(elements) {
  return elements.filter(Boolean).map(el => {
    const copy = fxWorld.appendChild(el.cloneNode(true));
    el.style.visibility = 'hidden'; fxHidden.push(el);
    return copy;
  });
}
function fxClear() {
  for (const el of fxHidden) el.style.visibility = '';
  fxHidden = []; fxWorld.replaceChildren();
}
// Fade the whole chart and the record (composited layers, no redraw); undone by releaseGpu.
function fadeChart(keyframes, ms, layers = [chart]) {
  for (const el of layers) chartFades.push(el.animate(keyframes, { duration: ms, fill: 'forwards' }));
}

// ---------------------------------------------------------------- view transform

function applyTransform() {
  if (!world) return;
  // Views may report the bounds of what they actually draw; otherwise use the full layout.
  const box = bounds();
  const area = chartArea();
  viewOffset = { x: area.x + Math.max(16, (area.width - box.width * scale) / 2) - box.x * scale, y: Math.max(16, (container.clientHeight - box.height * scale) / 2) - box.y * scale };
  const transform = `translate(${viewOffset.x},${viewOffset.y}) scale(${scale})`;
  world.setAttribute('transform', transform);
  placeLayers(transform);
  stage.style.width = `${Math.max(container.clientWidth - 2, box.width * scale + 32)}px`;
  stage.style.height = `${Math.max(container.clientHeight - 2, box.height * scale + 32)}px`;
  $('zoom-value').textContent = `${Math.round(scale * 100)}%`;
  view.highlight(world, layout, hoveredId || state.selectedId);
  placeTools(); moveLens();
  if (panel.open && !panel.animating) drawCallout(false);
}
const bounds = () => layout.bounds ?? { x: 0, y: 0, width: layout.width, height: layout.height };
const fitScale = (box = bounds()) => view.fit ? clampScale(Math.min(view.maxFit ?? 1, (chartArea().width - 32) / box.width, (container.clientHeight - 32) / box.height)) : 1;
function resetView() {
  scale = fitScale();
  applyTransform(); container.scrollTop = 0; container.scrollLeft = 0;
}
const MAX_ZOOM = 5;   // dense rings need room to read every label
const clampScale = value => Math.max(view.minScale ?? .85, Math.min(MAX_ZOOM, value));
function zoomAt(factor, x = container.clientWidth / 2, y = container.clientHeight / 2) {
  if (!layout) return;
  const worldX = (container.scrollLeft + x - viewOffset.x) / scale, worldY = (container.scrollTop + y - viewOffset.y) / scale;
  scale = clampScale(scale * factor); applyTransform();
  container.scrollLeft = worldX * scale + viewOffset.x - x;
  container.scrollTop = worldY * scale + viewOffset.y - y;
}

// ---------------------------------------------------------------- selection and details

function isSelectable(id) { return !!id && (view.centerOnSelect ? model.byId.has(id) : layout.byId.has(id) || unconnected.some(g => g.id === id)); }

function selectGenre(id, center = false) {
  if (state.artist && !id) return leaveArtist('');   // Esc or "All genres" on side B
  stopWalk();
  state.selectedId = isSelectable(id) ? id : '';
  if (view.centerOnSelect) { if (state.selectedId) { state.query = ''; } render(); return; }
  $('record-select').value = layout.byId.has(state.selectedId) ? state.selectedId : '';
  updateDetails(); updateUnconnectedList(); view.highlight(world, layout, state.selectedId);
  if (center && layout.byId.has(state.selectedId)) {
    const node = layout.byId.get(state.selectedId);
    container.scrollLeft = node.x * scale + viewOffset.x - container.clientWidth / 2;
    container.scrollTop = node.y * scale + viewOffset.y - container.clientHeight / 2;
  }
}

function updateRecordOptions() {
  const select = $('record-select'); select.replaceChildren(new Option('Choose a genre…', ''));
  const listed = view.listed ? view.listed(layout) : graph.nodes;
  for (const family of model.families) {
    const nodes = listed.filter(g => g.family === family.id).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    if (!nodes.length) continue;
    const group = document.createElement('optgroup'); group.label = family.name;
    for (const g of nodes) group.append(new Option(g.name, g.id));
    select.append(group);
  }
  select.value = layout.byId.has(state.selectedId) ? state.selectedId : ''; select.disabled = !listed.length;
}

let unconnectedShown = null;   // the list the buttons were last built for
function updateUnconnectedList() {
  // Rebuilding hundreds of buttons on every step of a walk is wasted work: when the list is
  // the same, only the pressed state changes.
  if (unconnectedShown === unconnected) {
    for (const b of $('unconnected-list').children) b.setAttribute('aria-pressed', String(b.dataset.id === state.selectedId));
    return;
  }
  unconnectedShown = unconnected;
  const total = model.genres.filter(g => !g.connected).length;
  $('unconnected').hidden = !total;
  $('unconnected-count').textContent = unconnected.length === total ? `${total}` : `${unconnected.length} of ${total} shown`;
  $('unconnected-list').replaceChildren(...unconnected.map(g => {
    const button = document.createElement('button');
    button.className = 'unconnected-genre'; button.dataset.id = g.id; button.setAttribute('aria-pressed', String(g.id === state.selectedId));
    button.innerHTML = `<span>${escapeHtml(g.name)}</span>${g.origins.length ? `<small>${escapeHtml(g.origins.join(', '))}</small>` : ''}`;
    button.addEventListener('click', () => { selectGenre(g.id); $('record-details').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    return button;
  }));
}

// Trail from "All genres" down the first subgenre path to the selected genre.
function updateBreadcrumb() {
  const nav = $('breadcrumb');
  nav.hidden = false;
  if (state.artist) {
    nav.innerHTML = `<button data-id="">All genres</button><span aria-hidden="true">›</span><span aria-current="page">Side B: ${escapeHtml(state.artist.name)}</span>`;
    nav.querySelector('button').addEventListener('click', () => leaveArtist(''));
    return;
  }
  const chain = [];
  for (let g = model.byId.get(state.selectedId); g; g = model.byId.get(g.subgenreOf[0])) chain.unshift(g);
  const crumb = (label, id, current) => current ? `<span aria-current="page">${escapeHtml(label)}</span>` : `<button data-id="${escapeHtml(id)}">${escapeHtml(label)}</button>`;
  nav.innerHTML = [crumb(state.query.trim() ? `Search: “${state.query.trim()}”` : 'All genres', '', !chain.length), ...chain.map((g, i) => crumb(g.name, g.id, i === chain.length - 1))].join('<span aria-hidden="true">›</span>');
  for (const button of nav.querySelectorAll('button')) button.addEventListener('click', () => travelTo(button.dataset.id));
}

function genreKind(g) {
  if (!g.connected) return 'Unconnected genre';
  if (!g.subgenreOf.length && g.fusionOf.length) return 'Fusion genre';
  if (!g.subgenreOf.length) return 'Top-level genre';
  return `Subgenre · level ${g.level}`;
}

function updateDetails() {
  const panel = $('record-details'), g = model.byId.get(state.selectedId);
  panel.hidden = !g;
  if (!g) { panel.replaceChildren(); return; }
  panel.style.setProperty('--record-color', model.colorOf(g));
  const names = ids => ids.map(id => escapeHtml(model.byId.get(id).name)).join(', ');
  const block = (title, html) => html ? `<div class="parent-connections"><span>${title}</span>${html}</div>` : '';
  const parentLinks = model.links.filter(l => l.target === g.id);
  const parents = parentLinks.map(l => `<div><strong>${escapeHtml(model.byId.get(l.source).name)}</strong><small>${LINK_LABEL[l.kind]}${l.implied ? ` · also implied via ${names(l.impliedVia)}` : ''}</small></div>`).join('');
  const childLinks = model.links.filter(l => l.source === g.id);
  const subgenres = childLinks.filter(l => l.kind === 'subgenre').map(l => l.target), fusions = childLinks.filter(l => l.kind === 'fusion').map(l => l.target);
  const list = ids => ids.length ? `<div><small>${names(ids)}</small></div>` : '';
  const paths = g.paths.length > 1 || g.paths[0] !== g.name ? `<details class="all-paths"${g.paths.length > 1 ? ' open' : ''}><summary>Subgenre paths (${g.paths.length})</summary><ul>${g.paths.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul></details>` : '';
  const metadata = [['LEVEL', g.level === 0 ? 'Top level' : `${g.level} below top level`], ['ORIGIN', g.origins.join(', ') || 'Not specified'], ['ALIASES', g.aliases.join(', ') || 'None']];
  panel.innerHTML = `<div>
      <div class="eyebrow">${genreKind(g)}</div><h2>${escapeHtml(g.name)}</h2>
      ${g.disambiguation ? `<div class="record-path">${escapeHtml(g.disambiguation)}</div>` : ''}
      ${g.paths[0] !== g.name ? `<div class="record-path">${escapeHtml(g.paths[0])}</div>` : ''}
      ${block('PARENTS', parents)}
      ${block(`SUBGENRES (${subgenres.length})`, list(subgenres))}
      ${block(`FUSION GENRES (${fusions.length})`, list(fusions))}
      ${block(`INFLUENCED BY (${g.influencedBy.length})`, list(g.influencedBy))}
      ${block(`INFLUENCED (${g.influenced.length})`, list(g.influenced))}
      ${paths}
    </div>
    <dl class="record-metadata">${metadata.map(([key, value]) => `<div><dt>${key}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>
    <div class="record-actions"><button class="close-record" aria-label="Close genre details">×</button>
      ${childLinks.length ? `<button class="focus-branch">Open ${childLinks.length} subgenres and fusions ↗</button>` : ''}
      <a class="text-link" href="${escapeHtml(g.url)}" target="_blank" rel="noopener">View on MusicBrainz ↗</a></div>`;
  panel.querySelector('.close-record').addEventListener('click', () => selectGenre(''));
  panel.querySelector('.focus-branch')?.addEventListener('click', () => travelTo(g.id));
}

function showTooltip(event, target) {
  const tooltip = $('tooltip'), id = target.dataset.id || target.dataset.target, g = model.byId.get(id);
  if (target.classList.contains('radial-home')) {
    tooltip.innerHTML = '<strong>All genres</strong><span>Nothing above this genre in MusicBrainz</span><span>Click to go back to all top-level genres</span>';
  } else if (!g) { tooltip.hidden = true; return; }
  else {
    const parents = model.parents.get(id).map(p => model.byId.get(p).name).join(' + ');
    tooltip.innerHTML = `<strong style="color:${model.colorOf(g)}">${escapeHtml(g.name)}</strong><span>${parents ? `Parents: ${escapeHtml(parents)}` : genreKind(g)}</span><span>Click to inspect</span>`;
  }
  tooltip.hidden = false;
  const gap = lens.on ? LENS.radius + 10 : 16;   // beside the lens, not over it
  tooltip.style.left = `${Math.max(8, Math.min(event.clientX + gap, window.innerWidth - tooltip.offsetWidth - 12))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(event.clientY + gap * .4, window.innerHeight - tooltip.offsetHeight - 12))}px`;
}

// ---------------------------------------------------------------- pointer and keyboard

let drag = null, dragged = false;
// Zoom on the chart: a mouse wheel and a trackpad pinch (which browsers send as a wheel
// event with ctrlKey) zoom around the cursor; two-finger trackpad scrolling pans the chart.
// A mouse wheel moves in whole notches (deltaMode lines/pages, or steps of 50 px or more
// with no sideways part); a trackpad sends many small, often fractional, steps.
const isMouseWheel = event => event.deltaMode !== 0 || (Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50 && event.deltaX === 0);
container.addEventListener('wheel', event => {
  if (!layout) return;
  const pinch = event.ctrlKey || event.metaKey;
  if (!pinch && !isMouseWheel(event)) return;   // trackpad scrolling: let the chart pan
  event.preventDefault();
  // With the magnifier on, Ctrl + wheel (and a trackpad pinch, which arrives the same way)
  // sets the lens's zoom instead of the chart's.
  if (pinch && lens.on) {
    const step = isMouseWheel(event) ? (event.deltaY < 0 ? 1.12 : 1 / 1.12) : Math.exp(-Math.max(-50, Math.min(50, event.deltaY)) * .01);
    pointer = { x: event.clientX, y: event.clientY };
    return setLens(true, lens.zoom * step);
  }
  const rect = container.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
  // A wheel notch (with or without Ctrl) zooms 1.2×; a pinch zooms smoothly with its small steps.
  const factor = isMouseWheel(event) ? (event.deltaY < 0 ? 1.2 : 1 / 1.2) : Math.exp(-Math.max(-50, Math.min(50, event.deltaY)) * .01);
  zoomAt(factor, x, y);
  moveLens();
}, { passive: false });
chart.addEventListener('mousedown', event => {
  if (event.button !== 0) return;
  event.preventDefault(); chart.classList.add('mouse-focus'); chart.focus({ preventScroll: true }); dragged = false;   // no focus outline for a click
  drag = { x: event.clientX, y: event.clientY, left: container.scrollLeft, top: container.scrollTop };
});
document.addEventListener('mousemove', event => {
  if (!drag) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (Math.hypot(dx, dy) > 4) dragged = true;
  if (dragged) { chart.classList.add('dragging'); container.scrollLeft = drag.left - dx; container.scrollTop = drag.top - dy; $('tooltip').hidden = true; moveLens(); }
});
// Side B: one family highlighted on the record and in the window's share list at once.
let focusedFamily = '';
function focusFamily(id, event = null) {
  if (!state.artist || !layout?.slices) return;
  if (id !== focusedFamily) {
    focusedFamily = id;
    artistView.highlightFamily(world, id);
    for (const li of document.querySelectorAll('#genre-panel .gp-shares li')) li.classList.toggle('active', li.dataset.family === id);
  }
  const tooltip = $('tooltip'), s = id && layout.slices.find(x => x.id === id);
  if (!s || !event) { if (!event) tooltip.hidden = true; return; }
  tooltip.innerHTML = `<strong style="color:${s.color}">${escapeHtml(s.name)}</strong><span>${s.percent}% of the votes · ${s.votes} ${s.votes === 1 ? 'vote' : 'votes'} · ${s.genres.length} ${s.genres.length === 1 ? 'genre' : 'genres'}</span>${s.members ? `<span>${s.members.map(m => `${escapeHtml(m.name)} (${m.votes})`).join(', ')}</span>` : ''}`;
  tooltip.hidden = false;
  tooltip.style.left = `${Math.min(event.clientX + 16, window.innerWidth - tooltip.offsetWidth - 12)}px`;
  tooltip.style.top = `${Math.min(event.clientY + 16, window.innerHeight - tooltip.offsetHeight - 12)}px`;
}

chart.addEventListener('mousemove', event => {
  pointer = { x: event.clientX, y: event.clientY };
  if (drag) return;
  // Side B: the slice under the pointer (when no genre is) highlights its family.
  const slice = state.artist && !event.target.closest('.graph-node') ? event.target.closest('.artist-slice') : null;
  if (slice) { focusFamily(slice.dataset.family, event); moveLens(); return; }
  if (focusedFamily) focusFamily('');
  const target = pick(event.target, event.clientX, event.clientY);
  const id = target?.dataset.id || target?.dataset.target || '';
  if (id !== hoveredId) { hoveredId = id; view.highlight(world, layout, id || state.selectedId); }
  if (target) showTooltip(event, target); else $('tooltip').hidden = true;
  moveLens();
});
document.addEventListener('mouseup', event => {
  if (!drag || event.button !== 0) return;
  drag = null; chart.classList.remove('dragging');
  if (!dragged) {
    const target = pick(document.elementFromPoint(event.clientX, event.clientY), event.clientX, event.clientY);
    if (target) travelTo(target.dataset.id ?? target.dataset.target);   // '' = All genres
  }
});
const clearHover = () => { drag = null; chart.classList.remove('dragging'); hoveredId = ''; if (focusedFamily) focusFamily(''); pointer = null; moveLens(); $('tooltip').hidden = true; if (world) view.highlight(world, layout, state.selectedId); };
// "/" jumps to the search box (unless typing somewhere already).
document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  event.preventDefault(); $('search').focus({ preventScroll: true }); $('search').closest('.chart-heading').scrollIntoView({ block: 'nearest' });
});
window.addEventListener('blur', clearHover);
chart.addEventListener('blur', () => chart.classList.remove('mouse-focus'));
chart.addEventListener('mouseleave', event => { if (!event.relatedTarget?.closest?.('#lens-clip')) clearHover(); });
chart.addEventListener('keydown', event => {
  if (!layout) return;
  if (['+', '=', '-', '0', 'Home', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) event.preventDefault();
  if (event.key === 'm' || event.key === 'M') setLens(!lens.on);
  else if (event.key === '+' || event.key === '=') zoomAt(1.2);
  else if (event.key === '-') zoomAt(1 / 1.2);
  else if (event.key === '0' || event.key === 'Home') resetView();
  else if (event.key === 'Escape') { hoveredId = ''; $('tooltip').hidden = true; if (!finishWalk()) selectGenre(''); }
  else { const delta = { ArrowLeft: [-50, 0], ArrowRight: [50, 0], ArrowUp: [0, -50], ArrowDown: [0, 50] }[event.key]; if (delta) { container.scrollLeft += delta[0]; container.scrollTop += delta[1]; } }
});

// ---------------------------------------------------------------- back and forward
// Every view you arrive at (a genre, the overview, an artist's side B) is an entry in the
// browser's history, so ‹ / › above the chart, the browser's back and forward buttons,
// Alt + ← / → and mouse back buttons all travel back and forth with the usual animations.
// The address does not change, so reloading the page starts at the overview again.
const nav = { index: 0, length: 1, started: false, passing: false };
const viewKey = () => state.artist ? `artist/${state.artist.id}` : `genre/${state.selectedId}`;
function recordView() {
  if (!nav.started || nav.passing || walk || flipping || closing) return;
  const key = viewKey();
  if (history.state?.key === key) return updateHistoryButtons();
  nav.index = (history.state?.i ?? 0) + 1; nav.length = nav.index + 1;
  history.pushState({ key, i: nav.index, name: state.artist?.name ?? '' }, '');
  updateHistoryButtons();
}
function updateHistoryButtons() {
  $('nav-back').disabled = nav.index <= 0;
  $('nav-forward').disabled = nav.index >= nav.length - 1;
}
// Go to a history entry directly, without walking or flipping (see swapView).
function goToEntry(key, name) {
  const [kind, id = ''] = key.split('/');
  if (kind === 'artist' && id) { if (state.artist?.id !== id) showArtist(id, name || undefined, { instant: true }); return; }
  if (kind !== 'genre' || (id && !model.byId.has(id))) return;
  if (!state.artist && id === state.selectedId && !state.query) return;
  artistRequest?.abort();
  swapView(() => {
    state.artist = null; artistSummary = null; state.query = ''; state.selectedId = id;
    if (id) for (const f of model.byId.get(id).familyIds) state.families.add(f);   // keep it visible
    radialView.entry = { keep: id, mode: 'still' };
    render();
  });
}
function startHistory() {
  // A reload starts a new history at the overview (an address from an earlier version that
  // still carries a #/genre/… part is cleaned up).
  history.replaceState({ key: 'genre/', i: 0, name: '' }, '', location.pathname + location.search);
  nav.started = true;
  updateHistoryButtons();
  window.addEventListener('popstate', event => {
    const entry = event.state;
    if (!entry?.key) return;
    nav.index = entry.i ?? 0;
    updateHistoryButtons();
    goToEntry(entry.key, entry.name);
  });
  $('nav-back').addEventListener('click', () => history.back());
  $('nav-forward').addEventListener('click', () => history.forward());
}

// ---------------------------------------------------------------- colour modes
// Original (lively, not colour-blind safe) and relation (same family as the centre vs
// another; colour-blind safe). See genres.js.
const showColorMode = () => { const o = $('color-mode').selectedOptions[0]; $('color-mode-value').textContent = o?.dataset.short ?? o?.textContent ?? ''; };
function setColorMode(mode) {
  stopWalk();
  model.setColorMode(mode);
  try { localStorage.setItem('branch.colors', model.colorMode); } catch {}
  showColorMode();
  for (const button of $('family-filters').children) button.style.setProperty('--family-color', model.familyById.get(button.dataset.family).color);
  render();
}

// ---------------------------------------------------------------- magnifier
// A round lens that follows the pointer and shows the chart under it enlarged (1.25–4×), for
// small screens and dense rings. It shows the live drawing (SVG <use> of the record and the
// chart), so highlights and labels match. With the lens on, a click that misses every
// genre picks the one nearest the pointer (within LENS.snap px), ringed in the lens first.
const LENS = { radius: 125, snap: 14, min: 1.25, max: 4 };
const lens = { on: false, zoom: 2, pick: null };
let pointer = null;   // last pointer position over the chart (client coordinates)
const lensBox = $('lens');
const lensSvg = svgElement('svg', { viewBox: `0 0 ${2 * LENS.radius} ${2 * LENS.radius}` });
const lensView = svgElement('g'), lensSpin = svgElement('use', { href: '#record-spin' }), lensSpinWorld = svgElement('g');
lensSpinWorld.append(lensSpin);
lensView.append(svgElement('use', { href: '#record-world' }), lensSpinWorld, svgElement('use', { href: '#graph-world' }));
const lensRing = svgElement('circle', { class: 'lens-pick', r: 0 });
lensSvg.append(lensView, lensRing, svgElement('circle', { class: 'lens-aim', cx: LENS.radius, cy: LENS.radius, r: 3 }));
lensBox.style.width = lensBox.style.height = `${2 * LENS.radius}px`;
lensBox.append(lensSvg);

function setLens(on, zoom = lens.zoom) {
  lens.on = on; lens.zoom = Math.round(Math.max(LENS.min, Math.min(LENS.max, zoom)) * 100) / 100;
  $('lens-toggle').setAttribute('aria-pressed', String(on));
  $('lens-zoom').hidden = !on;
  $('lens-zoom-range').value = lens.zoom;
  $('lens-zoom-value').textContent = `${lens.zoom.toFixed(1)}×`;
  chart.classList.toggle('lens-on', on);
  try { localStorage.setItem('branch.lens', on ? String(lens.zoom) : 'off'); } catch {}
  moveLens();
}
$('lens-toggle').addEventListener('click', () => setLens(!lens.on));
$('lens-zoom-range').addEventListener('input', event => setLens(true, Number(event.target.value)));
try { const saved = Number(localStorage.getItem('branch.lens')); if (saved >= LENS.min && saved <= LENS.max) setLens(true, saved); } catch {}

// The genre (or link) under the pointer; with the lens on, else the nearest genre in reach.
function pick(element, x, y) {
  const direct = element?.closest?.('.graph-node,.graph-edge');
  if (!lens.on || direct?.classList.contains('graph-node') || !world) return direct ?? null;
  let best = null, bestDistance = LENS.snap;
  for (const node of world.querySelectorAll('.graph-node')) {
    const dot = node.querySelector('.node-dot') ?? node.querySelector('circle:not(.hit-area)');
    if (!dot) continue;
    const r = dot.getBoundingClientRect(), d = Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y) - r.width / 2;
    if (d < bestDistance) { best = node; bestDistance = d; }
  }
  return best ?? direct ?? null;
}

// Place the lens at the pointer and aim it (once per frame at most).
let lensFrame = 0;
function moveLens() {
  if (!lensFrame) lensFrame = requestAnimationFrame(() => { lensFrame = 0; drawLens(); });
}
function drawLens() {
  const moving = container.classList.contains('camera-moving') || walk || flipping || drag && dragged;
  if (!lens.on || !pointer || !world || moving) { lensBox.hidden = true; return; }
  const clip = $('lens-clip').getBoundingClientRect(), stageBox = stage.getBoundingClientRect();
  if (pointer.x < clip.left || pointer.x > clip.right || pointer.y < clip.top || pointer.y > clip.bottom) { lensBox.hidden = true; return; }
  const R = LENS.radius, M = lens.zoom, sx = pointer.x - stageBox.left, sy = pointer.y - stageBox.top;
  lensBox.hidden = false;
  lensBox.style.transform = `translate(${pointer.x - clip.left - R}px, ${pointer.y - clip.top - R}px)`;
  lensView.setAttribute('transform', `translate(${R} ${R}) scale(${M}) translate(${-sx} ${-sy})`);
  // The record's turning label sits in its own layer; show it at its current angle.
  const spin = document.getElementById('record-spin');
  lensSpin.style.display = spin ? '' : 'none';
  if (spin) lensSpinWorld.setAttribute('transform', `${world.getAttribute('transform')} rotate(${spinAngle()} ${spin.dataset.cx} ${spin.dataset.cy})`);
  // Ring the genre a click would pick.
  const node = hoveredId && world.querySelector(`.graph-node[data-id="${CSS.escape(hoveredId)}"]`);
  const dot = node && (node.querySelector('.node-dot') ?? node.querySelector('circle:not(.hit-area)'));
  if (dot) {
    const r = dot.getBoundingClientRect();
    Object.entries({ cx: R + (r.x + r.width / 2 - pointer.x) * M, cy: R + (r.y + r.height / 2 - pointer.y) * M, r: r.width / 2 * M + 5 }).forEach(([k, v]) => lensRing.setAttribute(k, v));
  } else lensRing.setAttribute('r', 0);
}
// The tools sit at the top right of the chart area, and the lens is clipped to it.
function placeTools() {
  const right = frame.clientWidth - (container.offsetLeft + container.clientWidth);
  $('chart-tools').style.right = `${right + 14}px`;
  Object.assign($('lens-clip').style, { left: `${container.offsetLeft}px`, top: `${container.offsetTop}px`, width: `${container.clientWidth}px`, height: `${container.clientHeight}px` });
}
container.addEventListener('scroll', moveLens);

// ---------------------------------------------------------------- export

function exportSvg() {
  if (!graph.nodes.length) return;
  const clone = chart.cloneNode(true), width = layout.width + 32, height = layout.height + 32;
  clone.setAttribute('width', width); clone.setAttribute('height', height); clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  clone.removeAttribute('tabindex'); clone.removeAttribute('style');
  const originals = chart.querySelectorAll('*'), copies = clone.querySelectorAll('*');
  const properties = ['fill', 'stroke', 'stroke-width', 'stroke-opacity', 'fill-opacity', 'opacity', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'paint-order', 'stroke-linejoin', 'stroke-linecap', 'stroke-dasharray', 'display'];
  originals.forEach((element, i) => { const computed = getComputedStyle(element); for (const p of properties) copies[i].style.setProperty(p, computed.getPropertyValue(p)); copies[i].style.transition = 'none'; });
  clone.querySelector('#graph-world').setAttribute('transform', 'translate(16,16)');
  // The record lives in its own layers on screen; put it back under the drawing.
  const vinyl = recordWorld?.querySelector('.vinyl')?.cloneNode(true);
  if (vinyl) {
    const spin = spinBox?.querySelector('.vinyl-spin')?.cloneNode(true);
    if (spin) { spin.setAttribute('transform', `rotate(${spinAngle()} ${spin.dataset.cx} ${spin.dataset.cy})`); vinyl.append(spin); }
    for (const d of [...recordBox.querySelectorAll('defs > *')]) clone.querySelector('defs').append(d.cloneNode(true));
    clone.querySelector('#graph-world').prepend(vinyl);
  }
  clone.insertBefore(svgElement('rect', { width: '100%', height: '100%', fill: '#111613' }), clone.firstChild);
  const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = `branch-${view.id}-genres.svg`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------- start

async function start() {
  try {
    model = await loadGenreModel();
    try { const saved = localStorage.getItem('branch.colors'); if (COLOR_MODES.includes(saved)) model.setColorMode(saved); } catch {}
    $('color-mode').value = model.colorMode; showColorMode();
    state = defaults();
    const drawn = model.genres.filter(g => g.connected).length;
    $('total-stat').textContent = model.genres.length.toLocaleString();
    $('link-stat').textContent = model.links.length.toLocaleString();
    $('influence-stat').textContent = model.genres.reduce((n, g) => n + g.influencedBy.length, 0).toLocaleString();
    $('dataset-status').textContent = `${model.genres.length.toLocaleString()} genres (${drawn.toLocaleString()} connected) · ${model.links.length.toLocaleString()} subgenre and fusion links · ${model.families.filter(f => f.id !== NO_PARENT_FAMILY).length} top-level genres with subgenres`;
    $('download-genres').href = DATA_FILES.genres; $('download-relations').href = DATA_FILES.relations;
    initializeControls();
    render();
    if (new URLSearchParams(location.search).has('fps')) startFpsMeter(() => !!walk || flipping || panel.animating);
    startHistory();
    if (DEMO) $('search').placeholder = 'Demo mode: type “demo” for test artists…';
    // Genre window contents load in the background; the window fills once they arrive.
    loadGenreInfo().then(info => { genreInfo = info; if (panel.open && !panel.animating) fillPanel(false); });
    loadGenreTracks().then(tracks => { genreTracks = tracks; if (panel.open && !panel.animating) fillPanel(false); });
  } catch (error) {
    $('loading-state').replaceChildren();
    const title = document.createElement('p'); title.textContent = 'The genre data could not be loaded.';
    const help = document.createElement('p'); help.className = 'loading-help';
    help.textContent = location.protocol === 'file:' ? 'Run npm start, then open http://localhost:4173.' : `${error.message} Refresh to try again.`;
    $('loading-state').append(title, help); $('graph-count').textContent = 'Data unavailable'; console.error(error);
  }
}
start();
