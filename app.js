import { FAMILIES, FEATURES, validateRecords, selectGraph, buildReadableTreeLayout, buildSummaryLayout, edgePath } from './layout.js';

const $ = id => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const familyById = new Map(FAMILIES.map(f => [f.id, f]));
const defaults = () => ({ families: new Set(FAMILIES.map(f => f.id)), variants: 'subgenres', query: '', x: 'depth', y: 'order', focusId: '', selectedId: '', cellKey: '' });
const state = defaults();
const chart = $('chart'), container = $('chart-container');
let records = [], recordById = new Map(), sourceChildren = new Map(), graph, layout, world;
let scale = 1, hoveredId = '', renderPending = false, searchTimer;

function svgElement(tag, attrs = {}, content) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (content !== undefined) element.textContent = content;
  return element;
}
function label(parent, content, attrs = {}) { const element = svgElement('text', attrs, content); parent.append(element); return element; }
function isTree() { return [state.x, state.y].includes('order'); }
function color(node) { return familyById.get(node.root_genre_id)?.color || '#c6c9aa'; }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

function initializeControls() {
  for (const id of ['x-axis', 'y-axis']) for (const [value, feature] of Object.entries(FEATURES)) {
    if (value === 'order') continue;
    const option = document.createElement('option'); option.value = value; option.textContent = feature.label; $(id).append(option);
  }
  for (const family of FAMILIES) {
    const button = document.createElement('button');
    button.className = 'family-pill'; button.style.setProperty('--family-color', family.color); button.dataset.family = family.id;
    button.innerHTML = `<i aria-hidden="true"></i><span>${family.name}</span><span class="family-count">${records.filter(r => r.root_genre_id === family.id).length}</span>`;
    button.addEventListener('click', () => {
      if (state.families.has(family.id)) state.families.delete(family.id); else state.families.add(family.id);
      if (state.focusId && !state.families.has(recordById.get(state.focusId)?.root_genre_id)) state.focusId = '';
      render();
    });
    $('family-filters').append(button);
  }
  for (const axis of ['x', 'y']) $(`${axis}-axis`).addEventListener('change', event => { state[axis] = event.target.value; state.cellKey = ''; render(); });
  $('swap-axes').addEventListener('click', () => { [state.x, state.y] = [state.y, state.x]; state.cellKey = ''; render(); });
  $('feature-view').addEventListener('click', () => { state.x = 'year'; state.y = 'region'; state.cellKey = ''; if (state.variants === 'subgenres') state.variants = 'tagged'; render(); });
  $('tree-view').addEventListener('click', () => { state.x = 'depth'; state.y = 'order'; state.cellKey = ''; state.variants = 'subgenres'; state.focusId = ''; render(); });
  $('variants').addEventListener('change', event => { state.variants = event.target.value; render(); });
  $('search').addEventListener('input', event => { state.query = event.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(render, 160); });
  $('clear-search').addEventListener('click', () => { clearTimeout(searchTimer); state.query = ''; state.focusId = ''; if (!state.families.size) state.families = new Set(FAMILIES.map(f => f.id)); render(); });
  $('clear-focus').addEventListener('click', () => { state.focusId = ''; state.variants = isTree() ? 'subgenres' : 'tagged'; render(); });
  $('reset').addEventListener('click', () => { clearTimeout(searchTimer); Object.assign(state, defaults()); render(); });
  $('record-select').addEventListener('change', event => selectRecord(event.target.value, true));
  $('cell-select').addEventListener('change', event => selectCell(event.target.value));
  $('zoom-in').addEventListener('click', () => zoomAt(1.2));
  $('zoom-out').addEventListener('click', () => zoomAt(1 / 1.2));
  $('fit').addEventListener('click', resetView);
  $('use-family-axis').addEventListener('click', () => { if (state.x === 'year') state.y = 'family'; else state.x = 'family'; state.cellKey = ''; render(); });
  $('export').addEventListener('click', exportSvg);
  new ResizeObserver(() => {
    if (!layout || renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => { renderPending = false; render(); });
  }).observe(container);
}

