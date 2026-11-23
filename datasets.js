import { validateRecords } from './layout.js';
import { buildGenreRelationships } from './relationships.js';

export const DATASETS = [
  { id: 'original', label: 'Original taxonomy', file: 'music_genres_taxonomy.csv', parentSource: 'original', description: 'Original 18-column taxonomy · source parents' },
  { id: 'enriched', label: 'Enriched taxonomy', file: 'genres_enriched.csv', parentSource: 'enriched', description: 'Enriched 21-column taxonomy · original + extra parents' },
];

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

export function createDataset(id, text) {
  const config = DATASETS.find(dataset => dataset.id === id);
  if (!config) throw new Error(`Unknown dataset: ${id}`);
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
  return { ...config, records, recordById, catalog };
}
