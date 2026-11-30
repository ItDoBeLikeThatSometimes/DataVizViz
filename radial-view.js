// Radial drill-down view: click a genre to move it to the centre. Genres that stay on
// screen glide from their old to their new position (Yee et al. 2001), new ones grow out
// of the centre. Side B (artist-side.js) has the same interface.
import { layoutRadial, LABEL_SIZE, NODE_DOT, CENTER_DOT, HOME_ID } from './radial.js';
import { NO_PARENT_FAMILY, OTHER_COLOR } from './genres.js';
import { svgElement } from './svg.js';

// Arrow colours: amber into the centre genre, teal out of it (original colours). In the
// relation mode (colour-blind safe) direction is told by lightness instead, so it never
// looks like a family colour and survives every kind of colour blindness: light into the
// centre, mid grey out of it.
const ARROWS = { hue: { in: '#f0bd75', out: '#73d0c3' }, lightness: { in: '#ece6d6', out: '#8e9a8a' } };
const arrows = model => ARROWS[(model?.colorMode ?? 'original') === 'original' ? 'hue' : 'lightness'];
// A genre's colour and fill. Normally top-level genres are filled and the rest hollow. In
// the relation mode the drill-down only tells "same family as the centre genre" (filled, in
// its colour) from "another family" (hollow, grey, dimmer label), by fill and lightness
// rather than hue; without a centre (the overview, search matches) colour has no job there
// and every genre is grey.
function nodeStyle(g, layout, model, isCenter, clash = new Set()) {
  if (model.colorMode !== 'relation') {
    if (clash.has(g.family)) return { color: OTHER_COLOR, filled: false, label: '#98a294' };
    const color = model.colorOf(g);
    return { color, filled: isCenter || g.level === 0, label: g.level === 0 ? color : '#e5e4d4' };
  }
  const centre = layout.focus;
  if (!centre) return { color: OTHER_COLOR, filled: true, label: OTHER_COLOR };
  const same = g.id === centre.id || g.familyIds.some(f => centre.familyIds.includes(f));
  return same ? { color: model.colorOf(centre), filled: true, label: '#e5e4d4' } : { color: OTHER_COLOR, filled: false, label: '#98a294' };
}
let legendModel = null;   // the model the legend's arrow colours follow (set when drawing)
let legendMode = '';      // the layout mode last drawn (the overview adds the size classes)
let legendClash = false;  // the last drawing greyed a family whose colour was already in use

// One colour means one family within a view. The original palette has 16 colours for 114
// families, so in a genre view two families can share one; then the more prominent keeps
// it (the centre genre's family first, then families with more genres in the view) and
// the other is drawn as a grey, hollow "other family". Returns the families greyed out.
export function clashingFamilies(layout, model) {
  if (model.colorMode !== 'original' || layout.mode === 'overview') return new Set();
  const count = new Map();
  for (const n of layout.nodes) if (n.genre) count.set(n.genre.family, (count.get(n.genre.family) ?? 0) + 1);
  const centre = layout.focus?.family;
  const order = [...count.keys()].sort((a, b) => (b === centre) - (a === centre) || count.get(b) - count.get(a) || String(a).localeCompare(String(b)));
  const owner = new Map(), clash = new Set();
  for (const f of order) {
    const color = model.colorOf({ family: f });   // families without a colour of their own share the neutral one
    if (owner.has(color)) clash.add(f); else owner.set(color, f);
  }
  return clash;
}

