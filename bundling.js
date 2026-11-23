// Hierarchical edge bundling (Holten 2006) for the genre model.
// Hierarchy: the subgenre tree (each genre's first subgenre parent; top-level genres hang
// from a virtual centre). Every shown genre gets one slot on a circle in tree order, so a
// branch forms one continuous arc. Cross-links (fusion, influence, and any extra subgenre
// parents) are drawn as B-splines whose control points follow the tree path
// source → lowest common ancestor → target; beta straightens them (0 = straight line).
import { NO_PARENT_FAMILY } from './genres.js';

export const SLOT = 12;          // px of circumference per genre
const GROUP_GAP = 2;              // empty slots between top-level branches
const LABEL_ROOM = 190;           // px reserved outside the circle for labels and family arcs

/**
 * @param graph  { nodes, edges } from selectGraph (all ancestors of shown genres are included)
 * @param model  genre model (for influences and family order)
 * @param beta   bundling strength 0..1
 * @param influences include influence links
 */
export function layoutBundling(graph, { model, beta = 0.85, influences = true } = {}) {
  const shown = new Set(graph.nodes.map(g => g.id));
  // Primary parent: the first subgenre parent that is shown.
  const parentOf = new Map(graph.nodes.map(g => [g.id, g.subgenreOf.find(p => shown.has(p)) || null]));
  const kids = new Map(graph.nodes.map(g => [g.id, []]));
  for (const [id, p] of parentOf) if (p) kids.get(p).push(id);
  const byName = (a, b) => model.byId.get(a).name.localeCompare(model.byId.get(b).name);
  for (const list of kids.values()) list.sort(byName);

  // Top-level branches in family order (largest first); fusion-only genres last.
  const familyRank = new Map(model.families.map((f, i) => [f.id, i]));
  const tops = graph.nodes.filter(g => !parentOf.get(g.id)).map(g => g.id)
    .sort((a, b) => rankOf(a) - rankOf(b) || byName(a, b));
  function rankOf(id) { const g = model.byId.get(id); return g.family === NO_PARENT_FAMILY ? Infinity : familyRank.get(g.family) ?? Infinity; }

  // Pre-order slots, depth and subtree span.
  const slot = new Map(), depth = new Map(), last = new Map(), order = [];
  let next = 0, maxDepth = 1, previousGroup = null;
  const visit = (id, d) => {
    slot.set(id, next++); depth.set(id, d); order.push(id); maxDepth = Math.max(maxDepth, d);
    for (const k of kids.get(id)) visit(k, d + 1);
    last.set(id, next - 1);
  };
  for (const id of tops) {
    const group = model.byId.get(id).family === NO_PARENT_FAMILY ? NO_PARENT_FAMILY : id;
    if (previousGroup !== null && group !== previousGroup) next += GROUP_GAP;
    if (previousGroup !== group || group !== NO_PARENT_FAMILY) previousGroup = group;
    visit(id, 1);
  }
  const total = Math.max(next + GROUP_GAP, 1);
  const R = Math.max(240, total * SLOT / (2 * Math.PI));
  const cx = R + LABEL_ROOM, cy = R + LABEL_ROOM;
  const angleOf = s => (s / total) * 2 * Math.PI - Math.PI / 2;   // start at 12 o'clock
  const point = (angle, r) => ({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });

  // Outer point: the genre's label position. Inner point: its place as a hierarchy node,
  // at a radius proportional to depth and the angular centre of its branch.
  const nodes = graph.nodes.map(g => {
    const angle = angleOf(slot.get(g.id));
    return { ...g, angle, depth: depth.get(g.id), ...point(angle, R) };
  });
  const byId = new Map(nodes.map(n => [n.id, n]));
  const inner = id => point((angleOf(slot.get(id)) + angleOf(last.get(id))) / 2, R * depth.get(id) / (maxDepth + 1));
  const centre = { x: cx, y: cy };
  const ancestors = id => { const chain = []; for (let a = parentOf.get(id); a; a = parentOf.get(a)) chain.push(a); return chain; };

  const controlPoints = (source, target) => {
    const up = [source, ...ancestors(source)], down = [target, ...ancestors(target)];
    const common = up.find(a => down.includes(a));          // lowest common ancestor, if any
    const pathUp = common ? up.slice(0, up.indexOf(common) + 1) : up;
    const pathDown = common ? down.slice(0, down.indexOf(common)).reverse() : down.slice().reverse();
    const ids = [...pathUp, ...pathDown];
    const pts = ids.map((id, i) => i === 0 || i === ids.length - 1 ? byId.get(id) : inner(id));
    if (!common) pts.splice(pathUp.length, 0, centre);      // different top-level branches meet at the centre
    return straighten(pts.map(p => ({ x: p.x, y: p.y })), beta);
  };

  // Cross-links among shown genres. Primary subgenre links are the hierarchy itself.
  const edges = [], seen = new Set();
  const add = (source, target, kind) => {
    const key = `${source}>${target}>${kind}`;
    if (source === target || !shown.has(source) || !shown.has(target) || seen.has(key)) return;
    seen.add(key);
    edges.push({ source, target, kind, points: controlPoints(source, target) });
  };
  for (const e of graph.edges) if (!(e.kind === 'subgenre' && parentOf.get(e.target) === e.source)) add(e.source, e.target, e.kind);
  if (influences) for (const g of graph.nodes) for (const inf of g.influencedBy) add(inf, g.id, 'influence');

  // One arc per top-level branch, for the outer family ring.
  const arcs = tops.filter(id => model.byId.get(id).family !== NO_PARENT_FAMILY).map(id => ({
    id, name: model.byId.get(id).name, start: angleOf(slot.get(id) - 0.4), end: angleOf(last.get(id) + 0.4), size: last.get(id) - slot.get(id) + 1,
  }));
  const fusionSlots = tops.filter(id => model.byId.get(id).family === NO_PARENT_FAMILY).map(id => slot.get(id));
  if (fusionSlots.length) arcs.push({ id: NO_PARENT_FAMILY, name: 'no subgenre parent', start: angleOf(Math.min(...fusionSlots) - 0.4), end: angleOf(Math.max(...fusionSlots) + 0.4), size: fusionSlots.length });

  return { nodes, byId, edges, arcs, order, parentOf, center: centre, radius: R, width: 2 * cx, height: 2 * cy, beta };
}

