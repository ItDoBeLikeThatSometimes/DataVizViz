// Genre model built from the MusicBrainz genre dataset in data/musicbrainz.
// Drawn links: "subgenre of" and "fusion of". Influences contain cycles, so they are
// kept as lists on each genre rather than drawn.

export const DATA_FILES = { genres: 'data/musicbrainz/genres.csv', relations: 'data/musicbrainz/genre_relations.csv' };
export const NO_PARENT_FAMILY = '__no_parent';
export const LINK_LABEL = { subgenre: 'Subgenre of', fusion: 'Fusion of (component genre)' };

// Colours for top-level genres, in two selectable modes (the chart's Colours menu):
//   original  16 pastels cycled over the families by size. Lively, but hue cannot tell 114
//             families apart, and several pairs merge for colour-blind (and some for all)
//             viewers; colour is a secondary cue there, labels carry identity.
//   relation  colour-blind safe: the drill-down colours only "same family as the centre
//             genre" (filled, its colour) against "another family" (hollow, grey), told
//             apart by fill and lightness rather than hue. Family colours come from the
//             Okabe–Ito palette (Okabe & Ito 2008; Wong 2011, Nature Methods), without its
//             black, which cannot show on the record. Side B may give a family another
//             Okabe–Ito colour so touching slices stay distinct (artist-side.js); it is
//             remembered (setFamilyColor), so the family keeps that colour everywhere.
// (A palette of the eight largest families + grey, checked with the dataviz skill's
// validator, was tried and dropped: it left most of the chart grey anyway.)
export const COLOR_MODES = ['original', 'relation'];
export const OKABE_ITO = ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7'];
const PALETTES = {
  original: { colors: ['#edaa73', '#73d0c3', '#d8b4f8', '#ee8ca9', '#94c8f3', '#e1ca78', '#8fcf83', '#ef9b98', '#c9c9ef', '#d6b48c', '#9acacd', '#d0a9df', '#bacb82', '#f0bd75', '#7fb3df', '#d5a2b4'], cycle: true, other: '#9ca59b' },
  relation: { colors: OKABE_ITO, cycle: true, other: '#aab2a6' },
};
export const OTHER_COLOR = '#aab2a6';   // "another family" in the relation mode

const GENRE_COLUMNS = ['mbid', 'name', 'disambiguation', 'aliases', 'origin_areas', 'musicbrainz_url'];
const RELATION_COLUMNS = ['genre_mbid', 'relation', 'related_mbid'];

// MusicBrainz writes genre names in lower case. For display, a name that starts with a
// letter gets a capital first letter, and known abbreviations are written in capitals
// ("EDM", "R&B", "UK garage", "Hi-NRG"). Names starting with a digit ("2-step") are left
// as they are. The source name is kept as mbName.
const ABBREVIATIONS = new Set(['edm', 'idm', 'ebm', 'aor', 'mpb', 'opm', 'uk', 'us', 'r&b', 'nrg', 'tbm', 'rkt', 'c86', 'asmr', 'eai', 'fm', 'bh', 'midi']);
const SPECIAL = new Map([['hexd', 'HexD']]);
export function displayName(name) {
  const words = String(name).replace(/[\p{L}\p{N}&]+/gu, w => SPECIAL.get(w) ?? (ABBREVIATIONS.has(w) ? w.toUpperCase() : w));
  return words.replace(/^\p{L}/u, c => c.toUpperCase());
}

/** Lower case without accents, for search ("kasékò" matches "kaseko"). */
export const normalizeText = value => String(value ?? '').normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** CSV reader supporting BOM, CRLF, quoted commas, escaped quotes and embedded newlines. */
export function parseCsv(text) {
  const input = String(text).replace(/^﻿/, '');
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  const endField = () => { row.push(field); field = ''; closed = false; };
  const endRow = () => { endField(); if (row.some(value => value !== '')) rows.push(row); row = []; };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === '"') {
      if (field || closed) throw new Error('Invalid quote in CSV field.');
      quoted = true;
    } else if (char === ',') endField();
    else if (char === '\n' || char === '\r') { if (char === '\r' && input[i + 1] === '\n') i++; endRow(); }
    else { if (closed) throw new Error('Unexpected text after a quoted CSV field.'); field += char; }
  }
  if (quoted) throw new Error('Unclosed quoted CSV field.');
  if (field || row.length || closed) endRow();
  if (!rows.length) throw new Error('The CSV file is empty.');
  const headers = rows.shift();
  if (new Set(headers).size !== headers.length) throw new Error('Duplicate CSV column names.');
  return rows.map((values, index) => {
    if (values.length !== headers.length) throw new Error(`CSV row ${index + 2} has ${values.length} fields; expected ${headers.length}.`);
    return Object.fromEntries(headers.map((header, i) => [header, values[i]]));
  });
}

