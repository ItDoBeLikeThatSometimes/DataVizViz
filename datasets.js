import { validateRecords, FAMILIES } from './layout.js';
import { buildGenreRelationships } from './relationships.js';

export const DATASETS = [
  { id: 'original', label: 'Original taxonomy', file: 'music_genres_taxonomy.csv', parentSource: 'original', description: 'Original 18-column taxonomy · source parents' },
  { id: 'enriched', label: 'Enriched taxonomy', file: 'genres_enriched.csv', parentSource: 'enriched', description: 'Enriched 21-column taxonomy · original + extra parents' },
  { id: 'musicbrainz', label: 'MusicBrainz genres', file: 'data/musicbrainz/genres.csv', relationsFile: 'data/musicbrainz/genre_relations.csv', parentSource: 'musicbrainz', description: 'MusicBrainz snapshot 2026-11-21 · subgenre + fusion links' },
];

// Colours for MusicBrainz top-level genres, cycled in order of family size.
const MB_PALETTE = ['#edaa73', '#73d0c3', '#d8b4f8', '#ee8ca9', '#94c8f3', '#e1ca78', '#8fcf83', '#ef9b98', '#c9c9ef', '#d6b48c', '#9acacd', '#d0a9df', '#bacb82', '#f0bd75', '#7fb3df', '#d5a2b4'];
export const UNPARENTED_FAMILY = '__no_parent';

const originalColumns = ['genre_id', 'name', 'level', 'parent_genre_id', 'root_genre_id', 'root_name', 'region', 'era', 'tags_mood', 'tags_context', 'bpm_min', 'bpm_max', 'aliases', 'name_lower', 'has_region', 'has_era', 'path', 'notes'];
const enrichedColumns = ['extra_parent_ids', 'all_parent_ids', 'all_paths'];
export const splitParentIds = value => [...new Set(String(value || '').split('|').map(id => id.trim()).filter(Boolean))];
export const splitPaths = value => [...new Set(String(value || '').split('||').map(path => path.trim()).filter(Boolean))];

