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
