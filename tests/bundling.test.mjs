import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutBundling, straighten, basisPath, SLOT } from '../bundling.js';
import { selectGraph } from '../graph.js';
import { realModel, fixture } from './helpers.mjs';

const model = realModel();
const named = name => model.genres.find(g => g.mbName === name);

test('every shown genre sits on the circle, and each branch occupies one continuous arc', () => {
  const graph = selectGraph(model);
  const layout = layoutBundling(graph, { model });
  assert.equal(layout.nodes.length, graph.nodes.length);
  for (const n of layout.nodes) assert(Math.abs(Math.hypot(n.x - layout.center.x, n.y - layout.center.y) - layout.radius) < 1e-6);
  assert(layout.radius >= graph.nodes.length * SLOT / (2 * Math.PI) - 1e-6, 'enough circumference for one label per slot');
  // Pre-order: a genre's descendants follow it directly.
  const position = new Map(layout.order.map((id, i) => [id, i]));
  const electronic = named('electronic').id, descendants = layout.order.filter(id => { for (let a = id; a; a = layout.parentOf.get(a)) if (a === electronic) return true; return false; });
  const span = descendants.map(id => position.get(id));
  assert.equal(Math.max(...span) - Math.min(...span) + 1, descendants.length);
  assert.equal(Math.min(...span), position.get(electronic));
});

test('cross-links are fusions, influences and extra subgenre parents, never the tree itself', () => {
  const graph = selectGraph(model);
  const layout = layoutBundling(graph, { model });
  const shown = new Set(graph.nodes.map(g => g.id));
  const influences = graph.nodes.reduce((n, g) => n + g.influencedBy.filter(id => shown.has(id)).length, 0);
  assert.equal(layout.edges.filter(e => e.kind === 'influence').length, influences);
  assert.equal(layout.edges.filter(e => e.kind === 'fusion').length, graph.edges.filter(e => e.kind === 'fusion').length);
  for (const e of layout.edges.filter(e => e.kind === 'subgenre')) assert.notEqual(layout.parentOf.get(e.target), e.source);
  assert.equal(layoutBundling(graph, { model, influences: false }).edges.filter(e => e.kind === 'influence').length, 0);
  const shoegaze = named('shoegaze').id, dreamPop = named('dream pop').id;
  assert(layout.edges.some(e => e.kind === 'influence' && e.source === dreamPop && e.target === shoegaze));
});

test('control points follow the tree through the lowest common ancestor', () => {
  // a > b > c and a > d; c influenced by d: path c, b, a, d (endpoints on the circle).
  const f = fixture(['a', 'b', 'c', 'd'], [['b', 'subgenre_of', 'a'], ['c', 'subgenre_of', 'b'], ['d', 'subgenre_of', 'a'], ['c', 'influenced_by', 'd']]);
  const m = f.model(), layout = layoutBundling(selectGraph(m), { model: m, beta: 1 });
  const edge = layout.edges.find(e => e.kind === 'influence');
  assert.equal(edge.points.length, 4);
  assert.deepEqual([edge.points[0], edge.points[3]].map(p => [p.x, p.y]), [layout.byId.get(f.id('d')), layout.byId.get(f.id('c'))].map(n => [n.x, n.y]));
  // Genres in different top-level branches route through the centre.
  const g = fixture(['a', 'b', 'x', 'y'], [['b', 'subgenre_of', 'a'], ['y', 'subgenre_of', 'x'], ['y', 'influenced_by', 'b']]);
  const m2 = g.model(), l2 = layoutBundling(selectGraph(m2), { model: m2, beta: 1 });
  assert(l2.edges[0].points.some(p => p.x === l2.center.x && p.y === l2.center.y));
});

test('bundling strength straightens control points and the spline is a valid path', () => {
  const pts = [{ x: 0, y: 0 }, { x: 5, y: 10 }, { x: 10, y: 0 }];
  assert.deepEqual(straighten(pts, 0), [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }]);
  assert.deepEqual(straighten(pts, 1), pts);
  const d = basisPath(pts);
  assert.match(d, /^M0,0L.*C.*L10,0$/);
  assert.equal(basisPath([{ x: 0, y: 0 }, { x: 3, y: 4 }]), 'M0,0L3,4');
});