// CSV reader supporting quoted commas, escaped quotes, embedded newlines and CRLF.
export function parseCsv(text) {
  const input = String(text).replace(/^\uFEFF/, '');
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

// Convert the MusicBrainz genre + relation CSVs into the record shape used by the app.
// Only MusicBrainz fields are used: subgenre_of and fusion_of become parent links,
// influenced_by is kept for the detail panel (it contains cycles, so it is not drawn).
export function musicbrainzRecords(genresText, relationsText) {
  const genres = parseCsv(genresText), relations = parseCsv(relationsText);
  for (const column of ['mbid', 'name', 'disambiguation', 'aliases', 'origin_areas', 'musicbrainz_url']) if (!(column in genres[0])) throw new Error(`Missing MusicBrainz column: ${column}`);
  for (const column of ['genre_mbid', 'relation', 'related_mbid']) if (!(column in relations[0])) throw new Error(`Missing MusicBrainz relation column: ${column}`);
  const byId = new Map(genres.map(g => [g.mbid, g]));
  const links = new Map(genres.map(g => [g.mbid, { subgenre: [], fusion: [], influencedBy: [], influenced: [] }]));
  for (const r of relations) {
    if (!byId.has(r.genre_mbid) || !byId.has(r.related_mbid)) throw new Error(`Relation references an unknown genre: ${r.genre_mbid} → ${r.related_mbid}`);
    if (r.relation === 'subgenre_of') links.get(r.genre_mbid).subgenre.push(r.related_mbid);
    else if (r.relation === 'fusion_of') links.get(r.genre_mbid).fusion.push(r.related_mbid);
    else if (r.relation === 'influenced_by') { links.get(r.genre_mbid).influencedBy.push(r.related_mbid); links.get(r.related_mbid).influenced.push(r.genre_mbid); }
    else throw new Error(`Unknown MusicBrainz relation: ${r.relation}`);
  }
  const byName = (a, b) => byId.get(a).name.localeCompare(byId.get(b).name);
  for (const l of links.values()) for (const list of Object.values(l)) list.sort(byName);
  // Subgenre paths from each top-level genre (no subgenre_of) down to the genre.
  const pathMemo = new Map();
  const paths = id => {
    if (!pathMemo.has(id)) {
      const parents = links.get(id).subgenre;
      pathMemo.set(id, parents.length ? parents.flatMap(p => paths(p).map(path => [...path, id])) : [[id]]);
    }
    return pathMemo.get(id);
  };
  const hasChildren = new Set([...links.values()].flatMap(l => l.subgenre));
  const names = ids => ids.map(id => byId.get(id).name);
  return genres.map(g => {
    const l = links.get(g.mbid), all = paths(g.mbid), primary = all[0], root = primary[0];
    return {
      genre_id: g.mbid, name: g.name, level: primary.length - 1,
      parent_genre_id: '', root_genre_id: root, root_name: byId.get(root).name,
      // Top-level genres with subgenres are families; genres with neither a subgenre parent nor subgenres share one
      // group (they may still be fusions of, or influenced by, other genres).
      family_id: !l.subgenre.length && !hasChildren.has(g.mbid) ? UNPARENTED_FAMILY : root,
      merge_key: g.mbid,
      parent_links: [...l.subgenre.map(id => ({ id, kind: 'subgenre' })), ...l.fusion.map(id => ({ id, kind: 'fusion' }))],
      region: g.origin_areas.split('|').filter(Boolean).join(', '), era: '', tags_mood: '', tags_context: '', bpm_min: 0, bpm_max: 0,
      aliases: g.aliases.split('|').filter(Boolean).join(', '), disambiguation: g.disambiguation,
      path: names(primary).join(' > '), all_paths: all.map(p => names(p).join(' > ')).join(' || '),
      influenced_by: names(l.influencedBy), influenced: names(l.influenced),
      notes: g.disambiguation ? `MusicBrainz genre · ${g.disambiguation}` : 'MusicBrainz genre', musicbrainz_url: g.musicbrainz_url,
    };
  });
}

function musicbrainzFamilies(records) {
  const counts = new Map();
  for (const r of records) counts.set(r.family_id, (counts.get(r.family_id) || 0) + 1);
  const byId = new Map(records.map(r => [r.genre_id, r]));
  const ids = [...counts.keys()].filter(id => id !== UNPARENTED_FAMILY).sort((a, b) => counts.get(b) - counts.get(a) || byId.get(a).name.localeCompare(byId.get(b).name));
  const families = ids.map((id, i) => ({ id, name: byId.get(id).name, color: MB_PALETTE[i % MB_PALETTE.length] }));
  if (counts.has(UNPARENTED_FAMILY)) families.push({ id: UNPARENTED_FAMILY, name: 'No subgenre parent', color: '#9ca59b' });
  return families;
}

export function createDataset(id, text, relationsText) {
  const config = DATASETS.find(dataset => dataset.id === id);
  if (!config) throw new Error(`Unknown dataset: ${id}`);
  if (config.parentSource === 'musicbrainz') {
    if (relationsText === undefined) throw new Error('The MusicBrainz dataset needs its relations file.');
    const records = musicbrainzRecords(text, relationsText);
    const recordById = validateRecords(records);
    const catalog = buildGenreRelationships(records, { parentSource: 'musicbrainz' });
    return { ...config, records, recordById, catalog, families: musicbrainzFamilies(records) };
  }
  const parsed = parseCsv(text);
  if (!parsed.length) throw new Error('The genre dataset has no records.');
  const required = [...originalColumns, ...(id === 'enriched' ? enrichedColumns : [])];
  for (const column of required) if (!(column in parsed[0])) throw new Error(`Missing CSV column: ${column}`);
  const records = parsed.map(row => {
    const level = Number(row.level);
    if (!row.level.trim() || !Number.isInteger(level)) throw new Error(`Invalid level for ${row.genre_id}.`);
    const numeric = column => { const value = Number(row[column]); if (!Number.isFinite(value)) throw new Error(`Invalid ${column} for ${row.genre_id}.`); return value; };
    const boolean = column => { const value = row[column].toLowerCase(); if (!['true', 'false', ''].includes(value)) throw new Error(`Invalid ${column} for ${row.genre_id}.`); return value === 'true'; };
    return { ...row, level, bpm_min: numeric('bpm_min'), bpm_max: numeric('bpm_max'), has_region: boolean('has_region'), has_era: boolean('has_era') };
  });
  const recordById = validateRecords(records);
  if (id === 'enriched') for (const row of records) {
    const expected = [...new Set([row.parent_genre_id, ...splitParentIds(row.extra_parent_ids)].filter(Boolean))];
    const supplied = splitParentIds(row.all_parent_ids);
    if (JSON.stringify(expected) !== JSON.stringify(supplied)) throw new Error(`all_parent_ids does not match the original and extra parents for ${row.genre_id}.`);
    for (const parent of supplied) {
      if (!recordById.has(parent)) throw new Error(`Unknown enriched parent ${parent} for ${row.genre_id}.`);
      if (parent === row.genre_id) throw new Error(`A genre cannot be its own parent: ${row.genre_id}.`);
    }
    if (!splitPaths(row.all_paths).length) throw new Error(`Missing all_paths for ${row.genre_id}.`);
  }
  const catalog = buildGenreRelationships(records, { parentSource: config.parentSource });
  return { ...config, records, recordById, catalog, families: FAMILIES };
}
