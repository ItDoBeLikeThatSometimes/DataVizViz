import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAMILIES, FEATURES, validateRecords, selectGraph, assignLayers, reduceCrossings, countCrossings, buildTreeLayout, buildFeatureLayout, buildReadableTreeLayout, buildSummaryLayout, featureValue, edgePath, NODE_GAP, ROUTE_GAP, ROUTE_TO_NODE_GAP } from '../layout.js';

const records = readFileSync(new URL('../music_genres_taxonomy.jsonl', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const selectedRecords = records.filter(row => FAMILIES.some(f => f.id === row.root_genre_id));

test('all 25 source families are available and retain every real relationship', () => {
  assert.equal(validateRecords(records).size, 1658);
  const roots = records.filter(row => row.level === 0);
  assert.equal(FAMILIES.length, 25);
  assert.deepEqual(new Map(FAMILIES.map(f => [f.id, f.name])), new Map(roots.map(row => [row.genre_id, row.name])));
  const graph = selectGraph(records, { variants: 'all' });
  assert.equal(graph.nodes.length, 1658);
  assert.equal(graph.edges.length, 1633);
  assert.equal(graph.nodes.filter(n => n.level === 1).length, 342);
  const original = new Map(records.map(row => [row.genre_id, row]));
  for (const edge of graph.edges) assert.equal(original.get(edge.target).parent_genre_id, edge.source);
});

test('filtering preserves ancestors, retains direct subgenres, and handles empty selections', () => {
  assert.equal(selectGraph(records, { variants: 'subgenres' }).nodes.length, 367);
  assert.equal(selectGraph(records, { variants: 'tagged' }).nodes.length, 955);
  const search = selectGraph(records, { query: 'French House' });
  assert.equal(search.matchedIds.size, 1);
  assert.deepEqual(search.nodes.map(n => n.name).sort(), ['Electronic', 'French House', 'House']);
  assert.equal(search.edges.length, 2);
  const focused = selectGraph(records, { variants: 'all', focusId: 'electronic__house' });
  assert(focused.nodes.every(n => n.id === 'electronic' || n.id === 'electronic__house' || n.parent_genre_id === 'electronic__house'));
  assert.equal(selectGraph(records, { families: [] }).nodes.length, 0);
  assert.equal(selectGraph(records, { query: 'a genre that does not exist' }).nodes.length, 0);
});

test('longest-path layers handle multiple parents and normalize edges spanning layers', () => {
  const graph = { nodes: ['a', 'b', 'c', 'd'].map(id => ({ id })), edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'a', target: 'c' }, { source: 'c', target: 'd' }] };
  const layered = assignLayers(graph);
  assert.equal(layered.byId.get('d').layer, 3);
  assert.equal(layered.nodes.filter(n => n.dummy).length, 1);
  for (const edge of layered.segments) assert.equal(layered.byId.get(edge.target).layer - layered.byId.get(edge.source).layer, 1);
  assert.deepEqual(layered.routes.find(e => e.source === 'a' && e.target === 'c').route.filter(id => !id.startsWith('__dummy')), ['a', 'c']);
  assert.throws(() => assignLayers({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }] }), /acyclic/);
});

test('long edges from one parent share routing points, which take only a narrow lane', () => {
  // r -> m -> {x, y, z}; r also links directly to x, y and z (each skipping layer 1).
  const ids = ['r', 'm', 'x', 'y', 'z', 'q'];
  const edges = [{ source: 'r', target: 'm' }, { source: 'r', target: 'q' }, ...['x', 'y', 'z'].flatMap(id => [{ source: 'm', target: id }, { source: 'r', target: id }])];
  const layered = assignLayers({ nodes: ids.map(id => ({ id })), edges });
  const dummies = layered.nodes.filter(n => n.dummy);
  assert.equal(dummies.length, 1, 'three skipped-layer edges from r share one routing point');
  for (const id of ['x', 'y', 'z']) assert.deepEqual(layered.routes.find(e => e.source === 'r' && e.target === id).route, ['r', dummies[0].id, id]);
  assert.equal(new Set(layered.segments.map(s => `${s.source}>${s.target}`)).size, layered.segments.length, 'segments are not duplicated');
  const tree = buildTreeLayout({ nodes: ids.map(id => ({ id })), edges });
  const layer1 = tree.layers[1].map(id => tree.byId.get(id).y);
  const span = Math.max(...layer1) - Math.min(...layer1);
  // Layer 1 holds two genres (m, q) and one routing point: one label gap plus one narrow lane.
  assert(Math.abs(span - (NODE_GAP + ROUTE_TO_NODE_GAP)) < 1e-6, `routing point adds only a narrow lane (span ${span})`);
  assert(ROUTE_GAP < ROUTE_TO_NODE_GAP && ROUTE_TO_NODE_GAP < NODE_GAP);
});

