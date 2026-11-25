// Choose which genres and links a view shows. Views receive { nodes, edges } and
// never read the model's filters themselves.
import { normalizeText } from './genres.js';

/** True when the query occurs in the genre's name, aliases or origin areas (accent-insensitive). */
export function matchesQuery(genre, query) {
  const q = normalizeText(query).trim();
  return !q || [genre.name, ...genre.aliases, ...genre.origins].some(value => normalizeText(value).includes(q));
}

/**
 * Ranked genre lookup for the search dropdown (type-ahead). All genres are searched,
 * whatever the filters. Rank: exact name, name starts with the query, a word in the name
 * starts with it, name contains it, then aliases (exact, starts, contains), then origin
 * areas. Ties: genres with more links first (subgenres, fusion genres, influences),
 * then shorter names, then alphabetical.
 * Returns { results: [{ genre, matchedOn: 'name'|'alias'|'origin', matched }], total }.
 */
export function searchGenres(model, query, { limit = 12 } = {}) {
  const q = normalizeText(query).trim();
  if (!q) return { results: [], total: 0 };
  const textRank = (value, base) => {
    const v = normalizeText(value);
    if (v === q) return base;
    if (v.startsWith(q)) return base + 1;
    if (v.split(/[\s\-/]+/).some(word => word.startsWith(q))) return base + 2;
    return v.includes(q) ? base + 3 : Infinity;
  };
  const scored = [];
  for (const genre of model.genres) {
    let best = { rank: textRank(genre.name, 0), matchedOn: 'name', matched: genre.name };
    for (const alias of genre.aliases) {
      const rank = textRank(alias, 10);
      if (rank < best.rank) best = { rank, matchedOn: 'alias', matched: alias };
    }
    for (const origin of genre.origins) {
      const rank = textRank(origin, 20);
      if (rank < best.rank) best = { rank, matchedOn: 'origin', matched: origin };
    }
    if (best.rank < Infinity) scored.push({ genre, ...best });
  }
  const degree = g => model.children.get(g.id).length + g.influenced.length + g.influencedBy.length + model.parents.get(g.id).length;
  scored.sort((a, b) => a.rank - b.rank || degree(b.genre) - degree(a.genre) ||
    a.genre.name.length - b.genre.name.length || a.genre.name.localeCompare(b.genre.name));
  return { results: scored.slice(0, limit).map(({ rank, ...r }) => r), total: scored.length };
}

const walk = (seed, adjacent) => {
  const found = new Set(seed), queue = [...seed];
  for (let i = 0; i < queue.length; i++) for (const id of adjacent.get(queue[i]) || []) if (!found.has(id)) { found.add(id); queue.push(id); }
  return found;
};

/**
 * Connected genres matching the filters, plus all their ancestors so every drawn genre
 * keeps its full parent context. Unconnected genres never match (they can only appear
 * as influence neighbours).
 *   families     ids of selected families (a genre matches if it belongs to any)
 *   query        search text
 *   focusId      show only this genre and its descendants
 *   sharedOnly   only genres with more than one drawn parent
 *   hideImplied  drop links already implied by a longer path (genres stay)
 *   influenceNeighbours  also show genres linked to a match by influence (edge bundling view),
 *                even when they have no subgenre or fusion link
 */
export function selectGraph(model, { families, query = '', focusId = '', sharedOnly = false, hideImplied = false, influenceNeighbours = false } = {}) {
  const selected = new Set(families ?? model.families.map(f => f.id));
  const descendants = focusId && model.byId.has(focusId) ? walk([focusId], model.children) : null;
  const matches = model.genres.filter(g => g.connected &&
    g.familyIds.some(id => selected.has(id)) &&
    (!sharedOnly || model.parents.get(g.id).length > 1) &&
    (!descendants || descendants.has(g.id)) &&
    matchesQuery(g, query));
  const matchedIds = new Set(matches.map(g => g.id));
  const seeds = new Set(matchedIds);
  if (influenceNeighbours) for (const id of matchedIds) for (const n of [...model.byId.get(id).influencedBy, ...model.byId.get(id).influenced]) seeds.add(n);
  const included = walk(seeds, model.parents);
  const visible = model.links.filter(l => included.has(l.source) && included.has(l.target));
  const edges = hideImplied ? visible.filter(l => !l.implied) : visible;
  return {
    nodes: model.genres.filter(g => included.has(g.id)), edges, matchedIds,
    contextIds: new Set([...included].filter(id => !matchedIds.has(id))),
    hiddenImpliedCount: visible.length - edges.length,
  };
}

/** Genres without any drawn link, filtered like the graph; listed outside the chart. */
export function selectUnconnected(model, { families, query = '' } = {}) {
  const selected = new Set(families ?? model.families.map(f => f.id));
  return model.genres.filter(g => !g.connected && g.familyIds.some(id => selected.has(id)) && matchesQuery(g, query));
}
