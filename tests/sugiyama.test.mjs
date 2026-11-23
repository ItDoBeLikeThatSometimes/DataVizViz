import test from 'node:test';
import assert from 'node:assert/strict';
import { assignLayers, reduceCrossings, placeCoordinates, placeLayer, layoutSugiyama, NODE_GAP, ROUTE_GAP, ROUTE_TO_NODE_GAP } from '../sugiyama.js';
import { selectGraph } from '../graph.js';
import { realModel } from './helpers.mjs';

const nodes = ids => ids.map(id => ({ id, name: id }));

test('longest-path layers handle multiple parents and normalise edges spanning layers', () => {
  const graph = { nodes: nodes(['a', 'b', 'c', 'd']), edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'a', target: 'c' }, { source: 'c', target: 'd' }] };
  const layered = assignLayers(graph);
  assert.equal(layered.byId.get('d').layer, 3);
  assert.equal(layered.nodes.filter(n => n.dummy).length, 1);
  for (const edge of layered.segments) assert.equal(layered.byId.get(edge.target).layer - layered.byId.get(edge.source).layer, 1);
  assert.throws(() => assignLayers({ nodes: nodes(['a', 'b']), edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }] }), /acyclic/);
});

test('long edges from one parent share routing points, which take only a narrow lane', () => {
  const ids = ['r', 'm', 'x', 'y', 'z', 'q'];
  const edges = [{ source: 'r', target: 'm' }, { source: 'r', target: 'q' }, ...['x', 'y', 'z'].flatMap(id => [{ source: 'm', target: id }, { source: 'r', target: id }])];
  const layered = assignLayers({ nodes: nodes(ids), edges });
  const dummies = layered.nodes.filter(n => n.dummy);
  assert.equal(dummies.length, 1);
  for (const id of ['x', 'y', 'z']) assert.deepEqual(layered.routes.find(e => e.source === 'r' && e.target === id).route, ['r', dummies[0].id, id]);
  const placed = placeCoordinates({ nodes: nodes(ids), edges });
  const ys = placed.layers[1].map(id => placed.byId.get(id).y);
  assert(Math.abs(Math.max(...ys) - Math.min(...ys) - (NODE_GAP + ROUTE_TO_NODE_GAP)) < 1e-6);
  assert(ROUTE_GAP < ROUTE_TO_NODE_GAP && ROUTE_TO_NODE_GAP < NODE_GAP);
});

test('barycenter sweeps remove a deliberately crossed pair', () => {
  const result = reduceCrossings(assignLayers({ nodes: nodes(['a', 'b', 'c', 'd']), edges: [{ source: 'a', target: 'd' }, { source: 'b', target: 'c' }] }));
  assert.equal(result.beforeCrossings, 1);
  assert.equal(result.afterCrossings, 0);
});

test('layer placement keeps order and gaps, and moves nodes both ways towards their targets', () => {
  assert.deepEqual(placeLayer([0, 100, 300], [34, 34]), [0, 100, 300]);
  assert.deepEqual(placeLayer([50, 50], [34]), [33, 67]);
  const placed = placeLayer([500, 10, 300, 20, 20], [34, 4, 14, 34]);
  [34, 4, 14, 34].forEach((gap, i) => assert(placed[i + 1] - placed[i] >= gap - 1e-9));
});

test('a parent with many subgenres stays close to its siblings', () => {
  const ids = ['r', 'a', 'b', 'w', ...Array.from({ length: 12 }, (_, i) => `w${i}`)];
  const edges = [{ source: 'r', target: 'a' }, { source: 'r', target: 'b' }, { source: 'r', target: 'w' }, ...ids.slice(4).map(id => ({ source: 'w', target: id }))];
  const placed = placeCoordinates({ nodes: nodes(ids), edges });
  const ys = placed.layers[1].map(id => placed.byId.get(id).y).sort((p, q) => p - q);
  for (let i = 1; i < ys.length; i++) assert(ys[i] - ys[i - 1] < NODE_GAP * 3);
});

test('the full MusicBrainz layout respects layers, gaps and routes in both directions', () => {
  const graph = selectGraph(realModel());
  for (const direction of ['down', 'right']) {
    const layout = layoutSugiyama(graph, { direction });
    const cross = direction === 'down' ? 'x' : 'y', along = direction === 'down' ? 'y' : 'x';
    assert.equal(layout.nodes.filter(n => !n.dummy).length, graph.nodes.length);
    assert.equal(layout.routes.length, graph.edges.length);
    assert(layout.afterCrossings <= layout.beforeCrossings);
    for (const node of layout.nodes) assert(Number.isFinite(node.x) && Number.isFinite(node.y) && node.x <= layout.width && node.y <= layout.height);
    for (const s of layout.segments) assert.equal(layout.byId.get(s.target).layer - layout.byId.get(s.source).layer, 1);
    for (const r of layout.routes) assert(layout.byId.get(r.source)[along] < layout.byId.get(r.target)[along]);
    for (const layer of layout.layers) {
      const placed = layer.map(id => layout.byId.get(id));
      for (let i = 1; i < placed.length; i++) assert(placed[i][cross] > placed[i - 1][cross], 'layer order is kept');
    }
  }
});
