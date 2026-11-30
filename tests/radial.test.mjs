import test from 'node:test';
import assert from 'node:assert/strict';
import { isUpstream, layoutRadial, navigationPath, neighbourhood, topLevelGenres, trail } from '../radial.js';
import { realModel, fixture } from './helpers.mjs';

const model = realModel();
const id = name => model.genres.find(g => g.mbName === name).id;
const dist = (layout, n) => Math.hypot(n.x - layout.center.x, n.y - layout.center.y);

test('the overview is one ring of top-level genres, starting at 12 o\'clock', () => {
  const layout = layoutRadial(model);
  assert.equal(layout.mode, 'overview');
  assert.deepEqual(layout.nodes.map(n => n.id), topLevelGenres(model));
  assert.equal(layout.nodes[0].id, id('electronic'));
  assert(Math.abs(layout.nodes[0].angle + Math.PI / 2) < 1e-9);
  for (const n of layout.nodes) assert(Math.abs(dist(layout, n) - layout.radius[1]) < 1e-6);
  assert.equal(layoutRadial(model, { families: [model.byId.get(id('jazz')).family] }).nodes.length, 1);
});

test('search shows matching genres, including genres without drawn links', () => {
  const layout = layoutRadial(model, { query: 'kaseko' });
  assert.equal(layout.mode, 'matches');
  assert.deepEqual(layout.nodes.map(n => n.genre.name).sort(), ['Kaseko', 'Kasékò']);
});

test('a centre genre shows its whole neighbourhood once, by relation and ring', () => {
  const techno = model.byId.get(id('techno'));
  const layout = layoutRadial(model, { center: techno.id });
  assert.equal(layout.mode, 'focus');
  assert.equal(layout.nodes[0].id, techno.id);
  assert.equal(dist(layout, layout.nodes[0]), 0);
  const nb = neighbourhood(model, techno.id), group = key => layout.nodes.filter(n => n.group === key).map(n => n.id).sort();
  assert.deepEqual(group('parent'), [id('edm')]);
  assert.equal(group('subgenre').length, 15);
  assert.deepEqual(group('influenced'), [...techno.influenced].sort());
  assert.equal(new Set(layout.nodes.map(n => n.id)).size, layout.nodes.length, 'each genre appears once');
  assert.equal(layout.edges.length, layout.nodes.length - 1, 'one link per neighbour');
  for (const n of layout.nodes.slice(1)) assert(Math.abs(dist(layout, n) - layout.radius[n.ring]) < 1e-6);
  assert(layout.radius[2] > layout.radius[1]);
  // Upstream genres point into the centre, downstream genres out of it.
  const edm = layout.edges.find(e => e.kind === 'parent');
  assert.deepEqual([edm.source, edm.target], [id('edm'), techno.id]);
  assert(Object.values(nb).flat().length === layout.nodes.length - 1);
});

test('the parent group is centred at the top and rings grow so labels never overlap', () => {
  const layout = layoutRadial(model, { center: id('edm') });
  const parent = layout.nodes.find(n => n.group === 'parent');
  assert(Math.abs(parent.angle + Math.PI / 2) < 1e-9);
  for (const ring of [1, 2]) {
    const on = layout.nodes.filter(n => n.ring === ring).sort((a, b) => a.angle - b.angle);
    for (let i = 1; i < on.length; i++) assert((on[i].angle - on[i - 1].angle) * layout.radius[ring] >= 14.9);
  }
});

test('a genre listed in several relations appears in the first one only', () => {
  const f = fixture(['a', 'b'], [['b', 'subgenre_of', 'a'], ['b', 'influenced_by', 'a']]);
  const m = f.model(), nb = neighbourhood(m, f.id('b'));
  assert.deepEqual(nb.parent, [f.id('a')]);
  assert.deepEqual(nb.influencedBy, []);
});

test('small neighbourhoods get larger marks; busy ones and the overview stay at normal size', async () => {
  const { emphasisFor, MAX_EMPHASIS } = await import('../radial.js');
  assert.equal(emphasisFor(3), MAX_EMPHASIS);
  assert.equal(emphasisFor(45), 1);
  assert.equal(emphasisFor(114), 1);
  assert(emphasisFor(20) > 1 && emphasisFor(20) < MAX_EMPHASIS);
  const sparse = layoutRadial(model, { center: id('power noise') }), busy = layoutRadial(model, { center: id('jazz') });
  assert(sparse.emphasis > 1.6);
  assert.equal(busy.emphasis, 1);
  assert.equal(layoutRadial(model).emphasis, 1);
  // Larger labels still never overlap: spacing on each ring grows with the factor.
  for (const layout of [sparse, layoutRadial(model, { center: id('shoegaze') })]) for (const ring of [1, 2]) {
    const on = layout.nodes.filter(n => n.ring === ring).sort((a, b) => a.angle - b.angle);
    for (let i = 1; i < on.length; i++) assert((on[i].angle - on[i - 1].angle) * layout.radius[ring] >= 14.9 * layout.emphasis);
  }
});