function syncControls() {
  $('x-axis').value = state.x; $('y-axis').value = state.y; $('variants').value = state.variants; $('search').value = state.query;
  for (const button of $('family-filters').children) button.setAttribute('aria-pressed', String(state.families.has(button.dataset.family)));
  for (const [id, active] of [['tree-view', isTree()], ['feature-view', !isTree()]]) { $(id).classList.toggle('active', active); $(id).setAttribute('aria-pressed', String(active)); }
  $('axis-controls').hidden = isTree();
  $('chart-title').textContent = isTree() ? 'GENRE BRANCHES / SUGIYAMA' : `${FEATURES[state.x].short} × ${FEATURES[state.y].short}`.toUpperCase();
  $('chart-guidance').textContent = isTree() ? 'Follow each family separately. Click a name to inspect it, or + to open its variants.' : 'Each cell groups genres with the same tags. Click a count to see its genres. Connections appear for the selected genre only.';
  const familyRecords = records.filter(row => state.families.has(row.root_genre_id));
  $('total-stat').textContent = familyRecords.length.toLocaleString();
  $('subgenre-stat').textContent = familyRecords.filter(row => row.level === 1).length;
  $('region-stat').textContent = new Set(familyRecords.map(row => row.region).filter(Boolean)).size;
  $('focus-status').hidden = !state.focusId; $('clear-focus').hidden = !state.focusId;
  $('focus-status').textContent = state.focusId ? `Branch: ${recordById.get(state.focusId).name}` : '';
  $('feature-hint').hidden = isTree() || ![state.x, state.y].includes('year') || ![state.x, state.y].includes('region');
  $('cell-filter').hidden = isTree();
  $('root-legend').hidden = !isTree();
  $('legend-label').textContent = isTree() ? 'Named subgenres / variants' : 'Counts of genres with matching tags';
}

function render() {
  syncControls();
  graph = selectGraph(records, { families: [...state.families], variants: state.variants, query: state.query, focusId: state.focusId });
  layout = isTree() ? buildReadableTreeLayout(graph, container.clientWidth - 32) : buildSummaryLayout(graph, state.x, state.y, container.clientWidth - 32);
  if (!layout.byId.has(state.selectedId)) state.selectedId = '';
  if (!layout.cellsByKey?.has(state.cellKey)) state.cellKey = '';
  hoveredId = ''; $('tooltip').hidden = true;
  $('loading-state').hidden = true; $('empty-state').hidden = graph.nodes.length > 0; $('export').disabled = !graph.nodes.length;
  const contextCount = graph.nodes.length - graph.matchedIds.size;
  $('graph-count').textContent = `${isTree() ? '' : `${layout.cells.length} groups · `}${graph.nodes.length} genres${graph.query ? ` · ${graph.matchedIds.size} matches${contextCount ? ` + ${contextCount} ancestors` : ''}` : ''}`;
  drawGraph(); updateCellOptions(); updateRecordOptions(); updateCellDetails(); updateDetails(); updateDataNote(); resetView();
}

function drawGraph() {
  chart.replaceChildren();
  chart.append(svgElement('title', {}, isTree() ? 'Three separate, labeled genre family trees' : `${FEATURES[state.x].short} × ${FEATURES[state.y].short}: grouped genre records`));
  chart.append(svgElement('desc', {}, `${graph.nodes.length} genre records. Names are kept at readable size; scroll to explore. The inspection controls below offer keyboard navigation. Missing tags are never inferred.`));
  world = svgElement('g', { id: 'graph-world' }); chart.append(world);
  if (isTree()) drawTree(); else drawSummary();
}

