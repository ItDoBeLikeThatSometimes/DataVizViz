import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, buildGenreModel, normalizeText, NO_PARENT_FAMILY } from '../genres.js';
import { realData, realModel, fixture } from './helpers.mjs';

test('CSV parsing handles BOM, CRLF, quoted commas, quotes and embedded newlines', () => {
  assert.deepEqual(parseCsv('﻿id,name,note\r\n1,"jazz, blues","a ""quote""\nnext line"\r\n2,plain,\r\n'), [
    { id: '1', name: 'jazz, blues', note: 'a "quote"\nnext line' }, { id: '2', name: 'plain', note: '' },
  ]);
  assert.throws(() => parseCsv('a,b\n1,"open'), /Unclosed/);
  assert.throws(() => parseCsv('a,b\n1'), /fields/);
  assert.throws(() => parseCsv('a,a\n1,2'), /Duplicate/);
});

test('the model keeps every MusicBrainz genre and draws every subgenre and fusion link', () => {
  const model = realModel(), rows = parseCsv(realData().genres), rels = parseCsv(realData().relations);
  assert.equal(model.genres.length, rows.length);
  assert.equal(new Set(model.genres.map(g => g.id)).size, rows.length, 'genres are keyed by MusicBrainz ID');
  const count = kind => rels.filter(r => r.relation === kind).length;
  assert.equal(model.links.filter(l => l.kind === 'subgenre').length, count('subgenre_of'));
  assert.equal(model.links.filter(l => l.kind === 'fusion').length, count('fusion_of'));
  assert.equal(model.genres.reduce((n, g) => n + g.influencedBy.length, 0), count('influenced_by'));
  // kaseko (Suriname) and kasékò (Guiana) are different genres with the same normalised name.
  assert.equal(model.genres.filter(g => normalizeText(g.name) === 'kaseko').length, 2);
});

test('genres carry parents, paths, levels, influences and provenance', () => {
  const model = realModel(), named = name => model.genres.find(g => g.mbName === name);
  const parentNames = g => model.parents.get(g.id).map(id => model.byId.get(id).name).sort();
  const techno = named('techno');
  assert.deepEqual(parentNames(techno), ['EDM']);
  assert.deepEqual(techno.paths, ['Electronic > EDM > Techno']);
  assert.equal(techno.level, 2);
  assert.equal(named('electronic').level, 0);
  assert.deepEqual(parentNames(named('jazz blues')), ['Blues', 'Jazz']);
  assert(named('shoegaze').influencedBy.map(id => model.byId.get(id).name).includes('Dream pop'));
  assert.match(techno.url, /^https:\/\/musicbrainz\.org\/genre\/[0-9a-f-]{36}$/);
});

test('families are top-level genres with subgenres; fusion genres join every family they combine', () => {
  const model = realModel(), named = name => model.genres.find(g => g.mbName === name);
  const ids = new Set(model.families.map(f => f.id));
  assert(model.genres.every(g => ids.has(g.family)));
  assert.equal(model.families.at(-1).id, NO_PARENT_FAMILY);
  assert.equal(named('techno').family, named('electronic').id);
  const jazzBlues = named('jazz blues');
  assert.equal(jazzBlues.family, NO_PARENT_FAMILY, 'no subgenre parent');
  assert(jazzBlues.familyIds.includes(named('jazz').family) && jazzBlues.familyIds.includes(named('blues').family));
  for (const f of model.families) assert.equal(f.count, model.genres.filter(g => g.connected && g.family === f.id).length);
  assert(model.genres.filter(g => !g.connected).every(g => g.family === NO_PARENT_FAMILY));
});

test('implied links are marked with the parents that carry the longer path', () => {
  const f = fixture(['rock', 'alternative rock', 'indie rock', 'pop', 'indie pop'], [
    ['alternative rock', 'subgenre_of', 'rock'], ['indie rock', 'subgenre_of', 'alternative rock'], ['indie rock', 'subgenre_of', 'rock'],
    ['indie pop', 'fusion_of', 'indie rock'], ['indie pop', 'fusion_of', 'pop'],
  ]);
  const model = f.model(), link = (a, b) => model.links.find(l => l.source === f.id(a) && l.target === f.id(b));
  assert.equal(link('rock', 'indie rock').implied, true);
  assert.deepEqual(link('rock', 'indie rock').impliedVia, [f.id('alternative rock')]);
  assert.equal(link('alternative rock', 'indie rock').implied, false);
  assert.equal(link('pop', 'indie pop').implied, false, 'parents from separate families are never implied');
});

test('invalid data is rejected with a clear message', () => {
  const ok = fixture(['a', 'b'], [['b', 'subgenre_of', 'a']]);
  assert.throws(() => buildGenreModel(ok.genres, ok.relations.replace('id-a,a', 'id-x,a')), /unknown genre/);
  assert.throws(() => buildGenreModel(ok.genres, ok.relations.replace('subgenre_of', 'cousin_of')), /Unknown relation/);
  assert.throws(() => buildGenreModel(ok.genres.replace('id-b,b', 'id-a,b'), ok.relations), /Duplicate genre ID/);
  assert.throws(() => buildGenreModel(ok.genres.replace('mbid,', 'id,'), ok.relations), /missing the column mbid/);
  const cycle = fixture(['a', 'b'], [['b', 'subgenre_of', 'a'], ['a', 'fusion_of', 'b']]);
  assert.throws(() => cycle.model(), /cycle/);
  // Influences may form cycles; they are not drawn.
  assert.doesNotThrow(() => fixture(['a', 'b'], [['a', 'influenced_by', 'b'], ['b', 'influenced_by', 'a']]).model());
});

test('display names capitalise the first letter and keep abbreviations in capitals', async () => {
  const { displayName } = await import('../genres.js');
  const cases = { techno: 'Techno', edm: 'EDM', 'r&b': 'R&B', 'alternative r&b': 'Alternative R&B', 'uk garage': 'UK garage', 'hi-nrg': 'Hi-NRG',
    'k-pop': 'K-pop', 'lo-fi hip hop': 'Lo-fi hip hop', 'black midi': 'Black MIDI', hexd: 'HexD', '2-step': '2-step', 'drum and bass': 'Drum and bass', 'électro-chaabi': 'Électro-chaabi' };
  for (const [source, shown] of Object.entries(cases)) assert.equal(displayName(source), shown);
  const model = realModel();
  assert(model.genres.every(g => g.mbName && g.name === displayName(g.mbName)));
  assert(model.genres.every(g => !/^\p{Ll}/u.test(g.name)), 'no displayed name starts with a lower-case letter');
});
