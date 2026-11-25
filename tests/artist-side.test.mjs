import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutArtist } from '../artist-side.js';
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