function drawTree() {
  const panels = svgElement('g', { class: 'family-panels' });
  for (const panel of layout.panels) {
    panels.append(svgElement('rect', { x: panel.start + 8, y: 8, width: panel.size - 16, height: layout.height - 20, rx: 5, fill: '#151d17', stroke: '#354332' }));
    label(panels, panel.name, { x: panel.start + 27, y: 45, fill: panel.color, 'font-family': 'Georgia,serif', 'font-size': 25 });
    label(panels, `${panel.subgenreCount} ${panel.subgenreCount === 1 ? 'subgenre' : 'subgenres'}${panel.variantCount ? ` · ${panel.variantCount} variants` : ''}`, { x: panel.start + 27, y: 70, fill: '#acbaa5', 'font-size': 13 });
    panels.append(svgElement('line', { x1: panel.start + 25, x2: panel.start + panel.size - 25, y1: 90, y2: 90, stroke: '#384632' }));
  }
  world.append(panels);
  const edges = svgElement('g', { class: 'edges' });
  for (const edge of layout.routes) {
    const source = layout.byId.get(edge.source), target = layout.byId.get(edge.target);
    const path = svgElement('path', { d: edgePath(source, target, { tree: true }), class: 'graph-edge', stroke: color(source), fill: 'none', 'stroke-width': 1.25, 'stroke-opacity': .4, 'data-source': source.id, 'data-target': target.id });
    edges.append(path);
  }
  world.append(edges);
  const nodes = svgElement('g', { class: 'nodes' });
  for (const node of layout.nodes.filter(n => !n.dummy)) {
    const group = svgElement('g', { class: 'graph-node', 'data-id': node.id, transform: `translate(${node.x},${node.y})`, 'aria-hidden': 'true' });
    group.append(svgElement('rect', { class: 'hit-area', x: -12, y: -14, width: node.level === 0 ? 26 : Math.max(45, node.name.length * 7.8 + 30), height: 29, rx: 3, fill: 'transparent' }));
    if (node.level === 0) group.append(svgElement('path', { class: 'root-diamond', d: 'M0,-7L7,0L0,7L-7,0Z', fill: '#151d17', stroke: color(node), 'stroke-width': 1.6 }));
    else {
      group.append(svgElement('circle', { class: 'node-dot', r: 4, fill: color(node) }));
      label(group, node.name, { class: 'graph-label', fill: '#e5e4d4', x: 14, y: 5, 'font-size': 14 });
    }
    nodes.append(group);
    const childCount = sourceChildren.get(node.id)?.length || 0;
    if (node.level === 1 && childCount && !(layout.children.get(node.id)?.length)) {
      const panel = layout.panels[node.panelIndex];
      const open = svgElement('g', { class: 'open-branch', 'data-open-id': node.id, transform: `translate(${panel.start + panel.size - 38},${node.y})` });
      open.append(svgElement('rect', { x: -13, y: -12, width: 26, height: 25, rx: 4, fill: '#263424', stroke: '#53654a' }));
      label(open, '+', { x: 0, y: 6, 'text-anchor': 'middle', fill: panel.color, 'font-size': 20 });
      open.append(svgElement('title', {}, `Open ${node.name}: ${childCount} variants`)); nodes.append(open);
    }
  }
  world.append(nodes);
}

