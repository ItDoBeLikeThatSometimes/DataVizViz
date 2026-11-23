import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGenreRelationships, selectRelationshipGraph } from '../relationships.js';
import { assignLayers, buildConnectedLayout, FAMILIES } from '../layout.js';

const records = readFileSync(new URL('../music_genres_taxonomy.jsonl', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const catalog = buildGenreRelationships(records);
const named = name => catalog.nodes.find(node => node.name === name && node.level !== 0);
const parentNames = node => catalog.parents.get(node.id).map(id => catalog.byId.get(id).name).sort();

test('Latin Pop is one genre with two source records and two dataset parents', () => {
  const nodes = catalog.nodes.filter(node => node.name === 'Latin Pop');
  assert.equal(nodes.length, 1);
  assert.deepEqual([...nodes[0].recordIds].sort(), ['latin__latin-pop', 'pop__latin-pop']);
  assert.deepEqual(parentNames(nodes[0]), ['Latin', 'Pop']);
  assert(catalog.edges.filter(edge => edge.target === nodes[0].id).every(edge => edge.kind === 'taxonomy'));
});

test('other shared and composite genres receive all relevant parents', () => {
  for (const [name, parents] of [['Folk Rock', ['Folk', 'Rock']], ['Blues Rock', ['Blues', 'Rock']], ['Pop Punk', ['Pop', 'Punk']], ['Latin Jazz', ['Jazz', 'Latin']], ['Country Rock', ['Country', 'Rock']]]) assert.deepEqual(parentNames(named(name)), parents);
  const countryRock = named('Country Rock');
  assert.equal(catalog.edges.find(edge => edge.source === 'rock' && edge.target === countryRock.id).kind, 'component');
  assert.equal(catalog.edges.find(edge => edge.source === 'country' && edge.target === countryRock.id).kind, 'taxonomy');
});

test('explicit fusion labels connect the original subgenre and the second component', () => {
  const fusion = named('House / Jazz Fusion');
  assert.deepEqual(parentNames(fusion), ['House', 'Jazz']);
  const edge = catalog.edges.find(edge => edge.source === 'jazz' && edge.target === fusion.id);
  assert.equal(edge.kind, 'fusion');
  assert(edge.evidence.some(value => value.includes('Fusion label')));
  assert.deepEqual(parentNames(named('House / Funk Fusion')), ['Funk', 'House']);
});

test('cross-level duplicates merge without turning roots into cycles', () => {
  const deep = named('Deep House');
  assert.equal(deep.recordIds.length, 2);
  assert.deepEqual(parentNames(deep), ['Dance', 'House']);
  assert.notEqual(catalog.recordToNodeId.get('singer_songwriter'), catalog.recordToNodeId.get('folk__singer-songwriter'));
  assert.doesNotThrow(() => assignLayers({ nodes: catalog.nodes, edges: catalog.edges }));
});

test('every source record and every source parent relationship remains traceable', () => {
  assert.equal(catalog.recordToNodeId.size, records.length);
  assert.equal(catalog.nodes.reduce((sum, node) => sum + node.sourceRecords.length, 0), records.length);
  const pairs = new Set(catalog.edges.map(edge => JSON.stringify([edge.source, edge.target])));
  assert.equal(pairs.size, catalog.edges.length);
  for (const row of records) if (row.parent_genre_id) {
    const source = catalog.recordToNodeId.get(row.parent_genre_id), target = catalog.recordToNodeId.get(row.genre_id);
    assert(pairs.has(JSON.stringify([source, target])));
  }
  assert.equal(records.find(row => row.genre_id === 'country__country-rock').parent_genre_id, 'country');
});

test('search, family filters and shared-only selection preserve every parent', () => {
  const sample = selectRelationshipGraph(catalog, { query: 'Latin Pop' });
  assert.equal(sample.nodes.length, 3); assert.equal(sample.edges.length, 2); assert.equal(sample.matchedIds.size, 1);
  const rock = selectRelationshipGraph(catalog, { families: ['rock'], query: 'Country Rock' });
  assert.deepEqual(new Set(rock.nodes.map(n => n.name)), new Set(['Rock', 'Country', 'Country Rock']));
  const shared = selectRelationshipGraph(catalog, { sharedOnly: true });
  assert([...shared.matchedIds].every(id => catalog.parents.get(id).length > 1));
  for (const node of shared.nodes) for (const parent of catalog.parents.get(node.id)) assert(shared.nodes.some(n => n.id === parent));
  assert.equal(selectRelationshipGraph(catalog, { families: [] }).nodes.length, 0);
  for (const family of FAMILIES) assert(selectRelationshipGraph(catalog, { families: [family.id] }).nodes.some(node => node.familyIds.includes(family.id)));
});

test('the global layout respects layers and routes skipped layers through dummy vertices', () => {
  const graph = selectRelationshipGraph(catalog, { variants: 'all' });
  for (const direction of ['down', 'right']) {
    const layout = buildConnectedLayout(graph, { direction });
    assert(layout.nodes.some(node => node.dummy));
    assert.equal(layout.nodes.filter(node => !node.dummy).length, graph.nodes.length);
    assert.equal(layout.routes.length, graph.edges.length);
    assert(layout.afterCrossings <= layout.beforeCrossings);
    for (const node of layout.nodes) assert(Number.isFinite(node.x) && Number.isFinite(node.y));
    for (const edge of layout.segments) assert.equal(layout.byId.get(edge.target).layer - layout.byId.get(edge.source).layer, 1);
    for (const route of layout.routes) {
      assert.equal(route.route[0], route.source); assert.equal(route.route.at(-1), route.target);
      const a = layout.byId.get(route.source), b = layout.byId.get(route.target);
      assert(direction === 'down' ? a.y < b.y : a.x < b.x);
    }
    for (const node of layout.nodes.filter(n => n.level === 0)) assert.equal(node.layer, 0);
    for (const id of layout.layers.at(-1)) assert.equal(layout.children.get(id).length, 0);
  }
});
