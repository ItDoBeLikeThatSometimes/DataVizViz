// Side B: an artist's genre fingerprint. The record is cut into slices, one per top-level
// genre family the artist is tagged with (coloured as on side A); each slice holds the
// artist's genres in that family. Distance from the centre shows how strongly MusicBrainz
// users tag the artist with a genre (most votes nearest the label), dot size repeats it:
// a dot's area is proportional to its votes (Tufte's lie factor 1), see DOT.
// Same view interface as the radial drill-down (layout / draw / highlight).
import { svgElement } from './svg.js';
import { drawVinyl } from './radial-view.js';
import { emphasisFor, LABEL_SIZE } from './radial.js';
import { NO_PARENT_FAMILY, OKABE_ITO } from './genres.js';
import { fingerprintGenres } from './artist.js';

const R_IN = 150, R_OUT = 370;          // radius of the most-voted and the least-voted genres
const CHAR_WIDTH = 0.52;
const deg = rad => rad * 180 / Math.PI;
const LABEL = '#d9d4c4';
// Dot radius = DOT.max × √(votes / most votes), so area is proportional to votes. Dots
// never shrink below DOT.min (to stay visible and clickable); only genres with very few
// votes next to a much stronger one reach that floor, and the note says so.
export const DOT = { max: 10, min: 2.5 };
export const MIN_VOTES = 2;   // fewest votes a genre needs to be shown (see fingerprintGenres)
export const dotRadius = (count, max, k = 1) => Math.max(DOT.min, DOT.max * Math.sqrt(count / Math.max(1, max))) * k;

// Slice colours for the colour-blind safe mode. Slices only touch their neighbours (and the
// last touches the first), so each pair of touching slices gets two Okabe–Ito colours that
// pass the dataviz skill's checks against the record (#050605): CVD ΔE ≥ 8 for protan and
// deutan vision and ≥ 15 for normal vision. PASS[i][j] is 1 where colours i and j passed
// (its validate_palette script); only bluish green with reddish purple fails. A family keeps
// the colour it already has (so it matches side A) unless that would put two failing or
// equal colours side by side; colours repeat only with more than seven families, never on
// touching slices. Every slice is also labelled with its family's name.
export const SAFE_SLICE_COLORS = OKABE_ITO;
// "Other families": a light grey that passes the same checks next to all seven Okabe–Ito
// colours (CVD ΔE ≥ 14.6, normal vision ≥ 16.2) and reads as neutral in both modes.
export const OTHER_SLICE_COLOR = '#d4d8cf';
export const OTHER_FAMILIES = '__other_families';
const PASS = ['0111111', '1011111', '1101110', '1110111', '1111011', '1111101', '1101110'].map(row => [...row].map(Number));
/**
 * Colour indexes for n slices in a ring, every touching pair (and last–first) passing.
 * preferred[i]: the colour index slice i would like to keep (or -1).
 */
export function safeSliceColors(n, preferred = []) {
  if (n <= 0) return [];
  if (n === 1) return [Math.max(0, preferred[0] ?? 0)];
  // Depth-first round the ring: each slice tries its own colour first, then unused ones;
  // first with every colour different (possible up to seven), then letting colours repeat
  // on slices that do not touch.
  const attempt = repeat => {
    const seq = [], used = new Set();
    const fits = (c, i) => (i === 0 || PASS[seq[i - 1]][c]) && (i < n - 1 || PASS[c][seq[0]]) && (repeat || !used.has(c));
    const search = i => {
      if (i === n) return true;
      // Own colour first, then colours no other slice wants to keep, then the rest.
      const wanted = c => preferred.some((p, j) => j !== i && p === c);
      const order = [...SAFE_SLICE_COLORS.keys()].sort((a, b) => (b === preferred[i]) - (a === preferred[i]) || used.has(a) - used.has(b) || wanted(a) - wanted(b) || a - b);
      for (const c of order) {
        if (!fits(c, i)) continue;
        const fresh = !used.has(c);
        seq.push(c); used.add(c);
        if (search(i + 1)) return true;
        seq.pop(); if (fresh) used.delete(c);
      }
      return false;
    };
    return search(0) ? seq : null;
  };
  return (n <= SAFE_SLICE_COLORS.length && attempt(false)) || attempt(true);
}