function drawSummary() {
  const axes = svgElement('g', { class: 'axes' });
  const right = layout.width - 30, bottom = layout.height - 40;
  for (const band of layout.bandsX) {
    if (band.value === null) axes.append(svgElement('rect', { x: band.start, y: 105, width: band.size, height: bottom - 105, fill: '#b5a47c', opacity: .035 }));
    axes.append(svgElement('line', { x1: band.start, x2: band.start, y1: 96, y2: bottom, class: 'axis-grid' }));
    label(axes, band.label, { x: band.start + band.size / 2, y: 80, class: `summary-axis${band.value === null ? ' not-specified' : ''}`, 'text-anchor': 'middle' });
  }
  for (const band of layout.bandsY) {
    axes.append(svgElement('line', { x1: 170, x2: right, y1: band.start, y2: band.start, class: 'axis-grid' }));
    label(axes, band.label, { x: 155, y: band.start + band.size / 2 + 5, class: `summary-axis${band.value === null ? ' not-specified' : ''}`, 'text-anchor': 'end' });
  }
  label(axes, FEATURES[state.x].caption, { x: 175, y: 35, class: 'summary-caption' });
  label(axes, FEATURES[state.y].short.toUpperCase(), { x: 155, y: 35, class: 'summary-caption', 'text-anchor': 'end' });
  world.append(axes);
  const cells = svgElement('g', { class: 'summary-cells' });
  for (const cell of layout.cells) {
    const group = svgElement('g', { class: 'feature-cell', 'data-cell': cell.key, transform: `translate(${cell.x},${cell.y})` });
    group.append(svgElement('rect', { class: 'cell-background', x: -cell.width / 2, y: -22, width: cell.width, height: 44, rx: 5, fill: '#202c20', stroke: '#53644a' }));
    label(group, `${cell.nodes.length} ${cell.nodes.length === 1 ? 'genre' : 'genres'}`, { x: 0, y: 1, 'text-anchor': 'middle', fill: '#e4e8d7', 'font-size': 15 });
    let start = -cell.width / 2 + 11;
    for (const family of FAMILIES) {
      const count = cell.nodes.filter(node => node.root_genre_id === family.id).length;
      if (!count) continue;
      const width = (cell.width - 22) * count / cell.nodes.length;
      group.append(svgElement('rect', { x: start, y: 11, width, height: 3, fill: family.color })); start += width;
    }
    group.append(svgElement('title', {}, `${cell.label}: ${cell.nodes.length} records. Click to inspect.`));
    cells.append(group);
  }
  world.append(cells); drawSelectedConnections();
}

function drawSelectedConnections() {
  world?.querySelector('.selection-links')?.remove();
  if (isTree() || !state.selectedId || !world) return;
  const group = svgElement('g', { class: 'selection-links', 'pointer-events': 'none' });
  let node = layout.byId.get(state.selectedId);
  while (node?.parent_genre_id) {
    const parent = layout.byId.get(node.parent_genre_id);
    if (!parent) break;
    if (parent.cellKey !== node.cellKey) group.append(svgElement('path', { d: edgePath(parent, node), fill: 'none', stroke: color(node), 'stroke-width': 2, 'stroke-dasharray': '5 4' }));
    node = parent;
  }
  world.insertBefore(group, world.querySelector('.summary-cells'));
}

function applyTransform() {
  if (!world) return;
  world.setAttribute('transform', `translate(16,16) scale(${scale})`);
  chart.style.width = `${Math.max(container.clientWidth - 2, layout.width * scale + 32)}px`;
  chart.style.height = `${Math.max(container.clientHeight - 2, layout.height * scale + 32)}px`;
  $('zoom-value').textContent = `${Math.round(scale * 100)}%`;
  highlight(hoveredId || state.selectedId);
}
function resetView() { scale = 1; applyTransform(); container.scrollTop = 0; container.scrollLeft = 0; }
function zoomAt(factor, x = container.clientWidth / 2, y = container.clientHeight / 2) {
  if (!layout) return;
  const previous = scale, left = container.scrollLeft, top = container.scrollTop;
  scale = Math.max(.85, Math.min(2.5, scale * factor)); applyTransform();
  container.scrollLeft = (left + x) * scale / previous - x;
  container.scrollTop = (top + y) * scale / previous - y;
}
function ancestorIds(id) {
  const ids = new Set();
  while (id && !ids.has(id)) { ids.add(id); id = layout.byId.get(id)?.parent_genre_id; }
  return ids;
}
function highlight(id) {
  if (!world) return;
  const active = id ? ancestorIds(id) : null;
  if (active) for (const child of layout.children.get(id) || []) active.add(child);
  for (const edge of world.querySelectorAll('.graph-edge')) edge.style.opacity = active ? (active.has(edge.dataset.source) && active.has(edge.dataset.target) ? '1' : '.3') : '1';
  for (const group of world.querySelectorAll('.graph-node')) {
    group.classList.toggle('selected-node', group.dataset.id === id);
    group.style.opacity = '1';
  }
  const selectedCell = state.cellKey || layout.byId.get(state.selectedId)?.cellKey;
  for (const cell of world.querySelectorAll('.feature-cell')) cell.classList.toggle('selected-cell', cell.dataset.cell === selectedCell);
}

