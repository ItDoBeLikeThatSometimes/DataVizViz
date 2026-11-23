import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DATASETS, parseCsv, createDataset, splitParentIds, splitPaths } from '../datasets.js';
import { selectRelationshipGraph } from '../relationships.js';
import { assignLayers } from '../layout.js';

const source = id => readFileSync(new URL(`../${DATASETS.find(d => d.id === id).file}`, import.meta.url), 'utf8');
const original = createDataset('original', source('original'));
const enriched = createDataset('enriched', source('enriched'));
const fixture = rows => {
  const headers = Object.keys(enriched.records[0]);
  const quote = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
  return [headers.map(quote).join(','), ...rows.map(row => headers.map(header => quote(row[header])).join(','))].join('\r\n');
};

test('CSV parsing handles BOM, CRLF, quoted commas, quotes and embedded newlines', () => {
  assert.deepEqual(parseCsv('\uFEFFid,name,note\r\n1,"Latin, Pop","a ""quote""\nnext line"\r\n2,plain,\r\n'), [
    { id: '1', name: 'Latin, Pop', note: 'a "quote"\nnext line' }, { id: '2', name: 'plain', note: '' },
  ]);
  assert.throws(() => parseCsv('a,b\n1,"open'), /Unclosed/);
  assert.throws(() => parseCsv('a,b\n1'), /fields/);
  assert.throws(() => parseCsv('a,a\n1,2'), /Duplicate/);
});