// Overview dot size: graduated symbols (classed, as in thematic cartography). The number of
// genres below a top-level genre spans 2–359, too wide for dots whose area is proportional
// (the smallest would be invisible), so the counts fall into four classes with clearly
// different sizes and a legend; size claims only "a larger class", and +N gives the exact
// number. Breaks at 5, 20 and 100 split the 114 families 68 · 30 · 12 · 4.
export const SIZE_CLASSES = [{ from: 2, label: '2–4', r: 2.6 }, { from: 5, label: '5–19', r: 4 }, { from: 20, label: '20–99', r: 5.6 }, { from: 100, label: '100+', r: 7.5 }];
export const sizeClass = count => SIZE_CLASSES.findLast(c => count >= c.from) ?? SIZE_CLASSES[0];
// Line style shows the kind of relation, colour and arrowhead its direction.
const DASH = { parent: 'none', subgenre: 'none', component: '7 4', fusion: '7 4', influencedBy: '1.5 4', influenced: '1.5 4' };
const VERB = { parent: 'has subgenre', subgenre: 'has subgenre', component: 'is part of the fusion genre', fusion: 'is part of the fusion genre', influencedBy: 'influenced', influenced: 'influenced' };
const deg = rad => rad * 180 / Math.PI;
let previous = new Map();   // id -> { dx, dy } relative to the centre, from the last drawing

// A vinyl record under the rings: the disc reaches just past the outermost ring, grooves
// are one repeating radial gradient, and the paper label inside the inner ring takes the
// centre genre's family colour (kept faint so the labels on top stay readable).
export const VINYL = { disc: '#050605', groove: '#e5dfcd', edge: '#3d4838', blank: '#b5a47c' };
// layout.vinyl (optional) overrides the label: { color, labelR, print, hole } (used by side B).
export function drawVinyl(defs, layout, model) {
  const { x: cx, y: cy } = layout.center, k = layout.emphasis ?? 1;
  const outerRing = Math.max(...layout.nodes.map(n => layout.radius[n.ring] ?? 0), layout.radius[1]);
  // The record spans everything drawn (labels included), as far as the fitted area allows.
  const side = layout.vinyl ?? {};
  const b = layout.bounds, R = Math.max(outerRing + 22 * k, b ? Math.min(b.width, b.height) / 2 - 2 : 0);
  const labelR = side.labelR ?? (layout.focus ? layout.radius[1] * 0.58 : Math.min(70, outerRing * 0.3));
  const color = side.color ?? (layout.focus ? model.colorOf(layout.focus) : VINYL.blank);
  const grooves = svgElement('radialGradient', { id: 'vinyl-grooves', gradientUnits: 'userSpaceOnUse', cx, cy, r: 4.5 * k, spreadMethod: 'repeat' });
  for (const [offset, opacity] of [[0, 0], [0.35, 0.07], [0.65, 0], [1, 0]]) grooves.append(svgElement('stop', { offset, 'stop-color': VINYL.groove, 'stop-opacity': opacity }));
  const sheen = svgElement('linearGradient', { id: 'vinyl-sheen', x1: 0, y1: 0, x2: 1, y2: 1 });
  for (const [offset, opacity] of [[0, 0], [0.3, 0.09], [0.5, 0], [0.7, 0.07], [1, 0]]) sheen.append(svgElement('stop', { offset, 'stop-color': '#ffffff', 'stop-opacity': opacity }));
  defs.append(grooves, sheen);

  const g = svgElement('g', { class: 'vinyl', 'aria-hidden': 'true' });
  g.append(svgElement('circle', { cx, cy, r: R, fill: VINYL.disc, stroke: VINYL.edge, 'stroke-width': 1.5 }));
  g.append(svgElement('circle', { cx, cy, r: R - 6 * k, fill: 'url(#vinyl-grooves)' }));
  g.append(svgElement('circle', { cx, cy, r: R, fill: 'url(#vinyl-sheen)' }));
  // Run-out area and paper label.
  g.append(svgElement('circle', { cx, cy, r: labelR + 10 * k, fill: VINYL.disc }));
  g.append(svgElement('circle', { cx, cy, r: labelR, fill: color, 'fill-opacity': 0.16, stroke: color, 'stroke-opacity': 0.45, 'stroke-width': 1.2 }));
  g.append(svgElement('circle', { cx, cy, r: labelR * 0.82, fill: 'none', stroke: color, 'stroke-opacity': 0.18, 'stroke-width': 0.8 }));
  // Printed text around the label edge; it turns with the record, so the spin is visible
  // (a real record's sheen stays still while the label turns).
  const printR = labelR * 0.88, size = labelR * 0.11;
  defs.append(svgElement('path', { id: 'vinyl-print-path', d: `M${cx - printR},${cy} a${printR},${printR} 0 1,1 ${2 * printR},0 a${printR},${printR} 0 1,1 ${-2 * printR},0` }));
  const family = layout.focus ? model.familyById.get(layout.focus.family)?.name ?? '' : 'All genres';
  const print = svgElement('text', { class: 'vinyl-print', fill: color, 'fill-opacity': 0.8, 'font-size': size, 'font-weight': 700, 'letter-spacing': size * 0.12 });
  print.append(svgElement('textPath', { href: '#vinyl-print-path', startOffset: '0' }, side.print ?? `BRANCH ✦ 33⅓ RPM ✦ ${family.toUpperCase()} ✦ MUSICBRAINZ ✦ SIDE A`));
  const spin = svgElement('g', { class: 'vinyl-spin', transform: `rotate(${spinner.angle} ${cx} ${cy})`, 'data-cx': cx, 'data-cy': cy, 'data-r': labelR });
  spin.append(print);
  // Two short bright arcs on the rim, opposite each other: easy to follow while turning.
  const arc = from => { const a = from * Math.PI / 180, b = a + 0.7, r = labelR * 0.985;
    return `M${cx + r * Math.cos(a)},${cy + r * Math.sin(a)} A${r},${r} 0 0,1 ${cx + r * Math.cos(b)},${cy + r * Math.sin(b)}`; };
  for (const from of [-60, 120]) spin.append(svgElement('path', { d: arc(from), fill: 'none', stroke: color, 'stroke-opacity': 0.85, 'stroke-width': Math.max(2, labelR * 0.05), 'stroke-linecap': 'round' }));
  g.append(spin);
  if (side.hole ?? !layout.focus) g.append(svgElement('circle', { cx, cy, r: 3.5, fill: '#111613', stroke: VINYL.edge }));   // spindle hole
  return g;
}

