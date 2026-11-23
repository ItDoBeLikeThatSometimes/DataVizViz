// No generated history: graph edges and feature values come directly from the JSONL.
export const FAMILIES = [
  { id: 'rock', name: 'Rock', color: '#edaa73' },
  { id: 'hip_hop', name: 'Hip Hop', color: '#ee8ca9' },
  { id: 'electronic', name: 'Electronic', color: '#73d0c3' },
  { id: 'pop', name: 'Pop', color: '#d8b4f8' },
  { id: 'rnb', name: 'R&B', color: '#d99dce' },
  { id: 'dance', name: 'Dance', color: '#94c8f3' },
  { id: 'jazz', name: 'Jazz', color: '#e1ca78' },
  { id: 'blues', name: 'Blues', color: '#7fb3df' },
  { id: 'country', name: 'Country', color: '#d6b48c' },
  { id: 'folk', name: 'Folk', color: '#bacb82' },
  { id: 'classical', name: 'Classical', color: '#c9c9ef' },
  { id: 'metal', name: 'Metal', color: '#c49c91' },
  { id: 'punk', name: 'Punk', color: '#ef9b98' },
  { id: 'reggae', name: 'Reggae', color: '#8fcf83' },
  { id: 'latin', name: 'Latin', color: '#f0bd75' },
  { id: 'soul_funk', name: 'Soul & Funk', color: '#d5a2b4' },
  { id: 'gospel', name: 'Gospel', color: '#d7d99a' },
  { id: 'world', name: 'World', color: '#8bc9b2' },
  { id: 'soundtrack', name: 'Soundtrack', color: '#b8b7e3' },
  { id: 'experimental', name: 'Experimental', color: '#d0a9df' },
  { id: 'ambient', name: 'Ambient', color: '#9acacd' },
  { id: 'singer_songwriter', name: 'Singer-Songwriter', color: '#c3b996' },
  { id: 'children', name: 'Children', color: '#e9beaa' },
  { id: 'comedy', name: 'Comedy', color: '#c4d79c' },
  { id: 'spoken_word', name: 'Spoken Word', color: '#c0c4b0' },
];

export const FEATURES = {
  year: { label: 'Year · decade tag', short: 'Year', caption: 'YEAR / DECADE TAG' },
  region: { label: 'Region', short: 'Region', caption: 'REGION TAG' },
  depth: { label: 'Hierarchy level', short: 'Hierarchy', caption: 'HIERARCHY LAYER' },
  family: { label: 'Main genre', short: 'Main genre', caption: 'MAIN GENRE' },
  bpm_min: { label: 'Min. tempo (BPM)', short: 'Min. BPM', caption: 'MINIMUM BPM / APPROXIMATE' },
  bpm_max: { label: 'Max. tempo (BPM)', short: 'Max. BPM', caption: 'MAXIMUM BPM / APPROXIMATE' },
  mood: { label: 'Mood · first tag', short: 'Mood', caption: 'FIRST LISTED MOOD TAG' },
  context: { label: 'Context · first tag', short: 'Context', caption: 'FIRST LISTED CONTEXT TAG' },
  order: { label: 'Sugiyama order', short: 'Layout order', caption: 'CROSSING-REDUCED ORDER' },
};

export function validateRecords(records) {
  if (!Array.isArray(records) || !records.length) throw new Error('The dataset is empty.');
  const byId = new Map();
  for (const row of records) {
    if (!row.genre_id || !row.name || !Number.isInteger(row.level) || row.level < 0) throw new Error('A genre record is missing required fields.');
    if (byId.has(row.genre_id)) throw new Error(`Duplicate genre ID: ${row.genre_id}`);
    byId.set(row.genre_id, row);
  }
  for (const row of records) {
    if (row.parent_genre_id && !byId.has(row.parent_genre_id)) throw new Error(`Missing parent for ${row.genre_id}`);
    if (!byId.has(row.root_genre_id)) throw new Error(`Missing root for ${row.genre_id}`);
  }
  return byId;
}

