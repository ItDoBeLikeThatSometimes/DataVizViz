// Radial drill-down layout, after Yee, Fisher, Dhamija & Hearst (2001): the focus genre
// sits at the centre and its neighbourhood is arranged on two rings. Only this small
// neighbourhood is drawn, so the view stays fast and every label is readable.
//
//   no centre   one ring of top-level genres (or of search matches)
//   centre      inner ring: parents and fusion components (upstream, at the top), then
//               subgenres and fusion genres; outer ring: influences in and out
import { matchesQuery } from './graph.js';
import { NO_PARENT_FAMILY } from './genres.js';

export const RING_GROUPS = [
  { key: 'parent', ring: 1, label: 'Subgenre of', count: ['parent', 'parents'], direction: 'in' },
  { key: 'component', ring: 1, label: 'Fusion of', count: ['fusion component', 'fusion components'], direction: 'in' },
  { key: 'subgenre', ring: 1, label: 'Subgenres', count: ['subgenre', 'subgenres'], direction: 'out' },
  { key: 'fusion', ring: 1, label: 'Part of fusion genres', count: ['fusion genre', 'fusion genres'], direction: 'out' },
  { key: 'influencedBy', ring: 2, label: 'Influenced by', count: ['influence', 'influences'], direction: 'in' },
  { key: 'influenced', ring: 2, label: 'Influenced', count: ['genre influenced', 'genres influenced'], direction: 'out' },
];
const SPACING = { 1: 17, 2: 15 };   // px of circumference per label on each ring
const CHAR_WIDTH = 0.52;           // average lower-case glyph width as a share of the font size (Arial)
export const LABEL_SIZE = 12.5;     // label font size at emphasis 1
export const NODE_DOT = 5, CENTER_DOT = 11;   // dot radii at emphasis 1
// Sparse neighbourhoods get larger dots and labels (up to 2.4× at 5 or fewer), busy ones stay at 1× (45 or more).
export const MAX_EMPHASIS = 2.4;
export const emphasisFor = neighbours => 1 + (MAX_EMPHASIS - 1) * Math.min(1, Math.max(0, (45 - neighbours) / 40));
const GAP = 1.5;                    // empty slots between groups on a ring
const MAX_STEP = 0.42;              // widest angle between neighbours on a sparse ring (~24°)
const TURNS = [0.07, -0.07, 0.11, -0.11, 0.15, -0.15, 0.21, -0.21];   // outer-ring turns tried when it lines up with the inner ring

/** Neighbours of a genre by group; each genre appears once, in the first group that applies. */
export function neighbourhood(model, id) {
  const g = model.byId.get(id), seen = new Set([id]);
  const lists = {
    parent: g.subgenreOf,
    component: g.fusionOf,
    subgenre: model.links.filter(l => l.source === id && l.kind === 'subgenre').map(l => l.target),
    fusion: model.links.filter(l => l.source === id && l.kind === 'fusion').map(l => l.target),
    influencedBy: g.influencedBy,
    influenced: g.influenced,
  };
  const byName = (a, b) => model.byId.get(a).name.localeCompare(model.byId.get(b).name);
  const result = {};
  for (const { key } of RING_GROUPS) result[key] = [...lists[key]].sort(byName).filter(n => !seen.has(n) && seen.add(n));
  return result;
}

/** Genres from the top down to id along the first subgenre parent (the breadcrumb trail). */
export function trail(model, id) {
  const chain = [];
  for (let g = model.byId.get(id); g; g = model.byId.get(g.subgenreOf[0])) chain.unshift(g.id);
  return chain;
}

/**
 * Centres to pass through when going from one genre to another ('' = overview), so a
 * search shows where the result sits in the taxonomy: up the current trail to the nearest
 * genre the two trails share (or straight out to the overview when they share none), then
 * down the target's trail one level at a time. Every step is drawn in the view before it,
 * so each move follows a visible link. A target already drawn around the current centre is
 * one step.
 */
export function navigationPath(model, from, to) {
  if (from === to) return [];
  if (from && Object.values(neighbourhood(model, from)).some(list => list.includes(to))) return [to];
  const up = from ? trail(model, from).reverse() : [], down = trail(model, to);
  const shared = up.findIndex(id => down.includes(id));
  const steps = shared >= 0 ? up.slice(1, shared + 1) : from ? [''] : [];
  const start = shared < 0 ? 0 : down.indexOf(up[shared]) + 1;
  return [...steps, ...down.slice(start)];
}

/**
 * True when `to` is drawn upstream of the centre genre `from`, i.e. its arrow points into
 * the centre: a parent, a fusion component or an influence. Travelling there zooms out,
 * so the camera move agrees with the arrows. The overview ('') is upstream of everything.
 */
export function isUpstream(model, from, to) {
  if (!to) return true;
  if (!from) return false;
  const groups = neighbourhood(model, from);
  return RING_GROUPS.some(g => g.direction === 'in' && groups[g.key].includes(to));
}

/** Ids of top-level genres for the overview, largest branch first. */
export function topLevelGenres(model, families) {
  const selected = new Set(families ?? model.families.map(f => f.id));
  return model.families.filter(f => f.id !== NO_PARENT_FAMILY && selected.has(f.id)).map(f => f.id);
}