// The record turns at 33⅓ rpm (200°/s) while the view travels: clockwise when diving in,
// counter-clockwise when zooming out. Speed changes (and reversals) ease smoothly. The angle carries over between drawings, so a new level does not jump.
const spinner = { angle: 0, speed: 0, target: 0, last: 0, frame: 0 };
const RPM_33 = 200, SPIN_EASE = 0.35;   // degrees per second; seconds to reach ~63% of the target speed
function spinFrame(now) {
  const dt = Math.min(0.1, (now - (spinner.last || now)) / 1000);
  spinner.last = now;
  spinner.speed += (spinner.target - spinner.speed) * (1 - Math.exp(-dt / SPIN_EASE));
  spinner.angle = (spinner.angle + spinner.speed * dt) % 360;
  // The app lifts the label onto its own GPU layer (.vinyl-spin-layer), so turning it is a
  // compositor transform and the chart is not redrawn; a label left in a drawing turns too.
  for (const el of document.querySelectorAll('.vinyl-spin-layer')) el.style.transform = spinTransform();
  for (const el of document.querySelectorAll('#chart .vinyl-spin')) el.setAttribute('transform', `rotate(${spinner.angle} ${el.dataset.cx} ${el.dataset.cy})`);
  if (spinner.target || Math.abs(spinner.speed) > 0.5) spinner.frame = requestAnimationFrame(spinFrame);
  else { spinner.speed = 0; spinner.frame = 0; spinner.last = 0; }
}
/** The label's current turn, as a CSS transform (and its angle in degrees). */
export const spinTransform = () => `rotate(${spinner.angle}deg)`;
export const spinAngle = () => spinner.angle;
/** direction: 1 clockwise, -1 counter-clockwise, 0 (or false) stop. */
export function setSpinning(direction) {
  spinner.target = RPM_33 * Number(direction || 0);
  if (!spinner.frame) spinner.frame = requestAnimationFrame(spinFrame);
}

