// Build a display graph over the source records. The source taxonomy stays intact.
// Equal genre names share one display node; each node keeps every original row.
import { FAMILIES } from './layout.js';

export const normalizeGenreName = value => String(value || '').normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

export function buildGenreRelationships(records, { parentSource = 'inferred' } = {}) {
  if (!['original', 'enriched', 'inferred', 'musicbrainz'].includes(parentSource)) throw new Error('Unknown parent source.');
  const groups = new Map(), recordToNodeId = new Map();
  for (const record of records) {
    // Root categories remain sources, even when a subgenre has the same name.
    // A dataset with stable IDs (MusicBrainz) supplies merge_key, so distinct genres with equal names stay apart.
    const key = record.merge_key ? `id:${record.merge_key}` : `${record.level === 0 ? 'root' : 'genre'}:${normalizeGenreName(record.name)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const nodes = [...groups.values()].map(sourceRecords => {
    const first = sourceRecords[0];
    for (const record of sourceRecords) recordToNodeId.set(record.genre_id, first.genre_id);
    return { ...first, id: first.genre_id, level: Math.min(...sourceRecords.map(r => r.level)), sourceRecords, recordIds: sourceRecords.map(r => r.genre_id), familyIds: [...new Set(sourceRecords.map(r => r.family_id || r.root_genre_id))] };
  });
  const byId = new Map(nodes.map(node => [node.id, node]));
  const edgeByPair = new Map();
  const addEdge = (source, target, kind, evidence) => {
    if (!source || !target || source === target || !byId.has(source) || !byId.has(target)) return;
    const key = JSON.stringify([source, target]);
    if (!edgeByPair.has(key)) edgeByPair.set(key, { source, target, kind, evidence: [] });
    const edge = edgeByPair.get(key);
    if (kind === 'taxonomy') edge.kind = 'taxonomy';
    if (!edge.evidence.includes(evidence)) edge.evidence.push(evidence);
  };
  if (parentSource === 'musicbrainz') for (const row of records) for (const link of row.parent_links || []) {
    if (!recordToNodeId.has(link.id)) throw new Error(`Unknown MusicBrainz parent ${link.id} for ${row.genre_id}.`);
    addEdge(recordToNodeId.get(link.id), recordToNodeId.get(row.genre_id), link.kind === 'subgenre' ? 'taxonomy' : 'fusion', `MusicBrainz: ${row.name} ${link.kind === 'subgenre' ? 'subgenre of' : 'fusion of'} ${byId.get(recordToNodeId.get(link.id)).name}`);
  }
  for (const row of records) if (row.parent_genre_id) addEdge(recordToNodeId.get(row.parent_genre_id), recordToNodeId.get(row.genre_id), 'taxonomy', `Source: ${row.parent_genre_id} → ${row.genre_id}`);

  if (parentSource === 'enriched') for (const row of records) {
    for (const parentId of String(row.all_parent_ids || '').split('|').map(id => id.trim()).filter(Boolean)) {
      if (!recordToNodeId.has(parentId)) throw new Error(`Unknown enriched parent ${parentId} for ${row.genre_id}.`);
      if (parentId !== row.parent_genre_id) addEdge(recordToNodeId.get(parentId), recordToNodeId.get(row.genre_id), 'enriched', `genres_enriched.csv all_parent_ids: ${parentId} → ${row.genre_id}`);
    }
  }

  if (parentSource === 'inferred') {
  const rootAliases = new Map(FAMILIES.map(f => [f.id, [normalizeGenreName(f.name)]]));
  rootAliases.set('hip_hop', ['hip hop', 'rap']);
  rootAliases.set('soul_funk', ['soul', 'funk']);
  rootAliases.set('rnb', ['r and b', 'rnb', 'rhythm and blues']);
  for (const node of nodes) {
    if (node.level === 0) continue;
    // Only base subgenre names supply component links. Era/region/style variants
    // inherit the shared graph through their parent rather than adding redundant links.
    if (node.sourceRecords.some(row => row.level === 1)) {
      const padded = ` ${normalizeGenreName(node.name)} `;
      for (const [rootId, aliases] of rootAliases) if (aliases.some(alias => padded.includes(` ${alias} `))) {
        addEdge(rootId, node.id, 'component', `Name component: ${byId.get(rootId)?.name} in “${node.name}”`);
      }
    }
  }
  const componentsByName = new Map();
  // Prefer a root when the same term occurs as a root and subgenre.
  for (const node of [...nodes].sort((a, b) => a.level - b.level)) {
    if (!node.sourceRecords.some(row => row.level <= 1)) continue;
    const name = normalizeGenreName(node.name);
    if (!componentsByName.has(name)) componentsByName.set(name, node.id);
  }
  for (const node of nodes) {
    if (!node.sourceRecords.some(row => row.notes === 'fusion variant')) continue;
    const match = node.name.match(/^(.+?)\s*\/\s*(.+?)\s+Fusion$/i);
    if (!match) continue;
    for (const term of [match[1], match[2]]) {
      const normalized = normalizeGenreName(term);
      let source = componentsByName.get(normalized);
      if (!source) source = [...rootAliases].find(([, aliases]) => aliases.includes(normalized))?.[0];
      if (source) addEdge(source, node.id, 'fusion', `Fusion label: “${term}” in “${node.name}”`);
    }
  }
  }

  const edges = [...edgeByPair.values()];
  const parents = new Map(nodes.map(node => [node.id, []]));
  const children = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) { parents.get(edge.target).push(edge.source); children.get(edge.source).push(edge.target); }
  // Propagate membership from all parents, including parents outside the source row's root.
  const remaining = new Map(nodes.map(node => [node.id, parents.get(node.id).length]));
  const queue = nodes.filter(node => remaining.get(node.id) === 0).map(node => node.id);
  for (let i = 0; i < queue.length; i++) {
    const node = byId.get(queue[i]);
    for (const childId of children.get(node.id)) {
      const child = byId.get(childId);
      child.familyIds = [...new Set([...child.familyIds, ...node.familyIds])];
      remaining.set(childId, remaining.get(childId) - 1);
      if (remaining.get(childId) === 0) queue.push(childId);
    }
  }
  if (queue.length !== nodes.length) throw new Error('Genre relationships contain a cycle.');
  markImpliedEdges(edges, parents, queue);
  return { nodes, edges, byId, recordToNodeId, parents, children };
}

// A link source → target is implied when the source is also an ancestor of another
// parent of the target (Rock → Indie Rock is implied by Rock → Alternative Rock →
// Indie Rock). Implied links stay in the data; the view may choose to hide them.
// `impliedVia` lists the other parents that carry the longer path.
function markImpliedEdges(edges, parents, topologicalOrder) {
  const ancestors = new Map();
  for (const id of topologicalOrder) {
    const set = new Set();
    for (const parent of parents.get(id)) { set.add(parent); for (const a of ancestors.get(parent)) set.add(a); }
    ancestors.set(id, set);
  }
  for (const edge of edges) {
    edge.impliedVia = parents.get(edge.target).filter(other => other !== edge.source && ancestors.get(other).has(edge.source));
    edge.implied = edge.impliedVia.length > 0;
  }
}

export function selectRelationshipGraph(catalog, { families = FAMILIES.map(f => f.id), variants = 'subgenres', query = '', focusId = '', sharedOnly = false, hideImplied = false, hideUnconnected = false } = {}) {
  const selected = new Set(families), q = query.trim().toLowerCase();
  const walk = (seed, adjacent) => {
    const found = new Set(seed), queue = [...seed];
    for (let i = 0; i < queue.length; i++) for (const id of adjacent.get(queue[i]) || []) if (!found.has(id)) { found.add(id); queue.push(id); }
    return found;
  };
  const resolvedFocus = catalog.recordToNodeId.get(focusId) || focusId;
  const descendants = resolvedFocus ? walk([resolvedFocus], catalog.children) : null;
  const matches = catalog.nodes.filter(node => node.familyIds.some(id => selected.has(id)) &&
    (!sharedOnly || catalog.parents.get(node.id).length > 1) &&
    // Unconnected: no parent and no child link, so the genre would be drawn without any arrow.
    (!hideUnconnected || catalog.parents.get(node.id).length + catalog.children.get(node.id).length > 0) &&
    (!descendants || descendants.has(node.id)) &&
    node.sourceRecords.some(row => row.level <= 1 || variants === 'all' || (variants === 'tagged' && (row.region || row.era))) &&
    (!q || node.sourceRecords.some(row => [row.name, row.aliases, row.region, row.era].some(value => String(value || '').toLowerCase().includes(q)))));
  const matchedIds = new Set(matches.map(node => node.id));
  const included = walk(matchedIds, catalog.parents);
  // Every ancestor of an included genre is included, so the longer path behind an
  // implied link is always visible when the link is hidden.
  const visibleEdges = catalog.edges.filter(edge => included.has(edge.source) && included.has(edge.target));
  const edges = hideImplied ? visibleEdges.filter(edge => !edge.implied) : visibleEdges;
  return { nodes: catalog.nodes.filter(node => included.has(node.id)), edges, hiddenImpliedCount: visibleEdges.length - edges.length, matchedIds, contextIds: new Set([...included].filter(id => !matchedIds.has(id))), query: q };
}
