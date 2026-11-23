// Sugiyama layered layout: 1) assign layers, 2) reduce crossings, 3) place coordinates.
// Input: { nodes: [{ id, name, ... }], edges: [{ source, target, ... }] } (acyclic).
// Output keeps node and edge fields and adds layers, routes and x/y coordinates.

// STEP 1. Topological longest-path layering. Normalize long edges with dummy nodes.
export function assignLayers(graph) {
  const nodes = graph.nodes.map(node => ({ ...node, layer: 0 }));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const incoming = new Map(nodes.map(node => [node.id, 0]));
  const outgoing = new Map(nodes.map(node => [node.id, []]));
  for (const edge of graph.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) throw new Error('An edge references an unknown node.');
    incoming.set(edge.target, incoming.get(edge.target) + 1);
    outgoing.get(edge.source).push(edge.target);
  }
  const queue = nodes.filter(node => incoming.get(node.id) === 0).map(node => node.id);
  for (let i = 0; i < queue.length; i++) {
    const source = byId.get(queue[i]);
    for (const target of outgoing.get(source.id)) {
      byId.get(target).layer = Math.max(byId.get(target).layer, source.layer + 1);
      incoming.set(target, incoming.get(target) - 1);
      if (incoming.get(target) === 0) queue.push(target);
    }
  }
  if (queue.length !== nodes.length) throw new Error('Sugiyama layering requires an acyclic graph.');
  // Routing points are layout scaffolding, not genres. Long edges leaving the same
  // parent share one routing point per layer, so they travel as a single bundle
  // and split only near their targets.
  const segments = [], segmentKeys = new Set();
  const routes = [];
  const addSegment = (source, target) => {
    const key = `${source}\u0000${target}`;
    if (!segmentKeys.has(key)) { segmentKeys.add(key); segments.push({ source, target }); }
  };
  for (const edge of graph.edges) {
    let previous = edge.source;
    const route = [edge.source];
    for (let rank = byId.get(edge.source).layer + 1; rank < byId.get(edge.target).layer; rank++) {
      const id = `__dummy_${edge.source}_${rank}`;
      if (!byId.has(id)) {
        const dummy = { id, layer: rank, dummy: true };
        nodes.push(dummy);
        byId.set(id, dummy);
      }
      addSegment(previous, id);
      previous = id;
      route.push(id);
    }
    addSegment(previous, edge.target);
    routes.push({ ...edge, route: [...route, edge.target] });
  }
  const layers = [];
  for (const node of nodes) (layers[node.layer] ||= []).push(node.id);
  return { ...graph, nodes, byId, layers, segments, routes };
}

export function countCrossings(layers, edges) {
  const position = new Map();
  const rank = new Map();
  layers.forEach((layer, r) => layer.forEach((id, i) => { position.set(id, i); rank.set(id, r); }));
  const groups = new Map();
  for (const edge of edges) {
    const r = rank.get(edge.source);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(edge);
  }
  let crossings = 0;
  for (const group of groups.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
    const a = group[i], b = group[j];
    if ((position.get(a.source) - position.get(b.source)) * (position.get(a.target) - position.get(b.target)) < 0) crossings++;
  }
  return crossings;
}

// STEP 2. Alternate downward/upward barycenter sweeps. Retain the best ordering.
export function reduceCrossings(layered, sweeps = 12) {
  let layers = layered.layers.map(layer => [...layer]);
  const beforeCrossings = countCrossings(layers, layered.segments);
  let best = layers.map(layer => [...layer]);
  let bestCount = beforeCrossings;
  const parents = new Map(layered.nodes.map(node => [node.id, []]));
  const children = new Map(layered.nodes.map(node => [node.id, []]));
  for (const edge of layered.segments) { parents.get(edge.target).push(edge.source); children.get(edge.source).push(edge.target); }
  for (let sweep = 0; sweep < sweeps; sweep++) {
    const down = sweep % 2 === 0;
    const positions = new Map();
    layers.forEach(layer => layer.forEach((id, i) => positions.set(id, i)));
    for (let r = down ? 1 : layers.length - 2; down ? r < layers.length : r >= 0; r += down ? 1 : -1) {
      const old = new Map(layers[r].map((id, i) => [id, i]));
      const neighbors = down ? parents : children;
      const barycenter = id => {
        const adjacent = neighbors.get(id);
        return adjacent.length ? adjacent.reduce((sum, n) => sum + positions.get(n), 0) / adjacent.length : old.get(id);
      };
      layers[r].sort((a, b) => barycenter(a) - barycenter(b) || old.get(a) - old.get(b));
      layers[r].forEach((id, i) => positions.set(id, i));
    }
    const crossings = countCrossings(layers, layered.segments);
    if (crossings < bestCount) { bestCount = crossings; best = layers.map(layer => [...layer]); }
    if (bestCount === 0) break;
  }
  const order = new Map();
  best.forEach(layer => layer.forEach((id, i) => order.set(id, i)));
  return { ...layered, layers: best, order, beforeCrossings, afterCrossings: bestCount, parents, children };
}

export function optimizeGraph(graph) { return reduceCrossings(assignLayers(graph)); }