export function selectGraph(records, { families = FAMILIES.map(f => f.id), variants = 'tagged', query = '', focusId = '' } = {}) {
  const selected = new Set(families);
  const all = new Map(records.map(row => [row.genre_id, row]));
  const descendants = new Set();
  if (focusId) {
    descendants.add(focusId);
    const children = new Map();
    for (const row of records) {
      if (!children.has(row.parent_genre_id)) children.set(row.parent_genre_id, []);
      children.get(row.parent_genre_id).push(row.genre_id);
    }
    const queue = [focusId];
    for (let i = 0; i < queue.length; i++) for (const id of children.get(queue[i]) || []) { if (!descendants.has(id)) { descendants.add(id); queue.push(id); } }
  }
  const eligible = records.filter(row => selected.has(row.root_genre_id) &&
    (row.level <= 1 || variants === 'all' || (variants === 'tagged' && (row.region || row.era))) &&
    (!focusId || descendants.has(row.genre_id)));
  const q = query.trim().toLocaleLowerCase();
  const matches = eligible.filter(row => !q || [row.name, row.aliases, row.region, row.era].some(value => String(value || '').toLocaleLowerCase().includes(q)));
  const included = new Set(matches.map(row => row.genre_id));
  for (const row of matches) {
    let parent = row.parent_genre_id;
    const seen = new Set([row.genre_id]);
    while (parent) {
      if (seen.has(parent)) throw new Error('A cycle was found in the genre taxonomy.');
      seen.add(parent);
      included.add(parent);
      parent = all.get(parent)?.parent_genre_id;
    }
  }
  const nodes = records.filter(row => included.has(row.genre_id)).map(row => ({ ...row, id: row.genre_id }));
  const edges = nodes.filter(node => included.has(node.parent_genre_id)).map(node => ({ source: node.parent_genre_id, target: node.id }));
  return { nodes, edges, matchedIds: new Set(matches.map(row => row.genre_id)), query: q };
}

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
        const dummy = { id, layer: rank, dummy: true, root_genre_id: byId.get(edge.source).root_genre_id };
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
export function buildTreeLayout(graph, { sweeps = 8 } = {}) {
  const optimized = optimizeGraph(graph);
  if (!optimized.nodes.length) return { ...optimized, width: 1000, height: 600, mode: 'tree', bandsX: [], bandsY: [] };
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
  return { ...optimized, nodes, byId: new Map(nodes.map(node => [node.id, node])), width: Math.max(1100, optimized.layers.length * 480 + 80), height: Math.max(500, Math.max(...nodes.map(node => node.y)) + 90), mode: 'tree', bandsX: [], bandsY: [] };
}

// Draw each family as its own readable layered diagram. Coordinates are never
// compressed to fit the screen: longer trees use the chart's scroll area.
export function buildReadableTreeLayout(graph, availableWidth = 1200) {
  const families = FAMILIES.filter(f => graph.nodes.some(node => node.root_genre_id === f.id));
  const panels = [], nodes = [], routes = [], edges = [], segments = [];
  const layers = [], parents = new Map(), children = new Map();
  const columnCount = Math.min(3, Math.max(1, families.length));
  let offset = 0, top = 0, rowHeight = 0, widthTotal = 700, height = 420, beforeCrossings = 0, afterCrossings = 0;
  for (const family of families) {
    if (panels.length && panels.length % columnCount === 0) { top += rowHeight + 24; offset = 0; rowHeight = 0; }
    const familyNodes = graph.nodes.filter(node => node.root_genre_id === family.id);
    const ids = new Set(familyNodes.map(node => node.id));
    const tree = buildTreeLayout({ nodes: familyNodes, edges: graph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) });
    const tierCount = tree.layers.length;
    const labelWidths = tree.layers.map(layer => Math.max(0, ...layer.map(id => tree.byId.get(id).level === 0 ? 0 : (tree.byId.get(id).name || '').length * 8.2 + 24)));
    const tierPositions = [32];
    for (let rank = 1; rank < tierCount; rank++) tierPositions.push(tierPositions[rank - 1] + (rank === 1 ? 105 : labelWidths[rank - 1] + 65));
    const minWidth = Math.max(350, tierPositions.at(-1) + labelWidths.at(-1) + 60);
    const width = Math.max(minWidth, (availableWidth - 32) / columnCount);
    if (tierCount > 2) for (let rank = 1; rank < tierCount; rank++) tierPositions[rank] += (width - minWidth) * rank / (tierCount - 1);
    const panelHeight = Math.max(260, ...tree.nodes.map(node => 128 + (node.y - 120) * .82 + 56));
    for (const node of tree.nodes) nodes.push({ ...node, x: offset + tierPositions[node.layer], y: top + 128 + (node.y - 120) * .82, panelIndex: panels.length });
    panels.push({ ...family, start: offset, top, size: width, height: panelHeight, subgenreCount: familyNodes.filter(n => n.level === 1).length, variantCount: familyNodes.filter(n => n.level === 2).length });
    tree.layers.forEach((layer, rank) => (layers[rank] ||= []).push(...layer));
    for (const [id, value] of tree.parents) parents.set(id, value);
    for (const [id, value] of tree.children) children.set(id, value);
    routes.push(...tree.routes); edges.push(...tree.edges); segments.push(...tree.segments);
    beforeCrossings += tree.beforeCrossings; afterCrossings += tree.afterCrossings;
    rowHeight = Math.max(rowHeight, panelHeight);
    height = Math.max(height, top + panelHeight);
    offset += width;
    widthTotal = Math.max(widthTotal, offset + 24);
  }
  return { ...graph, nodes, byId: new Map(nodes.map(node => [node.id, node])), routes, edges, segments, layers, parents, children, beforeCrossings, afterCrossings, panels, width: widthTotal, height, mode: 'tree' };
}

