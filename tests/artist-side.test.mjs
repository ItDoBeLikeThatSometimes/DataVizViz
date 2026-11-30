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

// Label boxes on side B: each genre's label runs outward from its dot along its angle.
// Boxes are rotated rectangles; two overlap when no separating axis exists.
function labelBoxes(layout) {
  const k = layout.emphasis, out = [];
  for (const n of layout.nodes) {
    const w = (n.genre.name.length + String(n.count).length + 1.5) * 0.52 * 12.5 * k, h = 12.5 * k * 0.9;
    const r0 = n.r + n.size + 6 * k, u = [Math.cos(n.angle), Math.sin(n.angle)], v = [-u[1], u[0]];
    out.push({ n, c: [layout.center.x + (r0 + w / 2) * u[0], layout.center.y + (r0 + w / 2) * u[1]], u, v, hw: w / 2, hh: h / 2 });
    out.push({ n, dot: true, c: [n.x, n.y], u, v, hw: n.size, hh: n.size });
  }
  return out;
}
const project = (b, axis) => { const c = b.c[0] * axis[0] + b.c[1] * axis[1], e = b.hw * Math.abs(b.u[0] * axis[0] + b.u[1] * axis[1]) + b.hh * Math.abs(b.v[0] * axis[0] + b.v[1] * axis[1]); return [c - e, c + e]; };
const boxesOverlap = (a, b) => [a.u, a.v, b.u, b.v].every(axis => { const p = project(a, axis), q = project(b, axis); return p[1] > q[0] + 0.5 && q[1] > p[0] + 0.5; });

test('side B genre labels never overlap each other or the dots, for crowded artists too', () => {
  let seed = 11; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const inFamily = name => model.genres.filter(g => g.connected && model.familyById.get(g.family)?.name === name);
  for (let s = 0; s < 60; s++) {
    const genres = [];
    for (const [family, n] of [['Electronic', 3 + s % 25], ['Rock', s % 9], ['Jazz', s % 4], ['Pop', s % 6]])
      for (const g of inFamily(family).sort(() => rand() - 0.5).slice(0, n)) genres.push({ id: g.id, name: g.mbName, count: 2 + Math.floor(rand() ** 2 * 20) });
    const layout = layoutArtist(model, { name: 'Test', genres }), boxes = labelBoxes(layout);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      if (boxes[i].n === boxes[j].n || boxes[i].dot && boxes[j].dot) continue;
      assert(!boxesOverlap(boxes[i], boxes[j]), `${boxes[i].n.genre.name} and ${boxes[j].n.genre.name} overlap (${layout.nodes.length} genres)`);
    }
  }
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
