import { FAMILIES, buildConnectedLayout } from './layout.js';
import { selectRelationshipGraph } from './relationships.js';
import { DATASETS, createDataset, splitPaths } from './datasets.js';

const $ = id => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
let activeDataset, records = [], relationCatalog, graph, layout, world, detailSourceId = '';
let familyById = new Map(FAMILIES.map(f => [f.id, f]));
const currentFamilies = () => activeDataset?.families || FAMILIES;
const allFamilyIds = () => new Set(currentFamilies().map(f => f.id));
const familyOf = node => node.family_id || node.root_genre_id;
const defaults = () => ({ datasetId: 'original', families: allFamilyIds(), variants: 'subgenres', query: '', focusId: '', selectedId: '', sharedOnly: true, direction: 'down', hideImplied: false });
const state = defaults();
const chart = $('chart'), container = $('chart-container');
const datasets = new Map();
let unconnected = [];
let scale = 1, hoveredId = '', renderPending = false, searchTimer;
let viewOffset = { x: 16, y: 16 };

function svgElement(tag, attrs = {}, content) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (content !== undefined) element.textContent = content;
  return element;
}
function label(parent, content, attrs = {}) { const element = svgElement('text', attrs, content); parent.append(element); return element; }
function color(node) { return familyById.get(familyOf(node))?.color || '#c6c9aa'; }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

function initializeControls() {
  for (const dataset of DATASETS) {
    $('dataset-select').append(new Option(dataset.label, dataset.id));
  }
  $('dataset-select').disabled = false;
  $('dataset-select').addEventListener('change', event => activateDataset(event.target.value));
  $('select-all-families').addEventListener('click', () => { state.families = allFamilyIds(); state.focusId = ''; render(); });
  $('clear-families').addEventListener('click', () => { state.families.clear(); state.focusId = ''; render(); });
  $('variants').addEventListener('change', event => { state.variants = event.target.value; render(); });
  $('search').addEventListener('input', event => { state.query = event.target.value; if (state.query.trim()) state.sharedOnly = false; clearTimeout(searchTimer); searchTimer = setTimeout(render, 160); });
  $('clear-search').addEventListener('click', () => { clearTimeout(searchTimer); state.query = ''; state.focusId = ''; if (!state.families.size) state.families = allFamilyIds(); render(); });
  $('clear-focus').addEventListener('click', () => { state.focusId = ''; state.variants = 'subgenres'; render(); });
  $('reset').addEventListener('click', () => { clearTimeout(searchTimer); const datasetId = state.datasetId; Object.assign(state, defaults(), { datasetId }); detailSourceId = ''; render(); });
  $('record-select').addEventListener('change', event => selectRecord(event.target.value, true));
  $('zoom-in').addEventListener('click', () => zoomAt(1.2));
  $('zoom-out').addEventListener('click', () => zoomAt(1 / 1.2));
  $('fit').addEventListener('click', resetView);
  $('export').addEventListener('click', exportSvg);
  $('shared-only').addEventListener('change', event => { state.sharedOnly = event.target.checked; render(); });
  $('hide-implied').addEventListener('change', event => { state.hideImplied = event.target.checked; render(); });
  $('layer-direction').addEventListener('change', event => { state.direction = event.target.value; render(); });
  $('latin-pop-example').addEventListener('click', () => {
    state.families.add('pop'); state.families.add('latin'); state.query = 'Latin Pop'; state.focusId = ''; state.sharedOnly = false;
    state.selectedId = relationCatalog.recordToNodeId.get('pop__latin-pop');
    render();
  });
  new ResizeObserver(() => {
    if (!layout || renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => { renderPending = false; render(); });
  }).observe(container);
}

function buildFamilyPills() {
  const container = $('family-filters'); container.replaceChildren();
  for (const family of currentFamilies()) {
    const button = document.createElement('button');
    button.className = 'family-pill'; button.style.setProperty('--family-color', family.color); button.dataset.family = family.id;
    button.innerHTML = `<i aria-hidden="true"></i><span>${escapeHtml(family.name)}</span><span class="family-count">${records.filter(r => familyOf(r) === family.id).length}</span>`;
    button.addEventListener('click', () => {
      if (state.families.has(family.id)) state.families.delete(family.id); else state.families.add(family.id);
      if (state.focusId && !relationCatalog.byId.get(state.focusId)?.familyIds.some(id => state.families.has(id))) state.focusId = '';
      render();
    });
    container.append(button);
  }
}