test('barycenter sweeps remove a deliberately crossed pair and never worsen source ordering', () => {
  const graph = { nodes: ['a', 'b', 'c', 'd'].map(id => ({ id })), edges: [{ source: 'a', target: 'd' }, { source: 'b', target: 'c' }] };
  const result = reduceCrossings(assignLayers(graph));
  assert.equal(result.beforeCrossings, 1);
  assert.equal(result.afterCrossings, 0);
  assert.equal(countCrossings(result.layers, result.segments), 0);
  for (const variants of ['subgenres', 'tagged', 'all']) {
    const layout = buildTreeLayout(selectGraph(records, { variants }));
    assert(layout.afterCrossings <= layout.beforeCrossings);
    for (const layer of layout.layers) for (let i = 1; i < layer.length; i++) assert(layout.byId.get(layer[i]).y - layout.byId.get(layer[i - 1]).y >= 33.999);
    for (const edge of layout.edges) assert(layout.byId.get(edge.source).x < layout.byId.get(edge.target).x);
  }
});

test('decade parsing never invents dates, regions, or inherited convenience metadata', () => {
  assert.equal(featureValue({ era: '70s' }, 'year'), 1970);
  assert.equal(featureValue({ era: '2000s' }, 'year'), 2000);
  assert.equal(featureValue({ era: '' }, 'year'), null);
  assert.equal(featureValue({ name: 'French Hip Hop', region: '' }, 'region'), null);
  assert.equal(featureValue({ bpm_min: 0 }, 'bpm_min'), null);
  assert.equal(featureValue({ tags_mood: 'happy,sad' }, 'mood'), 'happy');
  assert.equal(selectedRecords.filter(n => n.region && n.era).length, 0);
});

test('every feature pair preserves data membership and produces finite, non-overlapping positions', () => {
  const graph = selectGraph(records);
  const features = Object.keys(FEATURES).filter(key => key !== 'order');
  for (const x of features) for (const y of features) {
    const layout = buildFeatureLayout(graph, x, y);
    const occupied = new Set();
    assert.equal(layout.nodes.length, graph.nodes.length);
    for (const node of layout.nodes) {
      assert(Number.isFinite(node.x) && Number.isFinite(node.y));
      assert(node.x > 0 && node.x < layout.width && node.y > 0 && node.y < layout.height);
      assert.equal(node.xValue, featureValue(node, x));
      assert.equal(node.yValue, featureValue(node, y));
      const bx = layout.bandsX.find(b => b.value === node.xValue), by = layout.bandsY.find(b => b.value === node.yValue);
      assert(node.x >= bx.start && node.x <= bx.start + bx.size);
      assert(node.y >= by.start && node.y <= by.start + by.size);
      const coordinate = `${node.x},${node.y}`;
      assert(!occupied.has(coordinate), `Duplicate position in ${x} × ${y}`);
      occupied.add(coordinate);
    }
  }
});

test('empty graphs and expanded labels remain valid', () => {
  for (const layout of [buildTreeLayout(selectGraph(records, { families: [] })), buildFeatureLayout(selectGraph(records, { families: [] }), 'year', 'region')]) {
    assert.equal(layout.nodes.length, 0);
    assert(Number.isFinite(layout.width) && Number.isFinite(layout.height));
  }
  const graph = selectGraph(records, { variants: 'all' });
  const layout = buildFeatureLayout(graph, 'year', 'region', { allLabels: true });
  assert.equal(layout.nodes.length, 1658);
  for (const edge of layout.edges) assert(!edgePath(layout.byId.get(edge.source), layout.byId.get(edge.target)).includes('NaN'));
});

test('schema validation detects duplicate records and dangling parent references', () => {
  assert.throws(() => validateRecords([records[0], records[0]]), /Duplicate/);
  assert.throws(() => validateRecords([{ ...records[0], parent_genre_id: 'missing' }]), /Missing parent/);
});