// "All genres": a small record in the parent slot of a genre with nothing above it.
// Clicking it travels back out to the overview of all top-level genres.
function homeNode(n, k, model) {
  const left = Math.cos(n.angle) < -1e-9, size = NODE_DOT * 1.5 * k, gold = VINYL.blank;
  const group = svgElement('g', { class: 'graph-node radial-node radial-home', 'data-id': HOME_ID, transform: `translate(${n.x},${n.y})`, 'aria-hidden': 'true' });
  group.append(svgElement('circle', { class: 'hit-area', r: size + 8, fill: 'transparent' }));
  group.append(svgElement('circle', { class: 'node-dot', r: size, fill: VINYL.disc, stroke: gold, 'stroke-width': 1.6 }));
  group.append(svgElement('circle', { r: size * 0.45, fill: gold, 'fill-opacity': 0.35 }));
  group.append(svgElement('circle', { r: 1.4 * k, fill: gold }));
  const label = svgElement('text', { class: 'graph-label', x: left ? -size - 6 * k : size + 6 * k, y: 4 * k, 'text-anchor': left ? 'end' : 'start', transform: `rotate(${deg(n.angle) + (left ? 180 : 0)})`, fill: gold, 'font-size': LABEL_SIZE * k, 'font-weight': 700 });
  label.append(document.createTextNode('All genres'));
  const top = model.families.filter(f => f.id !== NO_PARENT_FAMILY).length;
  label.append(svgElement('tspan', { class: 'radial-more', dx: 5 * k, 'font-size': 10 * k }, `+${top}`));
  group.append(label);
  return group;
}