test('both CSV datasets preserve all records and the original 18 fields', () => {
  assert.equal(original.records.length, 1658); assert.equal(enriched.records.length, 1658);
  assert.equal(Object.keys(original.records[0]).length, 18); assert.equal(Object.keys(enriched.records[0]).length, 21);
  const jsonl = readFileSync(new URL('../music_genres_taxonomy.jsonl', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  assert.deepEqual(original.records, jsonl);
  for (const row of enriched.records) {
    const base = original.recordById.get(row.genre_id);
    assert(base);
    for (const column of Object.keys(base)) assert.deepEqual(row[column], base[column], `${row.genre_id}: ${column}`);
  }
});

test('original dataset draws exactly its recorded parents without name inference', () => {
  const catalog = original.catalog;
  const expected = new Set(original.records.filter(row => row.parent_genre_id).map(row => JSON.stringify([catalog.recordToNodeId.get(row.parent_genre_id), catalog.recordToNodeId.get(row.genre_id)])));
  assert.deepEqual(new Set(catalog.edges.map(edge => JSON.stringify([edge.source, edge.target]))), expected);
  assert(catalog.edges.every(edge => edge.kind === 'taxonomy'));
  const id = catalog.recordToNodeId.get('country__country-rock');
  assert.deepEqual(catalog.parents.get(id), ['country']);
});

test('enriched dataset uses all_parent_ids and preserves original/extra provenance', () => {
  assert.equal(enriched.records.filter(row => splitParentIds(row.extra_parent_ids).length).length, 347);
  const catalog = enriched.catalog, expected = new Set();
  for (const row of enriched.records) {
    const parents = splitParentIds(row.all_parent_ids);
    if (row.parent_genre_id) assert.equal(parents[0], row.parent_genre_id);
    for (const parent of parents) expected.add(JSON.stringify([catalog.recordToNodeId.get(parent), catalog.recordToNodeId.get(row.genre_id)]));
  }
  assert.deepEqual(new Set(catalog.edges.map(edge => JSON.stringify([edge.source, edge.target]))), expected);
  const indie = catalog.recordToNodeId.get('rock__indie-rock');
  assert.equal(catalog.edges.find(edge => edge.source === 'rock' && edge.target === indie).kind, 'taxonomy');
  assert.equal(catalog.edges.find(edge => edge.source === 'rock__alternative-rock' && edge.target === indie).kind, 'enriched');
  assert(catalog.edges.filter(edge => edge.kind === 'enriched').every(edge => edge.evidence.some(e => e.includes('genres_enriched.csv'))));
});

test('supplied all_paths strings and their ordering remain intact', () => {
  const sourceRows = new Map(parseCsv(source('enriched')).map(row => [row.genre_id, row]));
  for (const row of enriched.records) {
    const parsed = sourceRows.get(row.genre_id);
    assert.equal(row.all_paths, parsed.all_paths);
  }
  assert.deepEqual(splitPaths(enriched.recordById.get('rock__indie-rock').all_paths), ['Rock > Indie Rock', 'Rock > Alternative Rock > Indie Rock']);
  assert.deepEqual(splitPaths(original.recordById.get('rock__indie-rock').path), ['Rock > Indie Rock']);
});

test('switching catalog selection changes parents and context while keeping genre IDs', () => {
  const before = selectRelationshipGraph(original.catalog, { query: 'Indie Rock' });
  const after = selectRelationshipGraph(enriched.catalog, { query: 'Indie Rock' });
  assert.equal(before.nodes.length, 2); assert.equal(after.nodes.length, 3);
  assert.equal([...before.matchedIds][0], [...after.matchedIds][0]);
  for (const dataset of [original, enriched]) {
    assert.equal(dataset.catalog.nodes.reduce((sum, node) => sum + node.recordIds.length, 0), 1658);
    const layered = assignLayers(dataset.catalog);
    for (const edge of layered.segments) assert.equal(layered.byId.get(edge.target).layer - layered.byId.get(edge.source).layer, 1);
  }
});

test('malformed enriched parent lists and unresolved references are rejected', () => {
  const rows = enriched.records.slice(0, 3).map(row => ({ ...row }));
  assert.throws(() => createDataset('enriched', fixture([...rows.slice(0, 2), { ...rows[2], all_parent_ids: 'rock' }])), /all_parent_ids/);
  assert.throws(() => createDataset('enriched', fixture([...rows.slice(0, 2), { ...rows[2], extra_parent_ids: 'missing', all_parent_ids: 'rock|missing' }])), /Unknown enriched parent/);
  assert.throws(() => createDataset('enriched', fixture([...rows.slice(0, 2), { ...rows[2], extra_parent_ids: rows[2].genre_id, all_parent_ids: `rock|${rows[2].genre_id}` }])), /own parent/);
  assert.throws(() => createDataset('enriched', fixture([...rows.slice(0, 2), { ...rows[2], all_paths: '' }])), /all_paths/);
});

test('the MusicBrainz dataset keeps every genre, draws subgenre and fusion links, and lists influences', () => {
  const config = DATASETS.find(d => d.id === 'musicbrainz');
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const mb = createDataset('musicbrainz', read(config.file), read(config.relationsFile));
  const relations = parseCsv(read(config.relationsFile));
  const count = kind => relations.filter(r => r.relation === kind).length;
  assert.equal(mb.records.length, parseCsv(read(config.file)).length);
  assert.equal(mb.catalog.nodes.length, mb.records.length, 'genres are grouped by MusicBrainz ID, never merged by name');
  assert.equal(mb.catalog.edges.filter(e => e.kind === 'taxonomy').length, count('subgenre_of'));
  assert.equal(mb.catalog.edges.filter(e => e.kind === 'fusion').length, count('fusion_of'));
  assert(!mb.catalog.edges.some(e => e.kind === 'enriched'));
  const node = name => mb.catalog.nodes.find(n => n.name === name);
  const parents = name => mb.catalog.parents.get(node(name).id).map(id => mb.catalog.byId.get(id).name).sort();
  assert.deepEqual(parents('techno'), ['edm']);
  assert.deepEqual(parents('jazz blues'), ['blues', 'jazz']);
  assert.equal(node('techno').path, 'electronic > edm > techno');
  assert(node('shoegaze').influenced_by.includes('dream pop'));
  assert.match(node('techno').musicbrainz_url, /^https:\/\/musicbrainz\.org\/genre\/[0-9a-f-]{36}$/);
  // Families: top-level genres that have subgenres, plus one group for genres without subgenre links.
  const familyIds = new Set(mb.families.map(f => f.id));
  assert(mb.records.every(r => familyIds.has(r.family_id)));
  assert.equal(mb.families.at(-1).name, 'No subgenre parent');
  assert(node('techno').familyIds.includes(node('electronic').id));
  assert.throws(() => createDataset('musicbrainz', read(config.file)), /relations file/);
});

test('Hide unconnected genres removes only genres drawn without any arrow', async () => {
  const { selectRelationshipGraph } = await import('../relationships.js');
  const config = DATASETS.find(d => d.id === 'musicbrainz');
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const { catalog, families } = createDataset('musicbrainz', read(config.file), read(config.relationsFile));
  const all = { families: families.map(f => f.id), variants: 'all' };
  const shown = selectRelationshipGraph(catalog, all), filtered = selectRelationshipGraph(catalog, { ...all, hideUnconnected: true });
  const degree = id => catalog.parents.get(id).length + catalog.children.get(id).length;
  const removed = shown.nodes.filter(n => !filtered.nodes.includes(n));
  assert.equal(shown.nodes.length, catalog.nodes.length);
  assert(removed.length > 0 && removed.every(n => degree(n.id) === 0));
  assert(filtered.nodes.every(n => degree(n.id) > 0));
  assert.equal(filtered.edges.length, shown.edges.length, 'no arrow is lost');
  assert(filtered.nodes.some(n => n.name === 'jazz blues'), 'fusion genres without a subgenre parent stay');
  // SoundStock datasets have no unconnected genres, so the filter changes nothing there.
  const original = createDataset('original', source('original'));
  const o = { families: original.families.map(f => f.id), variants: 'all' };
  assert.equal(selectRelationshipGraph(original.catalog, { ...o, hideUnconnected: true }).nodes.length, selectRelationshipGraph(original.catalog, o).nodes.length);
});