// Cross-axis spacing. Genres need room for a label; routing points only need room
// for a line, so a bundle of long edges costs a few pixels instead of a label slot.
export const NODE_GAP = 34, ROUTE_GAP = 4, ROUTE_TO_NODE_GAP = 14;
export const gapBetween = (a, b) => a?.dummy && b?.dummy ? ROUTE_GAP : a?.dummy || b?.dummy ? ROUTE_TO_NODE_GAP : NODE_GAP;

// Place one layer as close as possible to the desired positions while keeping its order
// and minimum gaps: minimise Σ w·(x − desired)² subject to x[i+1] ≥ x[i] + gap[i].
// Subtracting the cumulative gaps turns this into isotonic regression, solved exactly
// by pool-adjacent-violators. Nodes can move both ways, so no one-sided gaps build up.
export function placeLayer(desired, gaps, weights = desired.map(() => 1)) {
  const offsets = [0];
  for (let i = 1; i < desired.length; i++) offsets.push(offsets[i - 1] + gaps[i - 1]);
  const blocks = [];
  desired.forEach((d, i) => {
    blocks.push({ value: d - offsets[i], weight: weights[i], count: 1 });
    while (blocks.length > 1 && blocks.at(-2).value > blocks.at(-1).value) {
      const b = blocks.pop(), a = blocks.at(-1), weight = a.weight + b.weight;
      a.value = (a.value * a.weight + b.value * b.weight) / weight; a.weight = weight; a.count += b.count;
    }
  });
  const result = [];
  for (const block of blocks) for (let k = 0; k < block.count; k++) result.push(block.value + offsets[result.length]);
  return result;
}

// STEP 3. Keep each layer's order and minimum gaps. Start compact, then sweep down and
// up, moving every node towards the mean of all its neighbours (parents and children).
// This approximately minimises total edge length, so a parent with many subgenres no
// longer drags itself, or its siblings, far away from the rest of its layer.
export function placeCoordinates(graph, { sweeps = 8 } = {}) {
  const optimized = optimizeGraph(graph);
  if (!optimized.nodes.length) return { ...optimized, nodes: [], byId: new Map() };
  const positions = new Map();
  const gapsOf = layer => layer.slice(1).map((id, i) => gapBetween(optimized.byId.get(layer[i]), optimized.byId.get(id)));
  for (const layer of optimized.layers) {
    const placed = placeLayer(layer.map(() => 0), gapsOf(layer));
    const middle = placed.length ? (placed[0] + placed.at(-1)) / 2 : 0;
    layer.forEach((id, i) => positions.set(id, placed[i] - middle));
  }
  const neighbors = id => [...optimized.parents.get(id), ...optimized.children.get(id)];
  const sweep = r => {
    const layer = optimized.layers[r];
    const desired = layer.map(id => {
      const adjacent = neighbors(id);
      return adjacent.length ? adjacent.reduce((sum, n) => sum + positions.get(n), 0) / adjacent.length : positions.get(id);
    });
    // Routing points pull harder so long edges stay straight; unconnected nodes barely resist.
    const weights = layer.map(id => (neighbors(id).length ? 1 : 0.25) * (optimized.byId.get(id).dummy ? 2 : 1));
    placeLayer(desired, gapsOf(layer), weights).forEach((x, i) => positions.set(layer[i], x));
  };
  for (let s = 0; s < sweeps; s++) {
    for (let r = 0; r < optimized.layers.length; r++) sweep(r);
    for (let r = optimized.layers.length - 1; r >= 0; r--) sweep(r);
  }
  const min = Math.min(...positions.values());
  const nodes = optimized.nodes.map(node => ({ ...node, x: 170 + node.layer * 480, y: positions.get(node.id) - min + 120 }));
  return { ...optimized, nodes, byId: new Map(nodes.map(node => [node.id, node])) };
}

// Final drawing coordinates. Shared genres appear once and every parent has a route.
// The same normalized graph supports the reference's top-to-bottom orientation
// and a horizontal orientation with unrotated names.
export function layoutSugiyama(graph, { direction = 'down' } = {}) {
  const tree = placeCoordinates(graph);
  const vertical = direction === 'down';
  const dense = vertical && tree.layers.some(layer => layer.length > 8);
  const crossSpacing = dense ? 1.4 : vertical ? 6.5 : 1.15;
  const rankPositions = [vertical ? 190 : 90];
  for (let rank = 1; rank < tree.layers.length; rank++) {
    const previous = tree.layers[rank - 1].map(id => tree.byId.get(id));
    const labelWidth = Math.max(80, ...previous.map(node => (node.name || '').length * 8.5 + 38));
    rankPositions.push(rankPositions[rank - 1] + (vertical ? 340 : labelWidth + 150));
  }
  const nodes = tree.nodes.map(node => {
    const cross = 170 + (node.y - 120) * crossSpacing;
    return { ...node, x: vertical ? cross : rankPositions[node.layer], y: vertical ? rankPositions[node.layer] : cross };
  });
  const maxLabel = Math.max(100, ...nodes.filter(n => !n.dummy).map(n => n.name.length * 8.5));
  return { ...tree, nodes, byId: new Map(nodes.map(node => [node.id, node])), direction, dense, rankPositions,
    width: Math.max(700, ...nodes.map(node => node.x + (vertical ? dense ? maxLabel * .75 : 130 : maxLabel) + 70)),
    height: Math.max(490, ...nodes.map(node => node.y + (vertical ? 160 : 70))) };
}