export const radialView = {
  id: 'radial',
  title: 'RADIAL DRILL-DOWN',
  fit: true,
  minScale: 0.3,
  maxFit: 1.25,  // fit-to-content may enlarge a small neighbourhood a little
  centerOnSelect: true,
  // Set before a render to replace the glide for one drawing (used by the search walk):
  //   { keep: id, mode: 'expand' }  every genre but `keep` grows out of the centre
  //   { keep: id, mode: 'appear' }  every genre but `keep` fades in where it stands
  //   { keep: id, mode: 'still' }   everything is drawn in place at once, without fades
  //                                 (for the GPU zoom-out, which needs a static image)
  entry: null,
  get legend() {
    const a = arrows(legendModel), relation = legendModel?.colorMode === 'relation';
    return `<span><i class="line-key"></i>Subgenre</span><span><i class="line-key line-dashed"></i>Fusion</span><span><i class="line-key line-dotted"></i>Influence</span><span><i class="arrow-key" style="background:${a.in}"></i>Arrow into the centre genre</span><span><i class="arrow-key" style="background:${a.out}"></i>Arrow out of it</span>${relation ? `<span><i class="family-key"></i>Same family as the centre</span><span><i class="family-key family-key-other"></i>Another family</span>` : ''}${legendClash ? `<span><i class="family-key family-key-other"></i>Another family whose colour is already used here</span>` : ''}${legendMode === 'overview' ? `<span class="size-key">Subgenres:${SIZE_CLASSES.map(c => `<span class="size-step"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="${c.r}"/></svg>${c.label}</span>`).join('')}</span>` : ''}<span class="radial-hint">+N: more branches below</span>`;
  },
  layout: (graph, { model, center, families, query }) => layoutRadial(model, { center, families, query }),
  listed: layout => layout.nodes.map(n => n.genre),
  countText: layout => {
    const n = (count, [one, many]) => `${count} ${count === 1 ? one : many}`;
    if (layout.mode === 'focus') return `${layout.focus.name} · ${layout.groups.filter(g => g.key !== 'home').map(g => n(g.ids.length, g.count)).join(' · ') || 'no links'}`;
    return layout.mode === 'matches' ? n(layout.nodes.length, ['matching genre', 'matching genres']) : n(layout.nodes.length, ['top-level genre', 'top-level genres']);
  },
  note: (graph, layout) => layout.mode === 'focus'
    ? `The centre genre's neighbourhood. Inner ring: its parents and fusion components (at the top), then its subgenres and the fusion genres it is part of. Outer ring: genres that influenced it and genres it influenced. Arrows point from parent to subgenre, from component to fusion genre and from influencer to influenced; hover a line for the relation. Click any genre to move it to the centre; use the trail above the chart to go back.`
    : `Each dot is a top-level genre. Its size shows how many genres sit below it, in four classes (2–4, 5–19, 20–99, 100+; see the legend); +N gives the exact number. In the original colours the 16 hues repeat around this ring (every dot is its own top-level genre, named by its label; same colours are 16 places apart), so here colour does not mean a shared group. Click one to start exploring, or search to pick any genre. Main-genre buttons filter this ring.`,

  draw({ defs, world, layout, model }) {
    if (radialView.entry?.mode === 'still') world.classList.add('radial-still');
    const { x: cx, y: cy } = layout.center, k = layout.emphasis ?? 1;
    legendModel = model; legendMode = layout.mode;
    const clash = clashingFamilies(layout, model);
    legendClash = clash.size > 0;
    const arrow = arrows(model);
    for (const [id, color] of [['radial-arrow-in', arrow.in], ['radial-arrow-out', arrow.out]]) {
      const marker = svgElement('marker', { id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 9 * k, markerHeight: 9 * k, markerUnits: 'userSpaceOnUse', orient: 'auto' });
      marker.append(svgElement('path', { d: 'M0,0 L10,5 L0,10 Z', fill: color }));
      defs.append(marker);
    }
    world.append(drawVinyl(defs, layout, model));
    // Each ring is a smooth "track gap" in the grooves with a thin line, so the rings the
    // genres sit on stay visible over the record.
    const guides = svgElement('g', { class: 'radial-guides' });
    // Just wider than the largest dot on it (overview dots up to 7.5, others NODE_DOT, times k).
    const track = (2 * (layout.mode === 'overview' ? 7.5 : NODE_DOT) + 3) * k;
    for (const ring of new Set(layout.nodes.map(n => n.ring).filter(Boolean))) {
      const r = layout.radius[ring];
      guides.append(svgElement('circle', { cx, cy, r, class: 'radial-track', 'stroke-width': track }));
      guides.append(svgElement('circle', { cx, cy, r, class: 'radial-ring' }));
    }
    world.append(guides);

    const edges = svgElement('g', { class: 'edges radial-edges' });
    for (const e of layout.edges) {
      const influence = e.kind === 'influencedBy' || e.kind === 'influenced', width = (influence ? 1.6 : 1.8) * Math.sqrt(k);
      const path = svgElement('path', { d: e.d, class: 'graph-edge radial-edge', fill: 'none', stroke: arrow[e.direction],
        'stroke-width': width, 'stroke-opacity': influence ? .7 : .8, 'stroke-linecap': 'round',
        'stroke-dasharray': DASH[e.kind] === 'none' ? 'none' : DASH[e.kind].split(' ').map(v => v * Math.sqrt(k)).join(' '),
        'marker-end': `url(#radial-arrow-${e.direction})`, 'data-source': e.source, 'data-target': e.target, 'data-kind': e.kind });
      path.append(svgElement('title', {}, `${model.byId.get(e.source).name} ${VERB[e.kind]} ${model.byId.get(e.target).name}`));
      edges.append(path);
    }
    world.append(edges);

    const familySize = new Map(model.families.map(f => [f.id, f.count]));
    const nodes = svgElement('g', { class: 'nodes' }), moves = [];
    for (const n of layout.nodes) {
      if (n.id === HOME_ID) { nodes.append(homeNode(n, k, model)); moves.push([nodes.lastChild, n]); continue; }
      const g = n.genre, isCenter = n.ring === 0, left = Math.cos(n.angle) < -1e-9, style = nodeStyle(g, layout, model, isCenter, clash), color = style.color;
      const group = svgElement('g', { class: `graph-node radial-node${isCenter ? ' radial-center' : ''}`, 'data-id': g.id, transform: `translate(${n.x},${n.y})`, 'aria-hidden': 'true' });
      // Relation mode without a centre (overview, search ring): every genre is grey, and
      // hovering one shows it in its family colour (see highlight).
      if (model.colorMode === 'relation' && !layout.focus) group.style.setProperty('--hue', model.colorOf(g));
      // Overview dots grow with branch size, capped so neighbours never overlap (the +N label gives the exact count).
      const size = layout.mode === 'overview' ? sizeClass(familySize.get(g.id) || 0).r * k : (isCenter ? CENTER_DOT : NODE_DOT) * k;
      group.append(svgElement('circle', { class: 'hit-area', r: Math.max(size + 6, 10), fill: 'transparent' }));
      group.append(svgElement('circle', { class: 'node-dot', r: size, fill: style.filled ? color : '#172019', stroke: color, 'stroke-width': 1.6 }));
      if (isCenter) {
        group.append(svgElement('text', { class: 'graph-label radial-center-label', y: -size - 12 * k, 'text-anchor': 'middle', fill: color, 'font-size': 22 * k }, g.name));
      } else {
        const more = layout.mode === 'overview' ? familySize.get(g.id) : model.children.get(g.id).filter(id => id !== layout.focus?.id).length;
        const label = svgElement('text', { class: 'graph-label', x: left ? -size - 6 * k : size + 6 * k, y: 4 * k, 'text-anchor': left ? 'end' : 'start', transform: `rotate(${deg(n.angle) + (left ? 180 : 0)})`, fill: style.label, 'font-size': LABEL_SIZE * k, 'font-weight': g.level === 0 ? 700 : 400 });
        label.append(document.createTextNode(g.name));
        if (more) label.append(svgElement('tspan', { class: 'radial-more', dx: 5 * k, 'font-size': 10 * k }, `+${more}`));
        group.append(label);
      }
      nodes.append(group);
      // Animate from the previous position (relative to the centre) or grow out of the centre.
      const entry = radialView.entry, at = { dx: n.dx, dy: n.dy };
      const from = !entry ? previous.get(g.id) ?? { dx: 0, dy: 0, fresh: true }
        : g.id === entry.keep || entry.mode === 'still' ? at : entry.mode === 'appear' ? { ...at, fresh: true } : { dx: 0, dy: 0, fresh: true };
      group.style.transform = `translate(${cx + from.dx}px, ${cy + from.dy}px)`;
      if (from.fresh) group.style.opacity = '0';
      moves.push([group, n]);
    }
    world.append(nodes);
    radialView.entry = null;
    previous = new Map(layout.nodes.map(n => [n.id, { dx: n.dx, dy: n.dy }]));
    world.getBoundingClientRect();   // commit start positions before transitioning
    requestAnimationFrame(() => { for (const [group, n] of moves) { group.style.transform = `translate(${n.x}px, ${n.y}px)`; group.style.opacity = ''; } });
  },

  highlight(world, layout, id) {
    const active = id && layout.byId.has(id) && id !== layout.focus?.id;
    for (const path of world.querySelectorAll('.radial-edge')) {
      const on = !active || path.dataset.source === id || path.dataset.target === id;
      path.style.opacity = on ? '1' : '.15';
      if (active && on) path.style.strokeOpacity = '1'; else path.style.strokeOpacity = '';
    }
    for (const group of world.querySelectorAll('.radial-node')) {
      group.classList.toggle('selected-node', group.dataset.id === id);
      if (group.style.getPropertyValue('--hue')) group.classList.toggle('hue-on', group.dataset.id === id);
    }
  },
};