function updateCellOptions() {
  const select = $('cell-select'); select.replaceChildren(new Option('All groups', ''));
  for (const cell of layout.cells || []) select.append(new Option(`${cell.label} (${cell.nodes.length})`, cell.key));
  select.value = state.cellKey;
}
function selectCell(key) {
  state.cellKey = layout.cellsByKey?.has(key) ? key : '';
  if (state.selectedId && layout.byId.get(state.selectedId)?.cellKey !== state.cellKey) state.selectedId = '';
  $('cell-select').value = state.cellKey;
  updateRecordOptions(); updateCellDetails(); updateDetails(); drawSelectedConnections(); highlight(state.selectedId);
}
function updateCellDetails() {
  const cell = layout.cellsByKey?.get(state.cellKey), panel = $('cell-details');
  panel.hidden = !cell; panel.replaceChildren(); if (!cell) return;
  const heading = document.createElement('strong'); heading.textContent = `${cell.label} · ${cell.nodes.length} genres`;
  const close = document.createElement('button'); close.className = 'text-link'; close.textContent = 'Clear group ×'; close.addEventListener('click', () => selectCell(''));
  const list = document.createElement('div'); list.className = 'cell-records';
  for (const node of [...cell.nodes].sort((a, b) => a.name.localeCompare(b.name))) {
    const button = document.createElement('button'); button.textContent = node.name; button.style.setProperty('--family-color', color(node));
    button.addEventListener('click', () => selectRecord(node.id)); list.append(button);
  }
  panel.append(heading, close, list);
}
function updateRecordOptions() {
  const select = $('record-select'); select.replaceChildren(new Option('Choose a genre…', ''));
  const visible = layout.cellsByKey?.get(state.cellKey)?.nodes || graph.nodes;
  for (const family of FAMILIES) {
    const nodes = visible.filter(node => node.root_genre_id === family.id).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    if (!nodes.length) continue;
    const group = document.createElement('optgroup'); group.label = family.name;
    for (const node of nodes) group.append(new Option(node.name, node.id)); select.append(group);
  }
  select.value = state.selectedId; select.disabled = !visible.length;
}
function selectRecord(id, center = false) {
  state.selectedId = layout.byId.has(id) ? id : '';
  if (state.cellKey && layout.byId.get(id)?.cellKey !== state.cellKey) { state.cellKey = ''; updateCellOptions(); updateRecordOptions(); updateCellDetails(); }
  $('record-select').value = state.selectedId; updateDetails(); drawSelectedConnections(); highlight(state.selectedId);
  if (center && state.selectedId) {
    const node = layout.byId.get(state.selectedId);
    container.scrollLeft = node.x * scale + 16 - container.clientWidth / 2;
    container.scrollTop = node.y * scale + 16 - container.clientHeight / 2;
  }
}
function openBranch(id) { state.focusId = id; state.selectedId = id; state.query = ''; state.variants = 'all'; state.cellKey = ''; render(); }
function updateDetails() {
  const panel = $('record-details'), node = recordById.get(state.selectedId); panel.hidden = !node;
  if (!node) { panel.replaceChildren(); return; }
  panel.style.setProperty('--record-color', color(node));
  const metadata = [['LEVEL', ['Main genre', 'Subgenre', 'Expanded variant'][node.level]], ['REGION', node.region || 'Not specified'], ['ERA TAG', node.era || 'Not specified'], ['TEMPO', node.bpm_min > 0 && node.bpm_max > 0 ? `${node.bpm_min}–${node.bpm_max} BPM (approx.)` : 'Not specified'], ['MOOD TAGS', node.tags_mood?.split(',').join(', ') || 'Not specified'], ['CONTEXT TAGS', node.tags_context?.split(',').join(', ') || 'Not specified']];
  const count = sourceChildren.get(node.genre_id)?.length || 0;
  panel.innerHTML = `<div><div class="eyebrow">${escapeHtml(node.notes)}</div><h2>${escapeHtml(node.name)}</h2><div class="record-path">${escapeHtml(node.path)}</div></div><dl class="record-metadata">${metadata.map(([key, value]) => `<div><dt>${key}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl><div class="record-actions"><button class="close-record" aria-label="Close genre details">×</button>${count ? `<button class="focus-branch">Open ${count} children ↗</button>` : '<span class="record-path">Leaf of this taxonomy</span>'}</div>`;
  panel.querySelector('.close-record').addEventListener('click', () => selectRecord(''));
  panel.querySelector('.focus-branch')?.addEventListener('click', () => openBranch(node.genre_id));
}
function updateDataNote() {
  $('coverage-count').textContent = `${graph.nodes.filter(n => n.era).length} era-tagged / ${graph.nodes.filter(n => n.region).length} region-tagged`;
  $('data-note-text').innerHTML = isTree() ? `<strong>Readable layers.</strong> Each family has its own panel. Layer crossings: ${layout.beforeCrossings} → ${layout.afterCrossings}. Scroll to explore; labels stay readable.` : '<strong>Counted, not overlapped.</strong> One cell per pair of feature values; the colored bar shows its genre families. Years are decade tags, not origin dates. Missing tags are not inferred.';
}
function showTooltip(event, target) {
  const tooltip = $('tooltip');
  if (target?.dataset.cell) {
    const cell = layout.cellsByKey.get(target.dataset.cell);
    tooltip.innerHTML = `<strong>${escapeHtml(cell.label)}</strong><span>${cell.nodes.length} genres · click to inspect</span>${FAMILIES.map(f => { const n = cell.nodes.filter(node => node.root_genre_id === f.id).length; return n ? `<span style="color:${f.color}">${f.name}: ${n}</span>` : ''; }).join('')}`;
  } else {
    const id = target?.dataset.id || target?.dataset.target || target?.dataset.openId, node = recordById.get(id);
    if (!node) { tooltip.hidden = true; return; }
    tooltip.innerHTML = `<strong style="color:${color(node)}">${escapeHtml(node.name)}</strong><span>${escapeHtml(node.path)}</span><span>Era: ${escapeHtml(node.era || 'Not specified')} · Region: ${escapeHtml(node.region || 'Not specified')}</span>`;
  }
  tooltip.hidden = false;
  tooltip.style.left = `${Math.max(8, Math.min(event.clientX + 16, window.innerWidth - tooltip.offsetWidth - 12))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(event.clientY + 16, window.innerHeight - tooltip.offsetHeight - 12))}px`;
}

// Native scrolling keeps a large graph readable. Ctrl+wheel and buttons zoom.
let drag = null, dragged = false;
container.addEventListener('wheel', event => {
  if (!(event.ctrlKey || event.metaKey) || !layout) return;
  event.preventDefault(); const rect = container.getBoundingClientRect();
  zoomAt(Math.exp(-Math.max(-150, Math.min(150, event.deltaY)) * .002), event.clientX - rect.left, event.clientY - rect.top);
}, { passive: false });
chart.addEventListener('mousedown', event => {
  if (event.button !== 0) return;
  event.preventDefault(); chart.focus({ preventScroll: true }); dragged = false;
  drag = { x: event.clientX, y: event.clientY, left: container.scrollLeft, top: container.scrollTop };
});
document.addEventListener('mousemove', event => {
  if (!drag) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (Math.hypot(dx, dy) > 4) dragged = true;
  if (dragged) { chart.classList.add('dragging'); container.scrollLeft = drag.left - dx; container.scrollTop = drag.top - dy; $('tooltip').hidden = true; }
});
chart.addEventListener('mousemove', event => {
  if (drag) return;
  const target = event.target.closest('.graph-node,.graph-edge,.feature-cell,.open-branch');
  const id = target?.dataset.id || target?.dataset.target || '';
  if (id !== hoveredId) { hoveredId = id; highlight(id || state.selectedId); }
  if (target) showTooltip(event, target); else $('tooltip').hidden = true;
});
document.addEventListener('mouseup', event => {
  if (!drag || event.button !== 0) return;
  drag = null; chart.classList.remove('dragging');
  if (!dragged) {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.graph-node,.graph-edge,.feature-cell,.open-branch');
    if (target?.dataset.openId) openBranch(target.dataset.openId);
    else if (target?.dataset.cell) selectCell(target.dataset.cell);
    else if (target) selectRecord(target.dataset.id || target.dataset.target);
  }
});
window.addEventListener('blur', () => { drag = null; chart.classList.remove('dragging'); hoveredId = ''; $('tooltip').hidden = true; highlight(state.selectedId); });
chart.addEventListener('mouseleave', () => { hoveredId = ''; $('tooltip').hidden = true; highlight(state.selectedId); });
chart.addEventListener('keydown', event => {
  if (!layout) return;
  if (['+', '=', '-', '0', 'Home', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) event.preventDefault();
  if (event.key === '+' || event.key === '=') zoomAt(1.2);
  else if (event.key === '-') zoomAt(1 / 1.2);
  else if (event.key === '0' || event.key === 'Home') resetView();
  else if (event.key === 'Escape') { hoveredId = ''; $('tooltip').hidden = true; selectRecord(''); }
  else { const delta = { ArrowLeft: [-50, 0], ArrowRight: [50, 0], ArrowUp: [0, -50], ArrowDown: [0, 50] }[event.key]; if (delta) { container.scrollLeft += delta[0]; container.scrollTop += delta[1]; } }
});

function exportSvg() {
  if (!graph.nodes.length) return;
  const clone = chart.cloneNode(true), width = layout.width + 32, height = layout.height + 32;
  clone.setAttribute('width', width); clone.setAttribute('height', height); clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  clone.removeAttribute('tabindex'); clone.removeAttribute('style');
  const originals = chart.querySelectorAll('*'), copies = clone.querySelectorAll('*');
  const properties = ['fill', 'stroke', 'stroke-width', 'stroke-opacity', 'fill-opacity', 'opacity', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'paint-order', 'stroke-linejoin', 'stroke-linecap', 'stroke-dasharray', 'display'];
  originals.forEach((element, i) => { const computed = getComputedStyle(element); for (const property of properties) copies[i].style.setProperty(property, computed.getPropertyValue(property)); copies[i].style.transition = 'none'; });
  clone.querySelector('#graph-world').setAttribute('transform', 'translate(16,16)');
  clone.insertBefore(svgElement('rect', { width: '100%', height: '100%', fill: '#111613' }), clone.firstChild);
  const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = `branch-${isTree() ? 'genre-families' : `${state.x}-${state.y}`}.svg`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function start() {
  try {
    const response = await fetch('music_genres_taxonomy.jsonl');
    if (!response.ok) throw new Error(`Dataset request failed (${response.status}).`);
    records = (await response.text()).split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
    recordById = validateRecords(records);
    for (const record of records) { if (!sourceChildren.has(record.parent_genre_id)) sourceChildren.set(record.parent_genre_id, []); sourceChildren.get(record.parent_genre_id).push(record.genre_id); }
    initializeControls(); render();
  } catch (error) {
    $('loading-state').replaceChildren();
    const title = document.createElement('p'); title.textContent = 'The dataset could not be loaded.';
    const help = document.createElement('p'); help.style.cssText = 'font:14px Arial,sans-serif;line-height:1.8;max-width:400px;text-align:center';
    help.textContent = location.protocol === 'file:' ? 'Run npm start, then open http://localhost:4173.' : `${error.message} Refresh to try again.`;
    $('loading-state').append(title, help); $('graph-count').textContent = 'Dataset unavailable'; console.error(error);
  }
}
start();
