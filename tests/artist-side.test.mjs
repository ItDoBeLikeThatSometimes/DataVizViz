import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutArtist } from '../artist-side.js';
import { artistQuery, rankArtists } from '../artist.js';
import { realModel } from './helpers.mjs';

const model = realModel();
const genre = name => model.genres.find(g => g.mbName === name);
const tag = (name, count) => ({ id: genre(name).id, name, count });
// Votes as MusicBrainz returned them for Skrillex.
const skrillex = { id: 'x', name: 'Skrillex', genres: [tag('brostep', 19), tag('dubstep', 16), tag('electronic', 15), tag('electro house', 5), tag('trap', 3), tag('hip hop', 2), tag('pop', 2), { id: 'not-in-snapshot', name: 'new genre', count: 9 }] };

test('the fingerprint groups the artist\'s genres into one slice per top-level family', () => {
  const layout = layoutArtist(model, skrillex);
  assert.equal(layout.nodes.length, 7, 'genres missing from the snapshot are left out');
  assert.equal(layout.hidden, 0);
  const families = layout.slices.map(s => s.name);
  assert.equal(families[0], 'Electronic', 'heaviest family first');
  assert(families.includes('Hip hop') && families.includes('Pop'));
  const total = layout.slices.reduce((n, s) => n + (s.end - s.start), 0);
  assert(Math.abs(total - 2 * Math.PI) < 1e-9, 'slices fill the record');
  for (const n of layout.nodes) {
    const s = layout.slices.find(x => x.id === n.family);
    assert(n.angle >= s.start - 1e-9 && n.angle <= s.end + 1e-9, `${n.genre.name} inside its slice`);
  }
});

test('more votes sit nearer the label and get bigger dots', () => {
  const layout = layoutArtist(model, skrillex), by = name => layout.nodes.find(n => n.genre.mbName === name);
  assert.equal(by('brostep').r, layout.rIn);
  assert(by('brostep').r < by('dubstep').r && by('dubstep').r < by('pop').r);
  assert.equal(by('pop').r, layout.rOut, 'the fewest votes shown sit on the outer ring');
  assert(by('brostep').size > by('pop').size);
  const { x, y, width, height } = layout.bounds;
  assert(Math.abs(x + width / 2 - layout.center.x) < 1e-9 && Math.abs(y + height / 2 - layout.center.y) < 1e-9, 'bounds centred on the label');
});

test('an artist without genre votes still gets a record', () => {
  const layout = layoutArtist(model, { id: 'y', name: 'Nobody', genres: [] });
  assert.equal(layout.nodes.length, 0);
  assert.equal(layout.slices.length, 0);
  assert(layout.bounds.width > 0);
});

test('single-vote genres are left out, unless that would leave nothing', () => {
  const layout = layoutArtist(model, { ...skrillex, genres: [...skrillex.genres, tag('house', 1), tag('techno', 1)] });
  assert.equal(layout.nodes.length, 7);
  assert.equal(layout.hidden, 2);
  assert(!layout.nodes.some(n => n.count === 1));
  const weak = layoutArtist(model, { id: 'z', name: 'Unknown', genres: [tag('house', 1), tag('techno', 1)] });
  assert.equal(weak.nodes.length, 2, 'all single votes: keep them');
  assert.equal(weak.hidden, 0);
});

test('artist search forgives typos and puts well-known artists first', () => {
  const q = artistQuery('radiohed');
  assert(q.includes('artist:"radiohed"') && q.includes('radiohed*') && q.includes('radiohed~'));
  assert(!artistQuery('a:b (c)').includes(':b'), 'Lucene special characters are removed');
  const ranked = rankArtists([
    { name: 'Radio Head Band', score: 100, listens: 300 },
    { name: 'Radiohead', score: 92, listens: 134000000 },
  ]);
  assert.equal(ranked[0].name, 'Radiohead', 'a much more listened-to artist beats a slightly better name match');
  const exact = rankArtists([{ name: 'Flume', score: 100, listens: 9000000 }, { name: 'Flumé', score: 80, listens: 2000 }]);
  assert.equal(exact[0].name, 'Flume');
});