// A genre with nothing above it (no parent, no fusion component) gets an "All genres" node
// in the parent slot, so there is always a way up. Its id is '' (the overview), so it
// travels like any upstream genre.
export const HOME_ID = '';
const HOME = { id: HOME_ID, name: 'All genres', home: true };
export const isRoot = genre => !genre.subgenreOf.length && !genre.fusionOf.length;

export function layoutRadial(model, { center = '', families, query = '', maxMatches = 90 } = {}) {
  const focus = model.byId.get(center);
  let rings;   // [{ ring, groups: [{ key, label, direction, ids }] }]
  if (focus) {
    const nb = neighbourhood(model, focus.id);
    rings = [1, 2].map(ring => ({ ring, groups: RING_GROUPS.filter(g => g.ring === ring && nb[g.key].length).map(g => ({ ...g, ids: nb[g.key] })) }));
    if (isRoot(focus)) rings[0].groups.unshift({ key: 'home', ring: 1, label: 'All genres', count: ['overview', 'overview'], direction: 'in', ids: [HOME_ID] });
  } else {
    const ids = query.trim()
      ? model.genres.filter(g => matchesQuery(g, query) && (!families || g.familyIds.some(f => families.includes(f)))).slice(0, maxMatches).map(g => g.id)
      : topLevelGenres(model, families);
    rings = [{ ring: 1, groups: ids.length ? [{ key: query.trim() ? 'match' : 'top', label: query.trim() ? 'Matches' : 'Top-level genres', direction: 'out', ids }] : [] }, { ring: 2, groups: [] }];
  }

  // Radii grow with the number of labels so neighbours never overlap.
  const total = rings.reduce((n, r) => n + r.groups.reduce((m, g) => m + g.ids.length, 0), 0);
  const k = emphasisFor(total);
  const count = r => r.groups.reduce((n, g) => n + g.ids.length, 0) + (r.groups.length > 1 ? r.groups.length * GAP : 0);
  // Room for a ring's labels: the longest name plus its "+N" count, at this emphasis.
  const genreOf = id => id === HOME_ID ? HOME : model.byId.get(id);
  const more = id => id === HOME_ID ? 0 : focus ? model.children.get(id).filter(c => c !== focus.id).length : (model.familyById.get(id)?.count || 0);
  const labelWidth = id => genreOf(id).name.length * CHAR_WIDTH * LABEL_SIZE * k + (more(id) ? (String(more(id)).length + 1) * .6 * 10 * k + 5 * k : 0);
  const labelRoom = ids => Math.max(0, ...ids.map(labelWidth)) + 14 * k;   // dot, gap and label
  const ringIds = r => r.groups.flatMap(g => g.ids);
  // The inner ring keeps clear of the (scaled) centre label and the group labels inside it.
  const r1 = Math.max(focus ? 105 + 45 * k : 220, count(rings[0]) * SPACING[1] * k / (2 * Math.PI));
  const r2 = count(rings[1]) ? Math.max(r1 + Math.max(210, labelRoom(ringIds(rings[0])) + 16), count(rings[1]) * SPACING[2] * k / (2 * Math.PI)) : r1;
  const radius = { 1: r1, 2: r2 };
  const outer = r2 + Math.max(60, labelRoom(ringIds(count(rings[1]) ? rings[1] : rings[0])) + 12), cx = outer, cy = outer;

  // Angles. Overview: one list from 12 o'clock, evenly around the circle. Focus: upstream
  // groups (parents, components, influences on the centre) are centred at the top and
  // downstream groups (subgenres, fusion genres, genres influenced) at the bottom, so
  // reading top to bottom follows the arrows. Sparse rings keep a comfortable step
  // instead of spreading a few genres around the whole circle.
  const nodes = [], groups = [];
  const placeBlock = (ring, list, centre, step) => {
    const size = list.reduce((n, g) => n + g.ids.length, 0) + (list.length - 1) * GAP;
    let slot = -(size - 1) / 2;
    for (const group of list) {
      const first = slot;
      for (const id of group.ids) {
        const angle = centre + slot * step;
        nodes.push({ id, genre: genreOf(id), ring, group: group.key, direction: group.direction, angle, dx: radius[ring] * Math.cos(angle), dy: radius[ring] * Math.sin(angle) });
        slot++;
      }
      groups.push({ ...group, ring, start: centre + (first - .5) * step, end: centre + (slot - .5) * step, mid: centre + (first + slot - 1) / 2 * step });
      slot += GAP;
    }
  };
  for (const { ring, groups: list } of rings) {
    const slots = count({ groups: list });
    if (!slots) continue;
    if (!focus) {
      const step = 2 * Math.PI / slots;
      placeBlock(ring, list, -Math.PI / 2 + (slots - 1) / 2 * step, step);   // first genre at 12 o'clock
      continue;
    }
    const step = Math.min(2 * Math.PI / slots, MAX_STEP);
    const up = list.filter(g => g.direction === 'in'), down = list.filter(g => g.direction === 'out');
    if (up.length) placeBlock(ring, up, -Math.PI / 2, step);
    if (down.length) placeBlock(ring, down, Math.PI / 2, step);
  }
  // Keep outer-ring genres off the exact line of an inner-ring genre, where the inner
  // label would run into them; only when the outer ring has room to turn.
  const inner = nodes.filter(n => n.ring === 1), outerRing = nodes.filter(n => n.ring === 2);
  const angleGap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const clearance = turn => Math.min(Math.PI, ...outerRing.flatMap(o => inner.map(i => angleGap(o.angle + turn, i.angle))));
  if (outerRing.length && inner.length && count(rings[1]) * Math.min(2 * Math.PI / count(rings[1]), MAX_STEP) < 2 * Math.PI - 0.6 && clearance(0) < 0.12) {
    // Try small turns and keep the one that leaves the most room (the smallest on ties).
    const turn = TURNS.reduce((best, t) => clearance(t) > clearance(best) + 1e-9 ? t : best, 0);
    for (const n of outerRing) { n.angle += turn; n.dx = radius[2] * Math.cos(n.angle); n.dy = radius[2] * Math.sin(n.angle); }
    for (const g of groups.filter(g => g.ring === 2)) { g.start += turn; g.end += turn; g.mid += turn; }
  }
  for (const n of nodes) { n.x = cx + n.dx; n.y = cy + n.dy; }
  if (focus) nodes.unshift({ id: focus.id, genre: focus, ring: 0, group: 'center', direction: null, angle: -Math.PI / 2, dx: 0, dy: 0, x: cx, y: cy });

  // Links fan out from the centre, gathered per group (centre → group direction → node),
  // and are drawn in the direction of the relation: parent → subgenre, component → fusion
  // genre, influencer → influenced. Both ends stop at the edge of their dots so an
  // arrowhead fits.
  const groupMid = new Map(groups.map(g => [g.key, g.mid]));
  const trim = (from, to, by) => { const d = Math.hypot(to.x - from.x, to.y - from.y) || 1; return { x: to.x - (to.x - from.x) / d * by, y: to.y - (to.y - from.y) / d * by }; };
  const f = v => Math.round(v * 10) / 10;
  // The "All genres" node gets no link: it is a way back, not a MusicBrainz relation.
  const edges = focus ? nodes.filter(n => n.ring > 0 && n.id !== HOME_ID).map(n => {
    const mid = groupMid.get(n.group), r = radius[n.ring];
    const c = { x: cx, y: cy };
    const c1 = { x: cx + r1 * .35 * Math.cos(mid), y: cy + r1 * .35 * Math.sin(mid) };
    const c2 = { x: cx + r * .7 * Math.cos(n.angle), y: cy + r * .7 * Math.sin(n.angle) };
    const out = n.direction === 'out';
    let pts = out ? [c, c1, c2, { x: n.x, y: n.y }] : [{ x: n.x, y: n.y }, c2, c1, c];
    const startDot = (out ? CENTER_DOT : NODE_DOT) * k, endDot = (out ? NODE_DOT : CENTER_DOT) * k;
    pts = [trim(pts[1], pts[0], startDot + 2 * k), pts[1], pts[2], trim(pts[2], pts[3], endDot + 3 * k)];
    const [source, target] = out ? [focus.id, n.id] : [n.id, focus.id];
    return { source, target, kind: n.group, direction: n.direction, d: `M${f(pts[0].x)},${f(pts[0].y)}C${f(pts[1].x)},${f(pts[1].y)} ${f(pts[2].x)},${f(pts[2].y)} ${f(pts[3].x)},${f(pts[3].y)}` };
  }) : [];

  // Bounds of what is drawn: every node plus its label, which runs outward along its angle.
  const xs = [], ys = [];
  for (const n of nodes) {
    const reach = n.ring === 0 ? 0 : labelWidth(n.id) + 14 * k;
    xs.push(n.x, n.x + reach * Math.cos(n.angle)); ys.push(n.y, n.y + reach * Math.sin(n.angle));
  }
  if (focus) {   // centre label, above the centre dot
    const half = focus.name.length * CHAR_WIDTH * 22 * k / 2;
    xs.push(cx - half, cx + half); ys.push(cy - 11 * k - 12 * k - 22 * k);
  }
  // The fitted area is symmetric around the centre, so the centre genre stays in the
  // middle of the window while empty margins are still left out.
  const pad = 14 * k;
  const halfW = Math.min(outer, Math.max(0, ...xs.map(x => Math.abs(x - cx))) + pad);
  const halfH = Math.min(outer, Math.max(0, ...ys.map(y => Math.abs(y - cy))) + pad);
  const bounds = xs.length ? { x: cx - halfW, y: cy - halfH, width: 2 * halfW, height: 2 * halfH } : null;

  return { mode: focus ? 'focus' : query.trim() ? 'matches' : 'overview', focus, nodes, byId: new Map(nodes.map(n => [n.id, n])), groups, edges, radius, emphasis: k, bounds, center: { x: cx, y: cy }, width: 2 * outer, height: 2 * outer };
}
