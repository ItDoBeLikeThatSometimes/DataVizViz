// Radial hierarchical edge bundling view. Same interface as sugiyama-view.js.
import { layoutBundling, basisPath } from './bundling.js';
import { svgElement } from './sugiyama-view.js';
import { NO_PARENT_FAMILY } from './genres.js';

const INCOMING = '#f0bd75';   // links into the highlighted genre: what it draws from
const OUTGOING = '#73d0c3';   // links out of it: what it led to
const STYLE = {
  influence: { width: 1, opacity: .32 },
  fusion: { width: 1.7, opacity: .7 },
  subgenre: { width: 1.7, opacity: .7 },
};
const deg = rad => rad * 180 / Math.PI;

export const bundlingView = {
  id: 'bundling',
  title: 'EDGE BUNDLING / RADIAL VIEW',
  fit: true,          // open zoomed out so the whole circle is visible
  minScale: 0.08,
  linkCount: layout => `${layout.edges.length} bundled cross-links`,
  legend: `<span><i class="bundle-key bundle-influence"></i>Influence (coloured by the influencing genre)</span><span><i class="bundle-key bundle-fusion"></i>Fusion / extra subgenre parent</span><span><i class="bundle-key" style="background:${INCOMING}"></i>Into selected genre</span><span><i class="bundle-key" style="background:${OUTGOING}"></i>Out of selected genre</span>`,
  note: (graph, layout) => {
    const count = kind => layout.edges.filter(e => e.kind === kind).length;
    return `Genres sit on the circle in subgenre-tree order, so each top-level genre's branch is one arc (coloured band). Curves are cross-links: <strong>${count('influence')}</strong> influences, <strong>${count('fusion')}</strong> fusions and <strong>${count('subgenre')}</strong> extra subgenre parents, routed through the tree and bundled with strength ${layout.beta.toFixed(2)}. Hover or click a genre to see its links.`;
  },
  layout: (graph, { model, beta, influences } = {}) => layoutBundling(graph, { model, beta, influences }),

  draw({ world, layout, model }) {
    const { center: c, radius: R } = layout;

    // Family bands just inside the circle.
    const bands = svgElement('g', { class: 'bundle-bands' });
    for (const arc of layout.arcs) {
      const r = R - 10, large = arc.end - arc.start > Math.PI ? 1 : 0;
      const a = { x: c.x + r * Math.cos(arc.start), y: c.y + r * Math.sin(arc.start) }, b = { x: c.x + r * Math.cos(arc.end), y: c.y + r * Math.sin(arc.end) };
      const color = arc.id === NO_PARENT_FAMILY ? model.familyById.get(NO_PARENT_FAMILY)?.color : model.colorOf(model.byId.get(arc.id));
      const band = svgElement('path', { d: `M${a.x},${a.y}A${r},${r} 0 ${large} 1 ${b.x},${b.y}`, fill: 'none', stroke: color, 'stroke-width': 5, 'stroke-opacity': .75, class: 'bundle-band' });
      band.append(svgElement('title', {}, `${arc.name}: ${arc.size} genres`));
      bands.append(band);
    }
    world.append(bands);

    const edges = svgElement('g', { class: 'edges' });
    for (const e of layout.edges) {
      const style = STYLE[e.kind], color = e.kind === 'influence' ? model.colorOf(model.byId.get(e.source)) : '#e1e8cc';
      const path = svgElement('path', { d: basisPath(e.points), class: 'graph-edge bundle-edge', fill: 'none', stroke: color, 'stroke-width': style.width, 'stroke-opacity': style.opacity,
        'data-source': e.source, 'data-target': e.target, 'data-kind': e.kind, 'data-color': color, 'data-opacity': style.opacity });
      const verb = { influence: 'influenced', fusion: 'is a component of', subgenre: 'is also a parent of' }[e.kind];
      path.append(svgElement('title', {}, `${model.byId.get(e.source).name} ${verb} ${model.byId.get(e.target).name}`));
      edges.append(path);
    }
    world.append(edges);

    const nodes = svgElement('g', { class: 'nodes' });
    for (const n of layout.nodes) {
      const left = Math.cos(n.angle) < 0, top = n.level === 0, color = model.colorOf(n);
      const group = svgElement('g', { class: 'graph-node bundle-node', 'data-id': n.id, transform: `translate(${n.x},${n.y}) rotate(${deg(n.angle) + (left ? 180 : 0)})`, 'aria-hidden': 'true' });
      group.append(svgElement('circle', { class: 'hit-area', r: 7, fill: 'transparent' }));
      group.append(svgElement('circle', { class: 'node-dot', r: top ? 3.5 : 2.5, fill: top ? color : '#172019', stroke: color, 'stroke-width': 1.2 }));
      group.append(svgElement('text', { class: 'graph-label', x: left ? -8 : 8, y: 4, 'text-anchor': left ? 'end' : 'start', fill: top ? color : '#d6d7c6', 'font-size': 11, 'font-weight': top ? 700 : 400 }, n.name));
      nodes.append(group);
    }
    world.append(nodes);
  },

  highlight(world, layout, id) {
    const active = id && layout.byId.has(id);
    const neighbours = new Set(active ? [id] : []);
    for (const path of world.querySelectorAll('.bundle-edge')) {
      const { source, target } = path.dataset;
      const into = active && target === id, out = active && source === id;
      if (into) neighbours.add(source); if (out) neighbours.add(target);
      path.setAttribute('stroke', into ? INCOMING : out ? OUTGOING : path.dataset.color);
      path.setAttribute('stroke-opacity', !active ? path.dataset.opacity : into || out ? .95 : .04);
      if (into || out) path.parentNode.appendChild(path);          // draw on top
    }
    for (const group of world.querySelectorAll('.bundle-node')) {
      const on = !active || neighbours.has(group.dataset.id);
      group.style.opacity = on ? '1' : '.3';
      group.classList.toggle('selected-node', group.dataset.id === id);
      group.querySelector('.graph-label').style.fontWeight = active && neighbours.has(group.dataset.id) ? 700 : '';
    }
  },
};
