// Radial drill-down view: click a genre to move it to the centre. Genres that stay on
// screen glide from their old to their new position (Yee et al. 2001), new ones grow out
// of the centre. Same interface as the other views, plus centerOnSelect.
import { layoutRadial, LABEL_SIZE, NODE_DOT, CENTER_DOT } from './radial.js';
import { svgElement } from './sugiyama-view.js';

const INCOMING = '#f0bd75', OUTGOING = '#73d0c3';
// Line style shows the kind of relation, colour and arrowhead its direction.
const DASH = { parent: 'none', subgenre: 'none', component: '7 4', fusion: '7 4', influencedBy: '1.5 4', influenced: '1.5 4' };
const VERB = { parent: 'has subgenre', subgenre: 'has subgenre', component: 'is part of the fusion genre', fusion: 'is part of the fusion genre', influencedBy: 'influenced', influenced: 'influenced' };
const deg = rad => rad * 180 / Math.PI;
let previous = new Map();   // id -> { dx, dy } relative to the centre, from the last drawing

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
  entry: null,
  legend: `<span><i class="line-key"></i>Subgenre</span><span><i class="line-key line-dashed"></i>Fusion</span><span><i class="line-key line-dotted"></i>Influence</span><span><i class="bundle-key" style="background:${INCOMING}"></i>Arrow into the centre genre</span><span><i class="bundle-key" style="background:${OUTGOING}"></i>Arrow out of it</span><span class="radial-hint">+N: more branches below</span>`,
  layout: (graph, { model, center, families, query }) => layoutRadial(model, { center, families, query }),
  listed: layout => layout.nodes.map(n => n.genre),
  countText: layout => {
    const n = (count, [one, many]) => `${count} ${count === 1 ? one : many}`;
    if (layout.mode === 'focus') return `${layout.focus.name} · ${layout.groups.map(g => n(g.ids.length, g.count)).join(' · ') || 'no links'}`;
    return layout.mode === 'matches' ? n(layout.nodes.length, ['matching genre', 'matching genres']) : n(layout.nodes.length, ['top-level genre', 'top-level genres']);
  },
  note: (graph, layout) => layout.mode === 'focus'
    ? `The centre genre's neighbourhood. Inner ring: its parents and fusion components (at the top), then its subgenres and the fusion genres it is part of. Outer ring: genres that influenced it and genres it influenced. Arrows point from parent to subgenre, from component to fusion genre and from influencer to influenced; hover a line for the relation. Click any genre to move it to the centre; use the trail above the chart to go back.`
    : `Each dot is a top-level genre, sized by how many genres sit below it. Click one to start exploring, or search to pick any genre. Main-genre buttons filter this ring.`,

  draw({ defs, world, layout, model }) {
    const { x: cx, y: cy } = layout.center, k = layout.emphasis ?? 1;
    for (const [id, color] of [['radial-arrow-in', INCOMING], ['radial-arrow-out', OUTGOING]]) {
      const marker = svgElement('marker', { id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 9 * k, markerHeight: 9 * k, markerUnits: 'userSpaceOnUse', orient: 'auto' });
      marker.append(svgElement('path', { d: 'M0,0 L10,5 L0,10 Z', fill: color }));
      defs.append(marker);
    }
    const guides = svgElement('g', { class: 'radial-guides' });
    for (const r of new Set(Object.values(layout.radius))) if (layout.nodes.length) guides.append(svgElement('circle', { cx, cy, r, class: 'radial-ring' }));
    world.append(guides);

    const edges = svgElement('g', { class: 'edges radial-edges' });
    for (const e of layout.edges) {
      const influence = e.kind === 'influencedBy' || e.kind === 'influenced', width = (influence ? 1.6 : 1.8) * Math.sqrt(k);
      const path = svgElement('path', { d: e.d, class: 'graph-edge radial-edge', fill: 'none', stroke: e.direction === 'in' ? INCOMING : OUTGOING,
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
      const g = n.genre, color = model.colorOf(g), isCenter = n.ring === 0, left = Math.cos(n.angle) < -1e-9;
      const group = svgElement('g', { class: `graph-node radial-node${isCenter ? ' radial-center' : ''}`, 'data-id': g.id, transform: `translate(${n.x},${n.y})`, 'aria-hidden': 'true' });
      // Overview dots grow with branch size, capped so neighbours never overlap (the +N label gives the exact count).
      const size = layout.mode === 'overview' ? Math.min(7.5, 2.5 + Math.sqrt(familySize.get(g.id) || 1) * .45) * k : (isCenter ? CENTER_DOT : NODE_DOT) * k;
      group.append(svgElement('circle', { class: 'hit-area', r: Math.max(size + 6, 10), fill: 'transparent' }));
      group.append(svgElement('circle', { class: 'node-dot', r: size, fill: isCenter || g.level === 0 ? color : '#172019', stroke: color, 'stroke-width': 1.6 }));
      if (isCenter) {
        group.append(svgElement('text', { class: 'graph-label radial-center-label', y: -size - 12 * k, 'text-anchor': 'middle', fill: color, 'font-size': 22 * k }, g.name));
      } else {
        const more = layout.mode === 'overview' ? familySize.get(g.id) : model.children.get(g.id).filter(id => id !== layout.focus?.id).length;
        const label = svgElement('text', { class: 'graph-label', x: left ? -size - 6 * k : size + 6 * k, y: 4 * k, 'text-anchor': left ? 'end' : 'start', transform: `rotate(${deg(n.angle) + (left ? 180 : 0)})`, fill: g.level === 0 ? color : '#e5e4d4', 'font-size': LABEL_SIZE * k, 'font-weight': g.level === 0 ? 700 : 400 });
        label.append(document.createTextNode(g.name));
        if (more) label.append(svgElement('tspan', { class: 'radial-more', dx: 5 * k, 'font-size': 10 * k }, `+${more}`));
        group.append(label);
      }
      nodes.append(group);
      // Animate from the previous position (relative to the centre) or grow out of the centre.
      const entry = radialView.entry, at = { dx: n.dx, dy: n.dy };
      const from = !entry ? previous.get(g.id) ?? { dx: 0, dy: 0, fresh: true }
        : g.id === entry.keep ? at : entry.mode === 'appear' ? { ...at, fresh: true } : { dx: 0, dy: 0, fresh: true };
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
    for (const group of world.querySelectorAll('.radial-node')) group.classList.toggle('selected-node', group.dataset.id === id);
  },
};