function activateDataset(id) {
  const dataset = datasets.get(id);
  if (!dataset) return;
  clearTimeout(searchTimer);
  const previousSource = detailSourceId;
  const familiesChanged = activeDataset?.families !== dataset.families || !$('family-filters').children.length;
  state.datasetId = id; activeDataset = dataset; records = dataset.records; relationCatalog = dataset.catalog;
  if (familiesChanged) {
    familyById = new Map(dataset.families.map(f => [f.id, f]));
    // Keep the selection when the family IDs carry over (original ↔ enriched); otherwise select all.
    const kept = [...state.families].filter(f => familyById.has(f));
    state.families = kept.length === state.families.size && kept.length ? new Set(kept) : allFamilyIds();
    buildFamilyPills();
  }
  detailSourceId = dataset.recordById.has(previousSource) ? previousSource : '';
  state.focusId = relationCatalog.recordToNodeId.get(state.focusId) || state.focusId;
  if (!relationCatalog.byId.has(state.focusId)) state.focusId = '';
  render();
  const selectedLabel = world?.querySelector('.selected-node .graph-label');
  if (selectedLabel) {
    const bounds = selectedLabel.getBoundingClientRect(), viewport = container.getBoundingClientRect();
    if (bounds.bottom > viewport.top + container.clientHeight - 20) container.scrollTop += bounds.bottom - viewport.top - container.clientHeight + 20;
    if (bounds.right > viewport.left + container.clientWidth - 20) container.scrollLeft += bounds.right - viewport.left - container.clientWidth + 20;
  }
}

function syncControls() {
  $('dataset-select').value = state.datasetId; $('variants').value = state.variants; $('search').value = state.query;
  $('dataset-status').textContent = `${activeDataset.file} · ${records.length.toLocaleString()} records · ${activeDataset.description}`;
  $('source-download').href = activeDataset.file;
  const connected = node => relationCatalog.parents.get(node.id).length + relationCatalog.children.get(node.id).length > 0;
  const familyCounts = new Map();
  for (const node of relationCatalog.nodes) if (connected(node)) familyCounts.set(familyOf(node), (familyCounts.get(familyOf(node)) || 0) + 1);
  for (const button of $('family-filters').children) {
    button.setAttribute('aria-pressed', String(state.families.has(button.dataset.family)));
    button.querySelector('.family-count').textContent = familyCounts.get(button.dataset.family) || 0;
  }
  $('family-selection-count').textContent = `${state.families.size} of ${currentFamilies().length} selected`;
  $('select-all-families').disabled = state.families.size === currentFamilies().length && !state.focusId;
  $('clear-families').disabled = !state.families.size;
  $('shared-only').checked = state.sharedOnly; $('layer-direction').value = state.direction; $('hide-implied').checked = state.hideImplied;
  $('chart-title').textContent = `SUGIYAMA / ${activeDataset.label.toUpperCase()}`;
  $('chart-guidance').textContent = 'Switch datasets to compare recorded parents. Shared names appear once; click a genre for its parents and paths, or + to open its children.';
  const mb = activeDataset.parentSource === 'musicbrainz';
  $('extra-parent-legend').hidden = state.datasetId === 'original';
  $('extra-parent-legend').lastChild.textContent = mb ? 'Fusion of (component genre)' : 'Enriched extra parent';
  $('original-parent-legend').lastChild.textContent = mb ? 'Subgenre of' : 'Original parent';
  $('latin-pop-example').hidden = mb;
  // Every MusicBrainz level is a real genre, so the SoundStock variant filter does not apply.
  $('variants').closest('label').hidden = mb;
  const familyRecords = records.filter(row => state.families.has(familyOf(row)));
  $('total-stat').textContent = familyRecords.length.toLocaleString();
  $('subgenre-stat').textContent = familyRecords.filter(row => row.level === 1).length;
  $('region-stat').textContent = new Set(familyRecords.map(row => row.region).filter(Boolean)).size;
  $('focus-status').hidden = !state.focusId; $('clear-focus').hidden = !state.focusId;
  $('focus-status').textContent = state.focusId ? `Branch: ${relationCatalog.byId.get(state.focusId)?.name}` : '';
}