test('the readable overview wraps all 25 families and keeps 342 subgenres at fixed spacing', () => {
  const graph = selectGraph(records, { variants: 'subgenres' });
  const layout = buildReadableTreeLayout(graph, 1300);
  assert.equal(layout.nodes.length, 367);
  assert.equal(layout.panels.length, 25);
  assert.equal(layout.nodes.filter(n => n.level === 1).length, 342);
  assert.equal(new Set(layout.panels.map(panel => panel.top)).size, 9);
  for (const [index, panel] of layout.panels.entries()) {
    const nodes = layout.nodes.filter(n => n.panelIndex === index);
    assert(nodes.every(n => n.root_genre_id === panel.id));
    assert(nodes.every(n => n.x > panel.start && n.x < panel.start + panel.size && n.y >= panel.top + 100 && n.y < panel.top + panel.height));
    for (const layer of [0, 1]) {
      const ordered = nodes.filter(n => n.layer === layer).sort((a, b) => a.y - b.y);
      for (let i = 1; i < ordered.length; i++) assert(ordered[i].y - ordered[i - 1].y >= 27.8);
    }
  }
  for (let i = 0; i < layout.panels.length; i++) for (let j = i + 1; j < layout.panels.length; j++) {
    const a = layout.panels[i], b = layout.panels[j];
    assert(!(a.start < b.start + b.size && a.start + a.size > b.start && a.top < b.top + b.height && a.top + a.height > b.top), 'Family panels overlap');
  }
  assert(layout.afterCrossings <= layout.beforeCrossings);
});

test('grouped feature cells account for every record exactly once without inventing joint tags', () => {
  const graph = selectGraph(records);
  const layout = buildSummaryLayout(graph, 'year', 'region');
  assert.equal(layout.cells.length, 27);
  assert.equal(layout.cells.reduce((sum, cell) => sum + cell.nodes.length, 0), 955);
  assert.equal(new Set(layout.cells.flatMap(cell => cell.nodes.map(n => n.id))).size, 955);
  assert(layout.cells.every(cell => cell.xValue === null || cell.yValue === null));
  for (const cell of layout.cells) for (const node of cell.nodes) {
    assert.equal(featureValue(node, 'year'), cell.xValue);
    assert.equal(featureValue(node, 'region'), cell.yValue);
  }
  assert.equal(buildSummaryLayout(selectGraph(records, { families: [] }), 'year', 'region').cells.length, 0);
});

test('every main genre can be selected independently with all its source descendants', () => {
  for (const family of FAMILIES) {
    const graph = selectGraph(records, { families: [family.id], variants: 'all' });
    const expected = records.filter(row => row.root_genre_id === family.id);
    assert.deepEqual(new Set(graph.nodes.map(node => node.id)), new Set(expected.map(row => row.genre_id)));
    assert.equal(buildReadableTreeLayout(graph).panels[0].id, family.id);
    const summary = buildSummaryLayout(graph, 'year', 'region');
    assert.equal(summary.cells.reduce((sum, cell) => sum + cell.nodes.length, 0), expected.length);
  }
});

test('layer placement keeps order and gaps, and moves nodes both ways towards their targets', async () => {
  const { placeLayer } = await import('../layout.js');
  // Unconstrained targets are met exactly.
  assert.deepEqual(placeLayer([0, 100, 300], [34, 34]), [0, 100, 300]);
  // Two nodes wanting the same spot share it symmetrically instead of one being pushed away.
  assert.deepEqual(placeLayer([50, 50], [34]), [33, 67]);
  // Order and minimum gaps always hold.
  const placed = placeLayer([500, 10, 300, 20, 20], [34, 4, 14, 34]);
  [34, 4, 14, 34].forEach((gap, i) => assert(placed[i + 1] - placed[i] >= gap - 1e-9));
});

test('a parent with many subgenres stays close to its siblings', () => {
  // r has two leaf children a, b and a third child w with 12 subgenres of its own.
  const ids = ['r', 'a', 'b', 'w', ...Array.from({ length: 12 }, (_, i) => `w${i}`)];
  const edges = [{ source: 'r', target: 'a' }, { source: 'r', target: 'b' }, { source: 'r', target: 'w' }, ...ids.slice(4).map(id => ({ source: 'w', target: id }))];
  const tree = buildTreeLayout({ nodes: ids.map(id => ({ id })), edges });
  const ys = tree.layers[1].map(id => tree.byId.get(id).y).sort((p, q) => p - q);
  for (let i = 1; i < ys.length; i++) assert(ys[i] - ys[i - 1] < NODE_GAP * 3, `siblings stay near each other (gap ${ys[i] - ys[i - 1]})`);
});