// One global layered DAG: shared genres appear once, and every parent has a route.
// The same normalized graph supports the reference's top-to-bottom orientation
// and a horizontal orientation with unrotated names.
export function buildConnectedLayout(graph, { direction = 'down' } = {}) {
  const tree = buildTreeLayout(graph);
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
    height: Math.max(490, ...nodes.map(node => node.y + (vertical ? 160 : 70))), mode: 'connected', panels: [] };
}

// Aggregate records with identical feature pairs into one clearly labeled cell.
// A record still retains its exact metadata and can be inspected individually.
export function buildSummaryLayout(graph, xFeature, yFeature, availableWidth = 1200) {
  const optimized = optimizeGraph(graph);
  const realNodes = optimized.nodes.filter(node => !node.dummy);
  const values = feature => [...new Set(realNodes.map(node => featureValue(node, feature)))].sort((a, b) => {
    if (a === null) return -1;
    if (b === null) return 1;
    return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
  });
  const xs = values(xFeature), ys = values(yFeature);
  const columnWidth = Math.max(140, (availableWidth - 210) / Math.max(1, xs.length));
  const bandsX = xs.map((value, i) => ({ value, label: featureLabel(value, xFeature), start: 175 + i * columnWidth, size: columnWidth }));
  const bandsY = ys.map((value, i) => ({ value, label: featureLabel(value, yFeature), start: 105 + i * 58, size: 58 }));
  const cellsByKey = new Map(), nodes = [];
  for (const node of realNodes) {
    const xValue = featureValue(node, xFeature), yValue = featureValue(node, yFeature);
    const key = JSON.stringify([xValue, yValue]);
    const bx = bandsX.find(b => b.value === xValue), by = bandsY.find(b => b.value === yValue);
    const positioned = { ...node, x: bx.start + bx.size / 2, y: by.start + by.size / 2, xValue, yValue, cellKey: key };
    nodes.push(positioned);
    if (!cellsByKey.has(key)) cellsByKey.set(key, { key, xValue, yValue, x: positioned.x, y: positioned.y, width: bx.size - 18, nodes: [], label: `${bx.label} × ${by.label}` });
    cellsByKey.get(key).nodes.push(positioned);
  }
  const cells = [...cellsByKey.values()];
  return { ...optimized, nodes, byId: new Map(nodes.map(node => [node.id, node])), cells, cellsByKey, bandsX, bandsY, width: Math.max(700, 205 + xs.length * columnWidth), height: Math.max(420, 145 + ys.length * 58), mode: 'summary', xFeature, yFeature };
}

export function featureValue(node, feature) {
  if (feature === 'year') {
    const era = String(node.era || '').trim();
    if (/^\d{4}s$/.test(era)) return Number(era.slice(0, 4));
    if (/^\d{2}s$/.test(era)) { const n = Number(era.slice(0, 2)); return n >= 30 ? 1900 + n : 2000 + n; }
    return null;
  }
  if (feature === 'region') return node.region?.trim() || null;
  if (feature === 'depth') return node.level;
  if (feature === 'family') return node.root_name;
  if (feature === 'bpm_min' || feature === 'bpm_max') return Number(node[feature]) > 0 ? Number(node[feature]) : null;
  if (feature === 'mood' || feature === 'context') return node[feature === 'mood' ? 'tags_mood' : 'tags_context']?.split(',')[0].trim() || null;
  if (feature === 'order') return '__order__';
  throw new Error(`Unknown feature: ${feature}`);
}