test('reported bounds contain every node and stay inside the drawing', () => {
  for (const center of ['', id('power noise'), id('jazz')]) {
    const layout = layoutRadial(model, { center });
    const b = layout.bounds;
    for (const n of layout.nodes) assert(n.x >= b.x && n.x <= b.x + b.width && n.y >= b.y && n.y <= b.y + b.height);
    assert(b.x >= -1 && b.y >= -1 && b.x + b.width <= layout.width + 1 && b.y + b.height <= layout.height + 1);
  }
});

test('the fitted area is centred on the centre genre', () => {
  for (const center of ['', id('nightcore'), id('power noise'), id('jazz')]) {
    const layout = layoutRadial(model, { center }), b = layout.bounds;
    assert(Math.abs(b.x + b.width / 2 - layout.center.x) < 1e-6 && Math.abs(b.y + b.height / 2 - layout.center.y) < 1e-6);
  }
});

test('links run from source to target and stop short of both dots', () => {
  const layout = layoutRadial(model, { center: id('nightcore') });
  const ends = d => { const n = d.match(/-?[\d.]+/g).map(Number); return [{ x: n[0], y: n[1] }, { x: n.at(-2), y: n.at(-1) }]; };
  for (const e of layout.edges) {
    const [start, end] = ends(e.d), s = layout.byId.get(e.source), t = layout.byId.get(e.target);
    const ds = Math.hypot(start.x - s.x, start.y - s.y), dt = Math.hypot(end.x - t.x, end.y - t.y);
    assert(ds > 0 && ds < 40 && dt > 0 && dt < 40, `${e.kind}: starts near its source and ends near its target`);
    assert(Math.hypot(start.x - t.x, start.y - t.y) > Math.hypot(end.x - t.x, end.y - t.y), 'drawn towards the target');
  }
  const parent = layout.edges.find(e => e.kind === 'parent');
  assert.equal(parent.source, id('electronic'));
  assert.equal(parent.target, id('nightcore'));
});

test('upstream genres sit at the top, downstream at the bottom, and rings do not line up', () => {
  const gap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (const name of ['nightcore', 'power noise', 'techno', 'shoegaze']) {
    const layout = layoutRadial(model, { center: id(name) });
    // Busy rings wrap around, so check the direction each block is centred on.
    for (const ring of [1, 2]) for (const [direction, target] of [['in', -Math.PI / 2], ['out', Math.PI / 2]]) {
      const block = layout.nodes.filter(n => n.ring === ring && n.direction === direction);
      if (!block.length || layout.nodes.filter(n => n.ring === ring).length >= 10) continue;   // busy rings wrap around
      const mean = Math.atan2(block.reduce((s, n) => s + Math.sin(n.angle), 0), block.reduce((s, n) => s + Math.cos(n.angle), 0));
      assert(gap(mean, target) < 0.25, `${name}: ${direction} block of ring ${ring} centred on its side`);
    }
    const inner = layout.nodes.filter(n => n.ring === 1), outer = layout.nodes.filter(n => n.ring === 2);
    // At least ~5° apart: about 35 px sideways at the outer ring, enough to keep labels apart.
    if (outer.length < 10) for (const o of outer) assert(inner.every(i => gap(o.angle, i.angle) >= 0.09), `${name}: ${o.genre.name} clear of the inner ring`);
  }
  const nightcore = layoutRadial(model, { center: id('nightcore') });
  assert(Math.sin(nightcore.nodes.find(n => n.group === 'influenced').angle) > 0.9, 'genres it influenced are below it');
});