/** Holten's bundling strength: pull control points towards the straight line between the ends. */
export function straighten(points, beta) {
  const n = points.length - 1, a = points[0], b = points[n];
  return points.map((p, i) => ({ x: beta * p.x + (1 - beta) * (a.x + (b.x - a.x) * i / n), y: beta * p.y + (1 - beta) * (a.y + (b.y - a.y) * i / n) }));
}

/** Uniform cubic B-spline through the control points as an SVG path (same as d3.curveBasis). */
export function basisPath(points) {
  if (points.length < 3) return `M${points[0].x},${points[0].y}L${points.at(-1).x},${points.at(-1).y}`;
  const f = v => Math.round(v * 10) / 10;
  let [p0, p1] = points, d = `M${f(p0.x)},${f(p0.y)}L${f((5 * p0.x + p1.x) / 6)},${f((5 * p0.y + p1.y) / 6)}`;
  const curve = (a, b, c) => `C${f((2 * a.x + b.x) / 3)},${f((2 * a.y + b.y) / 3)} ${f((a.x + 2 * b.x) / 3)},${f((a.y + 2 * b.y) / 3)} ${f((a.x + 4 * b.x + c.x) / 6)},${f((a.y + 4 * b.y + c.y) / 6)}`;
  for (let i = 2; i < points.length; i++) { d += curve(p0, p1, points[i]); p0 = p1; p1 = points[i]; }
  d += curve(p0, p1, p1) + `L${f(p1.x)},${f(p1.y)}`;
  return d;
}