const requireColumns = (rows, columns, file) => {
  for (const column of columns) if (!rows.length || !(column in rows[0])) throw new Error(`${file} is missing the column ${column}.`);
};
const split = value => String(value || '').split('|').map(s => s.trim()).filter(Boolean);

/**
 * Build the genre model.
 * genres:   one object per genre (id = MusicBrainz ID), sorted by name
 * links:    drawn links { source: parent/component, target: genre, kind: 'subgenre'|'fusion' }
 * parents / children: drawn neighbours per genre id
 * families: top-level genres that have subgenres, plus one group for genres without a subgenre parent
 */
export function buildGenreModel(genresText, relationsText) {
  const rows = parseCsv(genresText), relations = parseCsv(relationsText);
  requireColumns(rows, GENRE_COLUMNS, 'genres.csv');
  requireColumns(relations, RELATION_COLUMNS, 'genre_relations.csv');

  const byId = new Map();
  for (const row of rows) {
    if (!row.mbid || !row.name) throw new Error('A genre is missing its ID or name.');
    if (byId.has(row.mbid)) throw new Error(`Duplicate genre ID: ${row.mbid}`);
    byId.set(row.mbid, {
      id: row.mbid, name: displayName(row.name), mbName: row.name, disambiguation: row.disambiguation, url: row.musicbrainz_url,
      aliases: split(row.aliases).map(displayName), origins: split(row.origin_areas),
      subgenreOf: [], fusionOf: [], influencedBy: [], influenced: [],
    });
  }
  for (const r of relations) {
    const genre = byId.get(r.genre_mbid), related = byId.get(r.related_mbid);
    if (!genre || !related) throw new Error(`Relation references an unknown genre: ${r.genre_mbid} → ${r.related_mbid}`);
    if (r.relation === 'subgenre_of') genre.subgenreOf.push(related.id);
    else if (r.relation === 'fusion_of') genre.fusionOf.push(related.id);
    else if (r.relation === 'influenced_by') { genre.influencedBy.push(related.id); related.influenced.push(genre.id); }
    else throw new Error(`Unknown relation: ${r.relation}`);
  }
  const byName = (a, b) => byId.get(a).name.localeCompare(byId.get(b).name);
  for (const g of byId.values()) for (const list of [g.subgenreOf, g.fusionOf, g.influencedBy, g.influenced]) list.sort(byName);

  // Drawn links point from parent (or fusion component) to genre. A pair recorded as both keeps "subgenre".
  const linkByPair = new Map();
  for (const g of byId.values()) {
    for (const p of g.fusionOf) linkByPair.set(`${p}>${g.id}`, { source: p, target: g.id, kind: 'fusion' });
    for (const p of g.subgenreOf) linkByPair.set(`${p}>${g.id}`, { source: p, target: g.id, kind: 'subgenre' });
  }
  const links = [...linkByPair.values()];
  const parents = new Map([...byId.keys()].map(id => [id, []]));
  const children = new Map([...byId.keys()].map(id => [id, []]));
  for (const link of links) { parents.get(link.target).push(link.source); children.get(link.source).push(link.target); }

  const order = topologicalOrder([...byId.keys()], parents, children);
  const subgenreChildren = new Set(links.filter(l => l.kind === 'subgenre').map(l => l.source));

  // Subgenre paths from a top-level genre down to each genre ("electronic > edm > techno").
  const pathMemo = new Map();
  const paths = id => {
    if (!pathMemo.has(id)) {
      const ps = byId.get(id).subgenreOf;
      pathMemo.set(id, ps.length ? ps.flatMap(p => paths(p).map(path => [...path, id])) : [[id]]);
    }
    return pathMemo.get(id);
  };
  for (const id of order) {
    const g = byId.get(id), all = paths(id);
    g.paths = all.map(path => path.map(p => byId.get(p).name).join(' > '));
    g.level = Math.min(...all.map(path => path.length)) - 1;
    g.root = all[0][0];
    g.family = g.subgenreOf.length || subgenreChildren.has(id) ? g.root : NO_PARENT_FAMILY;
    g.connected = parents.get(id).length + children.get(id).length > 0;
    // Membership follows every drawn parent, so a fusion genre belongs to each family it combines.
    g.familyIds = [...new Set([g.family, ...parents.get(id).flatMap(p => byId.get(p).familyIds)])];
  }
  markImpliedLinks(links, parents, order);

  const counts = new Map();
  for (const g of byId.values()) if (g.connected) counts.set(g.family, (counts.get(g.family) || 0) + 1);
  const familyIds = [...counts.keys()].filter(id => id !== NO_PARENT_FAMILY)
    .sort((a, b) => counts.get(b) - counts.get(a) || byId.get(a).name.localeCompare(byId.get(b).name));
  const families = familyIds.map(id => ({ id, name: byId.get(id).name, color: '', count: counts.get(id) }));
  if (counts.has(NO_PARENT_FAMILY)) families.push({ id: NO_PARENT_FAMILY, name: 'No subgenre parent', color: '', count: counts.get(NO_PARENT_FAMILY) });
  const familyById = new Map(families.map(f => [f.id, f]));

  const genres = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  const model = { genres, byId, links, parents, children, families, familyById, colorMode: 'original',
    colorOf: g => familyById.get(g.family)?.color || model.otherColor };
  /** Recolours the families for a colour mode (see COLOR_MODES). */
  model.setColorMode = mode => {
    const palette = PALETTES[mode] ?? PALETTES.original;
    model.colorMode = COLOR_MODES.includes(mode) ? mode : 'original';
    model.otherColor = palette.other;
    families.forEach((f, i) => {
      f.color = remembered.get(`${model.colorMode}:${f.id}`) ?? (f.id === NO_PARENT_FAMILY ? palette.other : palette.cycle ? palette.colors[i % palette.colors.length] : palette.colors[i] ?? palette.other);
    });
  };
  // A family's colour chosen elsewhere (side B), kept for this mode from then on.
  const remembered = new Map();
  model.setFamilyColor = (id, color) => {
    const f = familyById.get(id);
    if (!f || f.color === color) return;
    f.color = color; remembered.set(`${model.colorMode}:${id}`, color);
  };
  model.setColorMode('original');
  return model;
}