// Label and dot boxes come from the layout module (labelBox, dotBox, boxesOverlap).
async function overlapsIn(layout) {
  const { labelBox, dotBox, boxesOverlap } = await import('../artist-side.js');
  const c = { x: 0, y: 0 }, k = layout.emphasis;
  const boxes = [...layout.nodes.filter(n => n.label).map(n => labelBox(n, c, k)), ...layout.nodes.map(n => dotBox(n, c, k))];
  const found = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    if (boxes[i].n === boxes[j].n || boxes[i].dot && boxes[j].dot) continue;
    if (boxesOverlap(boxes[i], boxes[j])) found.push(`${boxes[i].n.genre.name} × ${boxes[j].n.genre.name}`);
  }
  return found;
}

test('side B genre labels never overlap each other or the dots, for crowded artists too', async () => {
  let seed = 11; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const inFamily = name => model.genres.filter(g => g.connected && model.familyById.get(g.family)?.name === name);
  for (let s = 0; s < 60; s++) {
    const genres = [];
    for (const [family, n] of [['Electronic', 3 + s % 25], ['Rock', s % 9], ['Jazz', s % 4], ['Pop', s % 6]])
      for (const g of inFamily(family).sort(() => rand() - 0.5).slice(0, n)) genres.push({ id: g.id, name: g.mbName, count: 2 + Math.floor(rand() ** 2 * 20) });
    const layout = layoutArtist(model, { name: 'Test', genres });
    assert.deepEqual(await overlapsIn(layout), [], `${layout.nodes.length} genres`);
  }
});

test('side B slices are a pie of the votes: angles match vote shares, printed percentages add up to 100', async () => {
  let seed = 5; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const inFamily = name => model.genres.filter(g => g.connected && model.familyById.get(g.family)?.name === name);
  let hidden = 0;
  for (let s = 0; s < 200; s++) {
    // Lopsided artists: one family with most votes, others with several weak genres in thin slices.
    const fams = ['Electronic', 'Rock', 'Jazz', 'Pop', 'Hip hop', 'Folk'], big = fams[s % fams.length], genres = [];
    for (const fam of fams) for (const g of inFamily(fam).sort(() => rand() - 0.5).slice(0, fam === big ? 1 + Math.floor(rand() * 4) : Math.floor(rand() * 8)))
      genres.push({ id: g.id, name: g.mbName, count: fam === big ? 20 + Math.floor(rand() * 60) : 2 + Math.floor(rand() * 3) });
    if (!genres.length) continue;
    const layout = layoutArtist(model, { name: 'T', genres }), total = layout.nodes.reduce((a, n) => a + n.count, 0);
    for (const sl of layout.slices) {
      const votes = sl.genres.reduce((a, g) => a + g.count, 0);
      assert(Math.abs((sl.end - sl.start) / (2 * Math.PI) - votes / total) < 1e-9, 'slice angle = vote share');
    }
    assert.equal(layout.slices.reduce((a, sl) => a + sl.percent, 0), 100);
    assert.deepEqual(await overlapsIn(layout), []);
    hidden += layout.nodes.filter(n => !n.label).length;
  }
  assert(hidden > 0, 'crowded thin slices do hide some labels');
});