test('search navigation walks the subgenre trail, one visible link per step', () => {
  const names = path => path.map(x => x ? model.byId.get(x).mbName : '');
  assert.deepEqual(names(navigationPath(model, '', id('dariacore'))), ['electronic', 'edm', 'dariacore']);
  assert.deepEqual(names(navigationPath(model, id('rock'), id('dariacore'))), ['', 'electronic', 'edm', 'dariacore']);
  assert.deepEqual(names(navigationPath(model, id('acid techno'), id('deep house'))), ['techno', 'edm', 'house', 'deep house']);
  assert.deepEqual(names(navigationPath(model, id('indie rock'), id('shoegaze'))), ['shoegaze']);   // already on screen
  assert.deepEqual(names(navigationPath(model, id('deep house'), id('dariacore'))), ['house', 'edm', 'dariacore']);
  assert.equal(navigationPath(model, id('deep house'), id('shoegaze'))[0], '');   // nothing shared: straight out
  assert.deepEqual(navigationPath(model, id('edm'), id('edm')), []);
  assert.deepEqual(names(navigationPath(model, id('dariacore'), id('electronic'))), ['edm', 'electronic']);   // breadcrumb
  assert.deepEqual(navigationPath(model, id('dariacore'), ''), ['']);   // "All genres"
  // Every step is drawn around the previous centre.
  for (const [from, to] of [['', 'acid techno'], ['dariacore', 'bebop'], ['deep house', 'techno']]) {
    let at = from && id(from);
    for (const step of navigationPath(model, at, id(to))) {
      assert(layoutRadial(model, { center: at }).byId.has(step) || step === '', `${at} -> ${step}`);
      at = step;
    }
    assert.equal(at, id(to));
  }
  assert.deepEqual(trail(model, id('dariacore')).map(x => model.byId.get(x).mbName), ['electronic', 'edm', 'dariacore']);
});

test('travel zooms out towards every genre whose arrow points into the centre', () => {
  const centre = id('shoegaze'), groups = neighbourhood(model, centre);
  for (const key of ['parent', 'influencedBy']) assert(groups[key].length && groups[key].every(n => isUpstream(model, centre, n)), key);
  for (const key of ['fusion', 'influenced']) assert(groups[key].length && groups[key].every(n => !isUpstream(model, centre, n)), key);
  assert(isUpstream(model, id('jazz blues'), model.byId.get(id('jazz blues')).fusionOf[0]));   // fusion component
  assert(isUpstream(model, centre, '') && !isUpstream(model, '', centre));
});

test('a genre with nothing above it gets an "All genres" node that leads back to the overview', () => {
  const root = layoutRadial(model, { center: id('electronic') });
  const home = root.byId.get('');
  assert(home && home.ring === 1 && home.group === 'home');
  assert(Math.abs(home.angle + Math.PI / 2) < 0.5, 'in the parent slot at the top');
  assert(!root.edges.some(e => e.source === '' || e.target === ''), 'no link: not a MusicBrainz relation');
  assert(isUpstream(model, id('electronic'), ''));   // travelling there zooms out
  assert(!layoutRadial(model, { center: id('edm') }).byId.has(''), 'genres with a parent go up through it');
});

test('overview dot sizes are graduated: four ordered classes, every family in one', async () => {
  const { SIZE_CLASSES, sizeClass } = await import('../radial-view.js');
  const radii = SIZE_CLASSES.map(c => c.r);
  assert.deepEqual(radii, [...radii].sort((a, b) => a - b), 'larger class, larger dot');
  for (let i = 1; i < radii.length; i++) assert((radii[i] / radii[i - 1]) ** 2 >= 1.7, 'each class at least ~1.7x the area of the one below');
  assert.equal(sizeClass(2).label, '2–4'); assert.equal(sizeClass(4).label, '2–4'); assert.equal(sizeClass(5).label, '5–19');
  assert.equal(sizeClass(99).label, '20–99'); assert.equal(sizeClass(100).label, '100+'); assert.equal(sizeClass(359).label, '100+');
  const counts = model.families.filter(f => f.id !== '__no_parent').map(f => sizeClass(f.count).label);
  assert.deepEqual(SIZE_CLASSES.map(c => counts.filter(l => l === c.label).length), [68, 30, 12, 4]);
});

test('original colours: within a genre view no two coloured families share a colour', async () => {
  const { clashingFamilies } = await import('../radial-view.js');
  model.setColorMode('original');
  let greyed = 0;
  for (const g of model.genres) {
    const layout = layoutRadial(model, { center: g.id });
    if (layout.mode !== 'focus') continue;
    const clash = clashingFamilies(layout, model);
    greyed += clash.size;
    const coloured = [...new Set(layout.nodes.filter(n => n.genre && !clash.has(n.genre.family)).map(n => n.genre.family))];
    const colours = coloured.map(f => model.colorOf({ family: f }));
    assert.equal(new Set(colours).size, colours.length, g.name);
    assert(!clash.has(layout.focus.family), 'the centre genre keeps its colour');
  }
  assert(greyed > 0);
});