/**
 * Fingerprint layout. artist.genres: [{ id, name, count }] from MusicBrainz; genres not in
 * the model (newer than the snapshot) are left out.
 */
export function layoutArtist(model, artist) {
  const { shown, hidden } = fingerprintGenres(artist, id => model.byId.has(id));   // single-vote genres left out
  const genres = shown.map(g => ({ ...g, genre: model.byId.get(g.id) }));
  const k = Math.min(1.6, emphasisFor(genres.length * 2));
  // Vote scale: the outer ring is pinned at MIN_VOTES, the fewest votes a genre needs to be
  // shown (single-vote genres are left out), and the inner ring is the artist's most votes.
  // Pinning the outer end (instead of using this artist's fewest votes) keeps small
  // differences small: 18 and 19 votes sit close together, not a whole ring apart (the
  // radial version of a truncated axis). Only when every genre has a single vote (then all
  // are kept) does the scale start at 1.
  const max = Math.max(1, ...genres.map(g => g.count));
  const min = Math.min(MIN_VOTES, max, ...genres.map(g => g.count));

  // Families, heaviest first. The slices are a pie of the votes: a family's angle is its
  // share of all the artist's genre votes, so the slices add up to the whole record.
  const byFamily = new Map();
  for (const g of genres) {
    const fid = g.genre.family;
    if (!byFamily.has(fid)) byFamily.set(fid, { id: fid, name: model.familyById.get(fid)?.name ?? 'Other', color: model.colorOf(g.genre), genres: [], votes: 0 });
    const f = byFamily.get(fid); f.genres.push(g); f.votes += g.count;
  }
  const ranked = [...byFamily.values()].sort((a, b) => (a.id === NO_PARENT_FAMILY) - (b.id === NO_PARENT_FAMILY) || b.votes - a.votes || a.name.localeCompare(b.name));
  // One colour means one family. Families get their own colour in order of votes until the
  // colours run out (colour-blind safe mode: the seven Okabe–Ito colours; original mode:
  // until a family's colour is already in use on this record); the rest, and genres
  // without a family, share one light-grey "Other families" slice.
  const coloured = [], folded = [], used = new Set();
  for (const f of ranked) {
    const fits = f.id !== NO_PARENT_FAMILY && (model.colorMode === 'relation' ? coloured.length < SAFE_SLICE_COLORS.length : !used.has(f.color));
    if (fits) { coloured.push(f); used.add(f.color); } else folded.push(f);
  }
  const families = [...coloured];
  if (folded.length) families.push({ id: OTHER_FAMILIES, name: 'Other families', color: OTHER_SLICE_COLOR, other: true,
    genres: folded.flatMap(f => f.genres), votes: folded.reduce((n, f) => n + f.votes, 0),
    members: folded.map(f => ({ id: f.id, name: f.name, votes: f.votes })) });
  const totalVotes = families.reduce((n, f) => n + f.votes, 0) || 1;
  // Printed percentages, rounded so they still add up to 100 (largest remainder).
  const exact = families.map(f => 100 * f.votes / totalVotes), floor = exact.map(Math.floor);
  let rest = 100 - floor.reduce((a, b) => a + b, 0);
  exact.map((e, i) => [e - floor[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { floor[i]++; rest--; } });
  families.forEach((f, i) => { f.percent = floor[i]; });
  // Colour-blind safe mode: Okabe–Ito slice colours, each family keeping its colour where
  // the touching-slice rule allows; a changed colour is remembered for the whole app.
  // (The light grey of "Other families" passes next to every Okabe–Ito colour.)
  if (model.colorMode === 'relation' && coloured.length) {
    const preferred = coloured.map(f => SAFE_SLICE_COLORS.indexOf(model.familyById.get(f.id)?.color));
    safeSliceColors(coloured.length, preferred).forEach((c, i) => {
      coloured[i].color = SAFE_SLICE_COLORS[c];
      model.setFamilyColor?.(coloured[i].id, SAFE_SLICE_COLORS[c]);
    });
  }
  let angle = -Math.PI / 2;
  const nodes = [], slices = [];
  for (const f of families) {
    const share = f.votes / totalVotes;
    const span = 2 * Math.PI * share, start = angle, end = angle + span;
    slices.push({ ...f, start, end });
    const pad = Math.min(0.12, span * 0.15), step = (span - 2 * pad) / Math.max(1, f.genres.length);
    f.genres.forEach((g, i) => {
      const a = families.length === 1 && f.genres.length > 1 ? start + (i + 0.5) * span / f.genres.length : start + pad + (i + 0.5) * step;
      const r = R_IN + (1 - (g.count - min) / Math.max(1, max - min)) * (R_OUT - R_IN);
      nodes.push({ id: g.id, genre: g.genre, count: g.count, label: true, family: f.id, color: f.color, angle: a, r, dx: r * Math.cos(a), dy: r * Math.sin(a), size: dotRadius(g.count, max, k) });
    });
    angle = end;
  }

  // Labels: the slices are exact, so a thin slice can hold several weak genres at almost the
  // same angle. Labels are placed from the most-voted genre down, and one that would hit an
  // already placed label or any dot is hidden (it shows on hover; the window lists every
  // genre with its votes). Dots never overlap, only labels can.
  const placed = nodes.filter(() => false), dots = nodes.map(n => dotBox(n, cxy0, k));
  for (const n of [...nodes].sort((a, b) => b.count - a.count || a.angle - b.angle)) {
    const box = labelBox(n, cxy0, k);
    n.label = !placed.some(b => boxesOverlap(b, box)) && !dots.some(d => d.n !== n && boxesOverlap(d, box));
    if (n.label) placed.push(box);
  }

  // Bounds: dots plus outward labels, symmetric around the centre (as on side A).
  const labelWidth = n => (n.genre.name.length + String(n.count).length + 2) * CHAR_WIDTH * LABEL_SIZE * k + n.size + 10;
  const reach = Math.max(R_OUT + 40, ...nodes.map(n => n.r + labelWidth(n)));
  const outer = reach + 30, cx = outer, cy = outer;
  for (const n of nodes) { n.x = cx + n.dx; n.y = cy + n.dy; }
  const half = reach + 16;
  return {
    mode: 'artist', artist, center: { x: cx, y: cy }, nodes, byId: new Map(nodes.map(n => [n.id, n])), slices, max, min, hidden, emphasis: k,
    radius: { 1: R_OUT + 10 }, rIn: R_IN, rOut: R_OUT,
    bounds: { x: cx - half, y: cy - half, width: 2 * half, height: 2 * half }, width: 2 * outer, height: 2 * outer,
    vinyl: { color: LABEL, labelR: R_IN * 0.62, hole: true, print: `BRANCH ✦ SIDE B ✦ ${artist.name.toUpperCase()} ✦ MUSICBRAINZ GENRES ✦ ` },
  };
}

// Middle of the widest angular gap between genres (going round the circle); straight up
// when there are no genres.
function widestGap(angles) {
  if (!angles.length) return -Math.PI / 2;
  const sorted = angles.map(a => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b);
  let best = { size: -1, mid: -Math.PI / 2 };
  sorted.forEach((a, i) => {
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + 2 * Math.PI, size = next - a;
    if (size > best.size) best = { size, mid: a + size / 2 };
  });
  return best.mid;
}

// Label and dot boxes (rotated rectangles, relative to the record's centre) and their
// overlap test (separating axes). Exported for the tests.
const cxy0 = { x: 0, y: 0 };
export function labelBox(n, c, k) {
  const w = (n.genre.name.length + String(n.count).length + 1.5) * 0.52 * LABEL_SIZE * k, h = LABEL_SIZE * k * 0.9;
  const r0 = n.r + n.size + 6 * k, u = [Math.cos(n.angle), Math.sin(n.angle)], v = [-u[1], u[0]];
  return { n, c: [c.x + (r0 + w / 2) * u[0], c.y + (r0 + w / 2) * u[1]], u, v, hw: w / 2, hh: h / 2 };
}
export const dotBox = (n, c, k) => { const u = [Math.cos(n.angle), Math.sin(n.angle)]; return { n, dot: true, c: [c.x + n.dx, c.y + n.dy], u, v: [-u[1], u[0]], hw: n.size, hh: n.size }; };
const project = (b, ax) => { const c = b.c[0] * ax[0] + b.c[1] * ax[1], e = b.hw * Math.abs(b.u[0] * ax[0] + b.u[1] * ax[1]) + b.hh * Math.abs(b.v[0] * ax[0] + b.v[1] * ax[1]); return [c - e, c + e]; };
export const boxesOverlap = (a, b) => [a.u, a.v, b.u, b.v].every(ax => { const p = project(a, ax), q = project(b, ax); return p[1] > q[0] + 0.5 && q[1] > p[0] + 0.5; });

const arcPath = (cx, cy, r0, r1, a0, a1) => {
  const p = (r, a) => `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`, large = a1 - a0 > Math.PI ? 1 : 0;
  if (a1 - a0 >= 2 * Math.PI - 1e-6) return `M${cx + r1},${cy} A${r1},${r1} 0 1,1 ${cx - r1},${cy} A${r1},${r1} 0 1,1 ${cx + r1},${cy} M${cx + r0},${cy} A${r0},${r0} 0 1,0 ${cx - r0},${cy} A${r0},${r0} 0 1,0 ${cx + r0},${cy}Z`;
  return `M${p(r1, a0)} A${r1},${r1} 0 ${large},1 ${p(r1, a1)} L${p(r0, a1)} A${r0},${r0} 0 ${large},0 ${p(r0, a0)}Z`;
};

export const artistView = {
  id: 'artist',
  title: 'SIDE B / ARTIST FINGERPRINT',
  fit: true, minScale: 0.3, maxFit: 1.25,
  legend: '<span>Slice: a top-level family’s share of the artist’s genre votes (adds up to 100%; hover a slice, or see the list in the window)</span><span>Nearer the label: more MusicBrainz votes for that genre</span><span>Dot area: proportional to votes</span><span class="radial-hint">Click a genre to flip back to side A and travel there</span>',
  layout: (graph, { model, artist }) => layoutArtist(model, artist),
  listed: layout => layout.nodes.map(n => n.genre),
  countText: layout => `${layout.artist.name} · ${layout.nodes.length} ${layout.nodes.length === 1 ? 'genre' : 'genres'} in ${layout.slices.length} ${layout.slices.length === 1 ? 'family' : 'families'}`,
  note: (graph, layout) => layout.nodes.length
    ? `The genres MusicBrainz users have tagged ${layout.artist.name} with, grouped by top-level genre. Each slice is that family's share of the votes: ${layout.slices.map(sl => `${sl.name} ${sl.percent}%`).join(', ')}. The closer a genre sits to the label, the more votes it has (most: ${layout.max}); a dot's area is proportional to its votes${layout.nodes.some(n => !n.label) ? ' (where a thin slice is crowded, the weakest genres show their name on hover)' : ''}${layout.nodes.some(n => n.count / layout.max < (DOT.min / DOT.max) ** 2) ? ` (dots for very few votes are kept at a minimum size so they stay visible)` : ''}.${layout.hidden ? ` ${layout.hidden} genres with a single vote are left out.` : ''} Click a genre to go to it on side A.`
    : `MusicBrainz has no genre votes for ${layout.artist.name} yet. Anyone with a MusicBrainz account can add them on the artist's page.`,

  draw({ defs, world, layout, model }) {
    const { x: cx, y: cy } = layout.center, k = layout.emphasis;
    world.append(drawVinyl(defs, layout, model));
    const guides = svgElement('g', { class: 'artist-guides' });
    // Family slices: a faint wedge per family. Their names and shares are not printed on the
    // record (a thin slice has no room, and labelling only some would be inconsistent); the
    // window lists every family with its colour and share, and hovering a slice or a row
    // highlights the family in both and shows its name, share and votes (see highlightFamily).
    for (const s of layout.slices) {
      const wedge = svgElement('path', { d: arcPath(cx, cy, layout.rIn - 28, layout.rOut + 26, s.start, s.end), class: 'artist-slice', 'data-family': s.id,
        fill: s.color, 'fill-opacity': 0.07, stroke: s.color, 'stroke-opacity': 0.35, 'stroke-width': 1 });
      guides.append(wedge);
    }
    // Vote scale: rings for the most and the fewest votes, labelled along the ring in the
    // widest gap between genres, so no genre's label runs over them.
    const votes = n => `${n} ${n === 1 ? 'vote' : 'votes'}`;
    const gapAngle = widestGap(layout.nodes.map(n => n.angle));
    for (const [r, text] of layout.max === layout.min ? [[layout.rIn, votes(layout.max)]] : [[layout.rIn, votes(layout.max)], [layout.rOut, votes(layout.min)]]) {
      guides.append(svgElement('circle', { cx, cy, r, class: 'artist-scale' }));
      const size = 9.5 * k, lower = Math.sin(gapAngle) > 0, rr = r + (lower ? size * 0.9 : 4);   // glyphs just outside the ring line
      const x = cx + rr * Math.cos(gapAngle), y = cy + rr * Math.sin(gapAngle);
      guides.append(svgElement('text', { x, y, class: 'artist-scale-label', 'font-size': size, 'text-anchor': 'middle',
        transform: `rotate(${deg(gapAngle) + (lower ? -90 : 90)} ${x} ${y})` }, text));
    }
    world.append(guides);

    const nodes = svgElement('g', { class: 'nodes' });
    for (const n of layout.nodes) {
      const left = Math.cos(n.angle) < -1e-9;
      const g = svgElement('g', { class: 'graph-node artist-node', 'data-id': n.id, 'data-family': n.family, transform: `translate(${n.x},${n.y})`, 'aria-hidden': 'true' });
      g.append(svgElement('circle', { class: 'hit-area', r: Math.max(n.size + 6, 10), fill: 'transparent' }));
      g.append(svgElement('circle', { class: 'node-dot', r: n.size, fill: n.color, 'fill-opacity': 0.85, stroke: n.color, 'stroke-width': 1.4 }));
      const label = svgElement('text', { class: 'graph-label', x: left ? -n.size - 6 * k : n.size + 6 * k, y: 4 * k, 'text-anchor': left ? 'end' : 'start',
        transform: `rotate(${deg(n.angle) + (left ? 180 : 0)})`, fill: '#e5e4d4', 'font-size': LABEL_SIZE * k });
      if (!n.label) label.classList.add('label-hidden');
      label.append(document.createTextNode(n.genre.name));
      label.append(svgElement('tspan', { class: 'radial-more', dx: 5 * k, 'font-size': 10 * k }, String(n.count)));
      g.append(label);
      nodes.append(g);
    }
    world.append(nodes);
    // The artist's name on the paper label, sized to stay inside it (two lines for a long
    // name with a space in it).
    const fit = layout.vinyl.labelR * 1.6, words = layout.artist.name.split(' ');
    const sizeFor = text => Math.min(24 * k, fit / (Math.max(4, text.length) * 0.55));
    let lines = [layout.artist.name];
    if (sizeFor(layout.artist.name) < 15 && words.length > 1) {
      let best = 1;
      for (let i = 1; i < words.length; i++) if (Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length) < Math.abs(words.slice(0, best).join(' ').length - words.slice(best).join(' ').length)) best = i;
      lines = [words.slice(0, best).join(' '), words.slice(best).join(' ')];
    }
    const size = Math.min(...lines.map(sizeFor));
    const name = svgElement('text', { x: cx, y: cy + 2 - (lines.length - 1) * size * 0.55, class: 'artist-name', 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': size });
    lines.forEach((line, i) => name.append(svgElement('tspan', { x: cx, dy: i ? size * 1.1 : 0 }, line)));
    world.append(name);
    if (!layout.nodes.length) world.append(svgElement('text', { x: cx, y: cy + R_IN + 30, class: 'artist-empty', 'text-anchor': 'middle' }, 'No genres tagged in MusicBrainz yet'));
  },

  highlight(world, layout, id) {
    for (const g of world.querySelectorAll('.artist-node')) {
      g.classList.toggle('selected-node', g.dataset.id === id);
      g.style.opacity = !id || !layout.byId.has(id) || g.dataset.id === id ? '' : '.35';
    }
  },

  // One family stands out: its slice brighter, the other slices and their genres faded
  // ('' clears it). Used when hovering a slice or a row in the window's share list.
  highlightFamily(world, familyId) {
    for (const wedge of world.querySelectorAll('.artist-slice')) {
      const on = wedge.dataset.family === familyId;
      wedge.setAttribute('fill-opacity', on ? 0.2 : familyId ? 0.03 : 0.07);
      wedge.setAttribute('stroke-opacity', on ? 0.9 : familyId ? 0.15 : 0.35);
    }
    for (const g of world.querySelectorAll('.artist-node')) g.classList.toggle('family-faded', !!familyId && g.dataset.family !== familyId);
  },
};