function featureLabel(value, feature) {
  if (value === null) return 'Not specified';
  if (feature === 'year') return `${value}s`;
  if (feature === 'depth') return ['Main genres', 'Subgenres', 'Expanded variants'][value] || `Layer ${value}`;
  if (feature === 'order') return 'Optimized node order';
  return String(value).replace(/^./, c => c.toUpperCase());
}

// In feature mode, a cell is an honest pair of values. Its internal offsets carry no data.
export function buildFeatureLayout(graph, xFeature, yFeature, { allLabels = false } = {}) {
  const optimized = optimizeGraph(graph);
  const realNodes = optimized.nodes.filter(node => !node.dummy);
  const values = feature => [...new Set(realNodes.map(node => featureValue(node, feature)))].sort((a, b) => {
    if (a === null) return -1;
    if (b === null) return 1;
    return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
  });
  const xs = values(xFeature), ys = values(yFeature);
  const key = value => value === null ? '__missing__' : String(value);
  const cells = new Map();
  for (const node of realNodes) {
    const cellKey = JSON.stringify([key(featureValue(node, xFeature)), key(featureValue(node, yFeature))]);
    if (!cells.has(cellKey)) cells.set(cellKey, []);
    cells.get(cellKey).push(node);
  }
  const spacingX = allLabels ? 190 : 56;
  const spacingY = allLabels ? 34 : 27;
  let offsetX = 190;
  const bandsX = xs.map(value => {
    const width = xFeature === 'order' ? 1100 : value === null ? (allLabels ? 850 : 620) : allLabels ? 430 : 210;
    const band = { value, label: featureLabel(value, xFeature), start: offsetX, size: width };
    offsetX += width;
    return band;
  });
  let offsetY = 105;
  const bandsY = ys.map(value => {
    let rows = 1;
    for (const x of bandsX) {
      const cell = cells.get(JSON.stringify([key(x.value), key(value)])) || [];
      rows = Math.max(rows, Math.ceil(cell.length / Math.max(1, Math.floor((x.size - 50) / spacingX))));
    }
    const height = Math.max(66, rows * spacingY + 45);
    const band = { value, label: featureLabel(value, yFeature), start: offsetY, size: height };
    offsetY += height;
    return band;
  });
  const nodes = [];
  const rootOrder = new Map((optimized.layers[0] || []).map((id, i) => [optimized.byId.get(id).root_genre_id, i]));
  for (const y of bandsY) for (const x of bandsX) {
    const cell = cells.get(JSON.stringify([key(x.value), key(y.value)])) || [];
    cell.sort((a, b) => (rootOrder.get(a.root_genre_id) - rootOrder.get(b.root_genre_id)) || a.layer - b.layer || (optimized.order.get(a.id) - optimized.order.get(b.id)));
    const columns = Math.max(1, Math.floor((x.size - 50) / spacingX));
    const rows = Math.ceil(cell.length / columns);
    cell.forEach((node, i) => nodes.push({ ...node,
      x: x.start + 30 + (i % columns) * ((x.size - 60) / Math.max(1, columns - 1)),
      y: y.start + (y.size - Math.max(0, rows - 1) * spacingY) / 2 + Math.floor(i / columns) * spacingY,
      xValue: x.value, yValue: y.value,
    }));
  }
  return { ...optimized, nodes, byId: new Map(nodes.map(node => [node.id, node])), width: Math.max(700, offsetX + 60), height: Math.max(420, offsetY + 75), bandsX, bandsY, mode: 'feature', xFeature, yFeature };
}

export function edgePath(source, target, { tree = false } = {}) {
  if (tree || Math.abs(target.x - source.x) > 80) {
    const bend = Math.max(50, Math.abs(target.x - source.x) * 0.48);
    const direction = target.x >= source.x ? 1 : -1;
    return `M${source.x},${source.y} C${source.x + bend * direction},${source.y} ${target.x - bend * direction},${target.y} ${target.x},${target.y}`;
  }
  const bend = Math.min(100, Math.max(28, Math.abs(target.y - source.y) * .28));
  return `M${source.x},${source.y} C${source.x + bend},${source.y} ${target.x + bend},${target.y} ${target.x},${target.y}`;
}