test('colour-blind safe side B: touching slices always get a checked pair, distinct up to seven', async () => {
  const { safeSliceColors } = await import('../artist-side.js');
  const PASS = ['0111111', '1011111', '1101110', '1110111', '1111011', '1111101', '1101110'].map(r => [...r].map(Number));
  const ringOk = seq => seq.length < 2 || seq.every((c, i) => PASS[c][seq[(i + 1) % seq.length]] === 1);
  for (let n = 1; n <= 25; n++) {
    const seq = safeSliceColors(n);
    assert.equal(seq.length, n);
    assert(ringOk(seq), `${n} slices: ${seq}`);
    if (n <= 7) assert.equal(new Set(seq).size, n, `${n} slices use ${n} different colours`);
  }
  // Families keep the colour they have when the rule allows it…
  assert.deepEqual(safeSliceColors(3, [4, 0, 1]), [4, 0, 1]);
  // …and change only where two touching slices would clash (2 next to 6 fails; equal colours too).
  const fixed = safeSliceColors(3, [2, 6, 0]);
  assert(ringOk(fixed) && fixed[0] === 2 && fixed[2] === 0);
  const same = safeSliceColors(2, [1, 1]);
  assert(ringOk(same) && same[0] === 1 && same[1] !== 1);
});

test('side B dot area is proportional to votes (lie factor 1) above the visibility floor', async () => {
  const { dotRadius, DOT } = await import('../artist-side.js');
  const lie = (a, b, max) => ((dotRadius(b, max) ** 2 - dotRadius(a, max) ** 2) / dotRadius(a, max) ** 2) / ((b - a) / a);
  for (const [a, b, max] of [[2, 19, 19], [5, 19, 19], [9, 18, 18], [4, 40, 40]]) assert(Math.abs(lie(a, b, max) - 1) < 1e-9, `${a} → ${b} of ${max}`);
  assert.equal(dotRadius(1, 400), DOT.min);   // far below the strongest genre: kept visible
});

test('side B: one colour per slice; extra families share one "Other families" slice', async () => {
  const { OTHER_FAMILIES, SAFE_SLICE_COLORS } = await import('../artist-side.js');
  let seed = 9; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const families = model.families.filter(f => f.id !== '__no_parent').slice(0, 40);
  for (const mode of ['original', 'relation']) {
    model.setColorMode(mode);
    for (let s = 0; s < 40; s++) {
      const genres = [];
      for (const f of families.filter(() => rand() < 0.35)) {
        const g = model.genres.find(x => x.connected && x.family === f.id && !genres.some(y => y.id === x.id));
        if (g) genres.push({ id: g.id, name: g.mbName, count: 2 + Math.floor(rand() * 20) });
      }
      if (!genres.length) continue;
      const layout = layoutArtist(model, { name: 'T', genres });
      const colours = layout.slices.map(sl => sl.color);
      assert.equal(new Set(colours).size, colours.length, `${mode}: every slice has its own colour`);
      assert(layout.slices.filter(sl => sl.id === OTHER_FAMILIES).length <= 1);
      if (mode === 'relation') assert(layout.slices.filter(sl => sl.id !== OTHER_FAMILIES).length <= SAFE_SLICE_COLORS.length);
      const total = layout.nodes.reduce((a, n) => a + n.count, 0);
      for (const sl of layout.slices) assert(Math.abs((sl.end - sl.start) / (2 * Math.PI) - sl.genres.reduce((a, g) => a + g.count, 0) / total) < 1e-9);
    }
  }
  model.setColorMode('original');
});

test('side B vote scale: outer ring pinned at 2 votes, so close counts sit close together', async () => {
  const { MIN_VOTES } = await import('../artist-side.js');
  const names = ['techno', 'house', 'trance'];
  const g = (name, count) => ({ id: model.genres.find(x => x.mbName === name).id, name, count });
  const layout = layoutArtist(model, { name: 'T', genres: [g('techno', 19), g('house', 18)] });
  assert.equal(layout.min, MIN_VOTES);
  const r = name => layout.nodes.find(n => n.genre.mbName === name).r;
  assert(r('house') - r('techno') < (layout.rOut - layout.rIn) / 10, '18 and 19 votes are not a ring apart');
  const withTwo = layoutArtist(model, { name: 'T', genres: [g('techno', 19), g('trance', 2)] });
  assert.equal(withTwo.nodes.find(n => n.genre.mbName === 'trance').r, withTwo.rOut, '2 votes sit on the outer ring');
  assert.equal(names.length, 3);
});
