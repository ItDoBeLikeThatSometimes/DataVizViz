// Draws a Sugiyama layout into an SVG group. A view has three entry points:
//   layout(graph, options)                  -> positioned layout with width/height
//   draw({ defs, world, layout, graph, model })
//   highlight(world, layout, id)            -> emphasise id with its ancestors and descendants
// app.js only talks to a view through these, so another view can replace this one.
import { layoutSugiyama } from './sugiyama.js';

const NS = 'http://www.w3.org/2000/svg';
export function svgElement(tag, attrs = {}, content) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (content !== undefined) element.textContent = content;
  return element;
}
const label = (parent, content, attrs) => parent.appendChild(svgElement('text', attrs, content));

export const sugiyamaView = {
  id: 'sugiyama',
  title: 'SUGIYAMA / LAYERED VIEW',
  legend: '<span><i class="solid-edge-key"></i>Subgenre of</span><span><i class="derived-edge-key"></i>Fusion of (component genre)</span>',
  note: (graph, layout, state) => `Solid arrows: <strong>subgenre of</strong>. Dashed arrows run from the genres a <strong>fusion</strong> genre combines. Influences are listed in genre details (switch to edge bundling to see them drawn).${state.hideImplied ? ' Links already implied by a longer path are hidden; details still list them.' : ''} Crossings: ${layout.beforeCrossings ?? 0} → ${layout.afterCrossings ?? 0}.`,
  layout: (graph, { direction = 'down' } = {}) => layoutSugiyama(graph, { direction }),

  draw({ defs, world, layout, graph, model }) {
    for (const family of model.families) {
      const marker = svgElement('marker', { id: `arrow-${family.id}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' });
      marker.append(svgElement('path', { d: 'M0,0 L10,5 L0,10 Z', fill: family.color }));
      defs.append(marker);
    }
    const vertical = layout.direction === 'down';

    const axes = svgElement('g', { class: 'connected-layers' });
    for (const [rank, pos] of layout.rankPositions.entries()) {
      const title = `LAYER ${rank + 1}${rank === 0 ? ' / SOURCES' : rank === layout.layers.length - 1 ? ' / SINKS' : ' / INTERMEDIATE'}`;
      if (vertical) {
        axes.append(svgElement('line', { x1: 10, x2: layout.width - 20, y1: pos, y2: pos, class: 'axis-grid' }));
        label(axes, title, { x: 10, y: pos + 44, class: 'connected-layer-label' });
      } else {
        axes.append(svgElement('line', { x1: pos, x2: pos, y1: 50, y2: layout.height - 20, class: 'axis-grid' }));
        label(axes, title, { x: pos, y: 35, class: 'connected-layer-label' });
      }
    }
    world.append(axes);

    const incoming = new Map();
    for (const edge of graph.edges) (incoming.get(edge.target) || incoming.set(edge.target, []).get(edge.target)).push(edge.source);
    const edges = svgElement('g', { class: 'edges' });
    for (const edge of layout.routes) {
      const source = layout.byId.get(edge.source), target = layout.byId.get(edge.target);
      const points = edge.route.map(id => ({ ...layout.byId.get(id) }));
      // Separate arrow tips so several incoming parents stay visibly distinct.
      const sources = incoming.get(target.id);
      const port = sources.length > 1 ? (sources.indexOf(source.id) / (sources.length - 1) * 2 - 1) * 4 : 0;
      const inset = Math.sqrt(64 - port * port);
      if (vertical) { points.at(-1).x += port; points.at(-1).y -= inset; } else { points.at(-1).x -= inset; points.at(-1).y += port; }
      let d = `M${points[0].x},${points[0].y}`;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        if (vertical) { const m = (a.y + b.y) / 2; d += ` C${a.x},${m} ${b.x},${m} ${b.x},${b.y}`; }
        else { const m = (a.x + b.x) / 2; d += ` C${m},${a.y} ${m},${b.y} ${b.x},${b.y}`; }
      }
      const path = svgElement('path', { d, class: 'graph-edge', stroke: model.colorOf(source), fill: 'none', 'stroke-width': 1.35, 'stroke-opacity': .55,
        'stroke-dasharray': edge.kind === 'subgenre' ? 'none' : '6 4', 'marker-end': `url(#arrow-${source.family})`,
        'data-source': source.id, 'data-target': target.id, 'data-kind': edge.kind });
      path.append(svgElement('title', {}, `${target.name} ${edge.kind === 'subgenre' ? 'subgenre of' : 'fusion of'} ${source.name}`));
      edges.append(path);
    }
    world.append(edges);

    const nodes = svgElement('g', { class: 'nodes' });
    for (const node of layout.nodes.filter(n => !n.dummy)) {
      const parentCount = model.parents.get(node.id).length, top = node.level === 0, color = model.colorOf(node);
      const group = svgElement('g', { class: 'graph-node', 'data-id': node.id, transform: `translate(${node.x},${node.y})`, 'aria-hidden': 'true' });
      group.append(svgElement('circle', { class: 'hit-area', r: 12, fill: 'transparent' }));
      group.append(svgElement('circle', { class: 'node-dot', r: top ? 6 : 5, fill: top ? color : '#172019', stroke: parentCount > 1 ? '#e1e8cc' : color, 'stroke-width': parentCount > 1 ? 2 : 1.5 }));
      const attrs = vertical ? layout.dense ? { x: 12, y: -11, transform: 'rotate(-50)', 'text-anchor': 'start' } : { x: 0, y: 30, 'text-anchor': 'middle' } : { x: 15, y: 5, 'text-anchor': 'start' };
      label(group, node.name, { ...attrs, class: 'graph-label', fill: top ? color : '#e5e4d4', 'font-size': 14, 'font-weight': top || parentCount > 1 ? 600 : 400 });
      nodes.append(group);
      const childCount = model.children.get(node.id).length;
      if (!top && childCount) {
        const open = svgElement('g', { class: 'open-branch', 'data-open-id': node.id, transform: `translate(${node.x + (vertical ? 21 : node.name.length * 8.5 + 35)},${node.y + (vertical ? 15 : 0)})` });
        open.append(svgElement('rect', { x: -9, y: -9, width: 18, height: 18, rx: 3, fill: '#263424', stroke: '#53654a' }));
        label(open, '+', { x: 0, y: 5, 'text-anchor': 'middle', fill: color, 'font-size': 16 });
        open.append(svgElement('title', {}, `Open ${node.name}: ${childCount} subgenres and fusion genres`));
        nodes.append(open);
      }
    }
    world.append(nodes);
  },

  highlight(world, layout, id) {
    let active = null;
    if (id && layout.byId.has(id)) {
      active = new Set([id]);
      for (const adjacent of [layout.parents, layout.children]) {
        const queue = [id];
        for (let i = 0; i < queue.length; i++) for (const next of adjacent.get(queue[i]) || []) if (!active.has(next)) { active.add(next); queue.push(next); }
      }
    }
    for (const edge of world.querySelectorAll('.graph-edge')) edge.style.opacity = !active || (active.has(edge.dataset.source) && active.has(edge.dataset.target)) ? '1' : '.14';
    for (const group of world.querySelectorAll('.graph-node')) group.classList.toggle('selected-node', group.dataset.id === id);
  },
};