function render() {
  syncControls();
  const options = { families: [...state.families], variants: activeDataset.parentSource === 'musicbrainz' ? 'all' : state.variants, query: state.query, focusId: state.focusId, sharedOnly: state.sharedOnly, hideImplied: state.hideImplied, hideUnconnected: true };
  graph = selectRelationshipGraph(relationCatalog, options);
  layout = buildConnectedLayout(graph, { direction: state.direction });
  unconnected = unconnectedGenres();
  state.selectedId = relationCatalog.recordToNodeId.get(state.selectedId) || state.selectedId;
  if (!isSelectable(state.selectedId)) state.selectedId = '';
  hoveredId = ''; $('tooltip').hidden = true;
  $('loading-state').hidden = true; $('empty-state').hidden = graph.nodes.length > 0; $('export').disabled = !graph.nodes.length;
  const contextCount = graph.nodes.length - graph.matchedIds.size;
  $('graph-count').textContent = `${graph.edges.length} links · ${graph.nodes.length} genres${contextCount ? ` · ${contextCount} parent context` : ''}${graph.hiddenImpliedCount ? ` · ${graph.hiddenImpliedCount} implied links hidden` : ''}`;
  $('empty-hint').textContent = !graph.nodes.length && unconnected.length ? `Only unconnected genres match (${unconnected.length}). They are listed below the chart.` : 'Try another genre name or turn on a genre family.';
  drawGraph(); updateRecordOptions(); updateUnconnectedList(); updateDetails(); updateDataNote(); resetView();
}

function drawGraph() {
  chart.replaceChildren();
  chart.dataset.dataset = state.datasetId;
  chart.append(svgElement('title', {}, `${activeDataset.label}: connected music genres`));
  chart.append(svgElement('desc', {}, `${activeDataset.file}: ${graph.nodes.length} genre nodes, ${graph.edges.length} parent links. Parents are read from the selected CSV. Scroll to explore or use the inspection controls below.`));
  world = svgElement('g', { id: 'graph-world' }); chart.append(world);
  drawTree();
}