function topologicalOrder(ids, parents, children) {
  const remaining = new Map(ids.map(id => [id, parents.get(id).length]));
  const order = ids.filter(id => remaining.get(id) === 0);
  for (let i = 0; i < order.length; i++) for (const child of children.get(order[i])) {
    remaining.set(child, remaining.get(child) - 1);
    if (remaining.get(child) === 0) order.push(child);
  }
  if (order.length !== ids.length) throw new Error('Subgenre and fusion links contain a cycle.');
  return order;
}

// A link source → target is implied when the source is also an ancestor of another parent
// of the target (rock → indie rock is implied by rock → alternative rock → indie rock).
// `impliedVia` lists the other parents that carry the longer path.
function markImpliedLinks(links, parents, order) {
  const ancestors = new Map();
  for (const id of order) {
    const set = new Set();
    for (const p of parents.get(id)) { set.add(p); for (const a of ancestors.get(p)) set.add(a); }
    ancestors.set(id, set);
  }
  for (const link of links) {
    link.impliedVia = parents.get(link.target).filter(other => other !== link.source && ancestors.get(other).has(link.source));
    link.implied = link.impliedVia.length > 0;
  }
}

/** Fetch both CSV files and build the model (browser). */
export async function loadGenreModel(fetchText = url => fetch(url).then(r => { if (!r.ok) throw new Error(`${url} request failed (${r.status}).`); return r.text(); })) {
  const [genres, relations] = await Promise.all([fetchText(DATA_FILES.genres), fetchText(DATA_FILES.relations)]);
  return buildGenreModel(genres, relations);
}