function drawTree() {
  const defs = svgElement('defs');
  for (const family of currentFamilies()) {
    const marker = svgElement('marker', { id: `arrow-${family.id}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' });
    marker.append(svgElement('path', { d: 'M0,0 L10,5 L0,10 Z', fill: family.color })); defs.append(marker);
  }
  chart.insertBefore(defs, world);
  const axes = svgElement('g', { class: 'connected-layers' });
  for (const [rank, pos] of layout.rankPositions.entries()) {
    const title = `LAYER ${rank + 1}${rank === 0 ? ' / SOURCES' : rank === layout.layers.length - 1 ? ' / SINKS' : ' / INTERMEDIATE'}`;
    if (layout.direction === 'down') {
      axes.append(svgElement('line', { x1: 10, x2: layout.width - 20, y1: pos, y2: pos, class: 'axis-grid' }));
      label(axes, title, { x: 10, y: pos + 44, class: 'connected-layer-label' });
    } else {
      axes.append(svgElement('line', { x1: pos, x2: pos, y1: 50, y2: layout.height - 20, class: 'axis-grid' }));
      label(axes, title, { x: pos, y: 35, class: 'connected-layer-label' });
    }
  }
  world.append(axes);
  const edges = svgElement('g', { class: 'edges' });
  for (const edge of layout.routes) {
    const source = layout.byId.get(edge.source), target = layout.byId.get(edge.target);
    const points = edge.route.map(id => ({ ...layout.byId.get(id) }));
    const incoming = graph.edges.filter(candidate => candidate.target === target.id);
    const port = incoming.length > 1 ? (incoming.findIndex(candidate => candidate.source === source.id) / (incoming.length - 1) * 2 - 1) * 4 : 0;
    const inset = Math.sqrt(64 - port * port);
    // Separate arrow tips so two incoming parents remain visibly distinct.
    if (layout.direction === 'down') { points.at(-1).x += port; points.at(-1).y -= inset; }
    else { points.at(-1).x -= inset; points.at(-1).y += port; }
    let d = `M${points[0].x},${points[0].y}`;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (layout.direction === 'down') { const middle = (a.y + b.y) / 2; d += ` C${a.x},${middle} ${b.x},${middle} ${b.x},${b.y}`; }
      else { const middle = (a.x + b.x) / 2; d += ` C${middle},${a.y} ${middle},${b.y} ${b.x},${b.y}`; }
    }
    const path = svgElement('path', { d, class: 'graph-edge', stroke: color(source), fill: 'none', 'stroke-width': 1.35, 'stroke-opacity': .55,
      'stroke-dasharray': edge.kind === 'taxonomy' ? 'none' : '6 4', 'marker-end': `url(#arrow-${familyOf(source)})`,
      'data-source': source.id, 'data-target': target.id, 'data-kind': edge.kind });
    path.append(svgElement('title', {}, `${source.name} → ${target.name}\n${edge.evidence.join('\n')}`));
    edges.append(path);
  }
  world.append(edges);
  const nodes = svgElement('g', { class: 'nodes' });
  for (const node of layout.nodes.filter(n => !n.dummy)) {
    const parentCount = relationCatalog.parents.get(node.id).length;
    const group = svgElement('g', { class: 'graph-node', 'data-id': node.id, 'data-parent-count': parentCount, 'data-layer': node.layer, transform: `translate(${node.x},${node.y})`, 'aria-hidden': 'true' });
    group.append(svgElement('circle', { class: 'hit-area', r: 12, fill: 'transparent' }));
    group.append(svgElement('circle', { class: 'node-dot', r: node.level === 0 ? 6 : 5, fill: node.level === 0 ? color(node) : '#172019', stroke: parentCount > 1 ? '#e1e8cc' : color(node), 'stroke-width': parentCount > 1 ? 2 : 1.5 }));
    const attrs = layout.direction === 'down' ? layout.dense ? { x: 12, y: -11, transform: 'rotate(-50)', 'text-anchor': 'start' } : { x: 0, y: 30, 'text-anchor': 'middle' } : { x: 15, y: 5, 'text-anchor': 'start' };
    label(group, node.name, { ...attrs, class: 'graph-label', fill: node.level === 0 ? color(node) : '#e5e4d4', 'font-size': 14, 'font-weight': node.level === 0 || parentCount > 1 ? 600 : 400 });
    nodes.append(group);
    const childCount = relationCatalog.children.get(node.id)?.length || 0;
    if (node.level > 0 && childCount) {
      const open = svgElement('g', { class: 'open-branch', 'data-open-id': node.id, transform: `translate(${node.x + (layout.direction === 'down' ? 21 : node.name.length * 8.5 + 35)},${node.y + (layout.direction === 'down' ? 15 : 0)})` });
      open.append(svgElement('rect', { x: -9, y: -9, width: 18, height: 18, rx: 3, fill: '#263424', stroke: '#53654a' }));
      label(open, '+', { x: 0, y: 5, 'text-anchor': 'middle', fill: color(node), 'font-size': 16 });
      open.append(svgElement('title', {}, `Open ${node.name}: ${childCount} variants`)); nodes.append(open);
    }
  }
  world.append(nodes);
}

function applyTransform() {
  if (!world) return;
  viewOffset = { x: Math.max(16, (container.clientWidth - layout.width * scale) / 2), y: Math.max(16, (container.clientHeight - layout.height * scale) / 2) };
  world.setAttribute('transform', `translate(${viewOffset.x},${viewOffset.y}) scale(${scale})`);
  chart.style.width = `${Math.max(container.clientWidth - 2, layout.width * scale + 32)}px`;
  chart.style.height = `${Math.max(container.clientHeight - 2, layout.height * scale + 32)}px`;
  $('zoom-value').textContent = `${Math.round(scale * 100)}%`;
  highlight(hoveredId || state.selectedId);
}
function resetView() { scale = 1; applyTransform(); container.scrollTop = 0; container.scrollLeft = 0; }
function zoomAt(factor, x = container.clientWidth / 2, y = container.clientHeight / 2) {
  if (!layout) return;
  const worldX = (container.scrollLeft + x - viewOffset.x) / scale, worldY = (container.scrollTop + y - viewOffset.y) / scale;
  scale = Math.max(.85, Math.min(2.5, scale * factor)); applyTransform();
  container.scrollLeft = worldX * scale + viewOffset.x - x;
  container.scrollTop = worldY * scale + viewOffset.y - y;
}
function ancestorIds(id) {
  const ids = new Set(id ? [id] : []), queue = [...ids];
  for (let i = 0; i < queue.length; i++) for (const parent of layout.parents.get(queue[i]) || []) if (!ids.has(parent)) { ids.add(parent); queue.push(parent); }
  return ids;
}
function highlight(id) {
  if (!world) return;
  const active = id ? ancestorIds(id) : null;
  if (active) {
    const queue = [id];
    for (let i = 0; i < queue.length; i++) for (const child of layout.children.get(queue[i]) || []) if (!active.has(child)) { active.add(child); queue.push(child); }
  }
  for (const edge of world.querySelectorAll('.graph-edge')) edge.style.opacity = active ? (active.has(edge.dataset.source) && active.has(edge.dataset.target) ? '1' : '.14') : '1';
  for (const group of world.querySelectorAll('.graph-node')) {
    group.classList.toggle('selected-node', group.dataset.id === id);
    group.style.opacity = '1';
  }
}

// Genres with no parent and no child link in the selected dataset. They would be drawn
// without any arrow, so they are kept out of the chart and listed separately.
function unconnectedGenres() {
  const q = state.query.trim().toLowerCase();
  return relationCatalog.nodes.filter(node => !relationCatalog.parents.get(node.id).length && !relationCatalog.children.get(node.id).length &&
    node.familyIds.some(id => state.families.has(id)) &&
    (!q || node.sourceRecords.some(row => [row.name, row.aliases, row.region, row.era].some(value => String(value || '').toLowerCase().includes(q)))))
    .sort((a, b) => a.name.localeCompare(b.name));
}
function isSelectable(id) { return !!id && (layout.byId.has(id) || unconnected.some(node => node.id === id)); }
function updateUnconnectedList() {
  const total = relationCatalog.nodes.filter(node => !relationCatalog.parents.get(node.id).length && !relationCatalog.children.get(node.id).length).length;
  $('unconnected').hidden = !total;
  if (!total) return;
  $('unconnected-count').textContent = unconnected.length === total ? `${total}` : `${unconnected.length} of ${total} shown`;
  $('unconnected-list').replaceChildren(...unconnected.map(node => {
    const button = document.createElement('button');
    button.className = 'unconnected-genre'; button.dataset.id = node.id; button.setAttribute('aria-pressed', String(node.id === state.selectedId));
    button.innerHTML = `<span>${escapeHtml(node.name)}</span>${node.region ? `<small>${escapeHtml(node.region)}</small>` : ''}`;
    button.addEventListener('click', () => { selectRecord(node.id); updateUnconnectedList(); $('record-details').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    return button;
  }));
}

function updateRecordOptions() {
  const select = $('record-select'); select.replaceChildren(new Option('Choose a genre…', ''));
  const visible = graph.nodes;
  for (const family of currentFamilies()) {
    const nodes = visible.filter(node => familyOf(node) === family.id).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    if (!nodes.length) continue;
    const group = document.createElement('optgroup'); group.label = family.name;
    for (const node of nodes) group.append(new Option(node.name, node.id)); select.append(group);
  }
  select.value = state.selectedId; select.disabled = !visible.length;
}
function selectRecord(id, center = false) {
  id = relationCatalog.recordToNodeId.get(id) || id;
  if (id !== state.selectedId) detailSourceId = '';
  state.selectedId = isSelectable(id) ? id : '';
  $('record-select').value = state.selectedId; updateDetails(); highlight(state.selectedId);
  if (center && layout.byId.has(state.selectedId)) {
    const node = layout.byId.get(state.selectedId);
    container.scrollLeft = node.x * scale + viewOffset.x - container.clientWidth / 2;
    container.scrollTop = node.y * scale + viewOffset.y - container.clientHeight / 2;
  }
}
function openBranch(id) { state.focusId = id; state.selectedId = id; state.query = ''; state.variants = 'all'; state.sharedOnly = false; render(); }
function updateDetails() {
  const panel = $('record-details'), concept = relationCatalog.byId.get(state.selectedId); panel.hidden = !concept;
  const sourceRows = concept?.sourceRecords || (concept ? [concept] : []);
  const node = sourceRows.find(row => row.genre_id === detailSourceId) || sourceRows[0];
  if (!node) { panel.replaceChildren(); return; }
  panel.style.setProperty('--record-color', color(node));
  const metadata = activeDataset.parentSource === 'musicbrainz'
    ? [['LEVEL', node.level === 0 ? 'Top level' : `${node.level} below top level`], ['ORIGIN', node.region || 'Not specified'], ['ALIASES', node.aliases || 'None']]
    : [['LEVEL', ['Main genre', 'Subgenre', 'Expanded variant'][node.level]], ['REGION', node.region || 'Not specified'], ['ERA TAG', node.era || 'Not specified'], ['TEMPO', node.bpm_min > 0 && node.bpm_max > 0 ? `${node.bpm_min}–${node.bpm_max} BPM (approx.)` : 'Not specified'], ['MOOD TAGS', node.tags_mood?.split(',').join(', ') || 'Not specified'], ['CONTEXT TAGS', node.tags_context?.split(',').join(', ') || 'Not specified']];
  const count = relationCatalog.children.get(concept.id)?.length || 0;
  const parentEdges = relationCatalog.edges.filter(edge => edge.target === concept.id);
  const parentInfo = parentEdges.length ? `<div class="parent-connections"><span>DIRECT PARENTS</span>${parentEdges.map(edge => `<div><strong>${escapeHtml(relationCatalog.byId.get(edge.source).name)}</strong><small>${{ enriched: 'Enriched extra parent', fusion: 'Fusion of (component genre)' }[edge.kind] || (activeDataset.parentSource === 'musicbrainz' ? 'Subgenre of' : 'Original parent')}${edge.implied ? ` · also implied via ${edge.impliedVia.map(id => escapeHtml(relationCatalog.byId.get(id).name)).join(', ')}${state.hideImplied ? ' (arrow hidden)' : ''}` : ''}</small></div>`).join('')}</div>` : '';
  const influenceList = (label, list) => list?.length ? `<div class="parent-connections"><span>${label} (${list.length})</span><div><small>${list.map(escapeHtml).join(', ')}</small></div></div>` : '';
  const influenceInfo = influenceList('INFLUENCED BY', node.influenced_by) + influenceList('INFLUENCED', node.influenced) + (node.musicbrainz_url ? `<p class="record-path"><a class="text-link" href="${escapeHtml(node.musicbrainz_url)}" target="_blank" rel="noopener">View on MusicBrainz ↗</a></p>` : '');
  const sourcePicker = sourceRows.length > 1 ? `<label class="source-picker">SOURCE RECORD <select id="metadata-source">${sourceRows.map(row => `<option value="${escapeHtml(row.genre_id)}"${row.genre_id === node.genre_id ? ' selected' : ''}>${escapeHtml(row.root_name)} / ${escapeHtml(row.name)}</option>`).join('')}</select></label>` : '';
  const paths = [...new Set(sourceRows.flatMap(row => splitPaths(row.all_paths || row.path)))];
  const pathsInfo = `<details class="all-paths"${paths.length > 1 ? ' open' : ''}><summary>Paths in ${escapeHtml(activeDataset.label)} (${paths.length})</summary><ul>${paths.map(path => `<li>${escapeHtml(path)}</li>`).join('')}</ul></details>`;
  panel.innerHTML = `<div><div class="eyebrow">${sourceRows.length > 1 ? `Shared genre · ${sourceRows.length} source records` : escapeHtml(node.notes)}</div><h2>${escapeHtml(node.name)}</h2><div class="record-path">${escapeHtml(node.path)}</div>${sourcePicker}${parentInfo}${influenceInfo}${pathsInfo}</div><dl class="record-metadata">${metadata.map(([key, value]) => `<div><dt>${key}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl><div class="record-actions"><button class="close-record" aria-label="Close genre details">×</button>${count ? `<button class="focus-branch">Open ${count} children ↗</button>` : '<span class="record-path">Leaf of this graph</span>'}</div>`;
  panel.querySelector('.close-record').addEventListener('click', () => selectRecord(''));
  panel.querySelector('.focus-branch')?.addEventListener('click', () => openBranch(concept.id));
  panel.querySelector('#metadata-source')?.addEventListener('change', event => { detailSourceId = event.target.value; updateDetails(); });
}
function updateDataNote() {
  $('coverage-count').textContent = `${graph.nodes.filter(n => n.era).length} era-tagged / ${graph.nodes.filter(n => n.region).length} region-tagged`;
  $('data-note-text').innerHTML = `<strong>${escapeHtml(activeDataset.label)}.</strong> ${{ enriched: 'Solid arrows are original parents; dashed arrows are extra parents from the enriched CSV.', musicbrainz: 'Solid arrows are MusicBrainz subgenre links; dashed arrows point from the genres a fusion genre combines. Influences are listed in genre details.' }[state.datasetId] || 'Arrows use the original CSV parent links.'}${state.hideImplied ? ' Links already implied by a longer path are hidden; genre details still list them.' : ''} Crossings: ${layout.beforeCrossings} → ${layout.afterCrossings}.`;
}
function showTooltip(event, target) {
  const tooltip = $('tooltip');
  {
    const id = target?.dataset.id || target?.dataset.target || target?.dataset.openId, node = relationCatalog.byId.get(id);
    if (!node) { tooltip.hidden = true; return; }
    const parents = relationCatalog.parents.get(id).map(parent => relationCatalog.byId.get(parent).name).join(' + ');
    tooltip.innerHTML = `<strong style="color:${color(node)}">${escapeHtml(node.name)}</strong><span>${parents ? `Parents: ${escapeHtml(parents)}` : escapeHtml(node.path)}</span><span>${node.sourceRecords?.length > 1 ? `${node.sourceRecords.length} source records combined · ` : ''}Click to inspect</span>`;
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
  const target = event.target.closest('.graph-node,.graph-edge,.open-branch');
  const id = target?.dataset.id || target?.dataset.target || '';
  if (id !== hoveredId) { hoveredId = id; highlight(id || state.selectedId); }
  if (target) showTooltip(event, target); else $('tooltip').hidden = true;
});
document.addEventListener('mouseup', event => {
  if (!drag || event.button !== 0) return;
  drag = null; chart.classList.remove('dragging');
  if (!dragged) {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.graph-node,.graph-edge,.open-branch');
    if (target?.dataset.openId) openBranch(target.dataset.openId);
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
  const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = `branch-${state.datasetId}-connected-genres.svg`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function start() {
  try {
    const loaded = await Promise.allSettled(DATASETS.map(async config => {
      const response = await fetch(config.file);
      if (!response.ok) throw new Error(`${config.file} request failed (${response.status}).`);
      const relations = config.relationsFile ? await fetch(config.relationsFile).then(r => { if (!r.ok) throw new Error(`${config.relationsFile} request failed (${r.status}).`); return r.text(); }) : undefined;
      return createDataset(config.id, await response.text(), relations);
    }));
    const failures = [];
    loaded.forEach((result, i) => { if (result.status === 'fulfilled') datasets.set(DATASETS[i].id, result.value); else failures.push(`${DATASETS[i].label}: ${result.reason.message}`); });
    if (!datasets.size) throw new Error(failures.join(' '));
    const initialId = datasets.has(state.datasetId) ? state.datasetId : datasets.keys().next().value;
    activeDataset = datasets.get(initialId); records = activeDataset.records; relationCatalog = activeDataset.catalog;
    initializeControls();
    for (const option of $('dataset-select').options) if (!datasets.has(option.value)) { option.disabled = true; option.textContent += ' (unavailable)'; }
    $('dataset-warning').hidden = !failures.length; $('dataset-warning').textContent = failures.join(' ');
    activateDataset(initialId);
  } catch (error) {
    $('loading-state').replaceChildren();
    const title = document.createElement('p'); title.textContent = 'The dataset could not be loaded.';
    const help = document.createElement('p'); help.style.cssText = 'font:14px Arial,sans-serif;line-height:1.8;max-width:400px;text-align:center';
    help.textContent = location.protocol === 'file:' ? 'Run npm start, then open http://localhost:4173.' : `${error.message} Refresh to try again.`;
    $('loading-state').append(title, help); $('graph-count').textContent = 'Dataset unavailable'; console.error(error);
  }
}
start();
