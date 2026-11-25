import test from 'node:test';
import assert from 'node:assert/strict';
import { panelContent, loadGenreInfo } from '../genre-panel.js';
import { realModel } from './helpers.mjs';

const model = realModel();
const id = name => model.genres.find(g => g.mbName === name).id;

test('the window combines genre information with the MusicBrainz relations', () => {
  const shoegaze = id('shoegaze');
  const info = { genres: { [shoegaze]: {
    wikidata: 'Q1', description: 'subgenre of indie and alternative rock', inception: 1988, countries: ['United Kingdom'],
    summary: { text: 'Shoegaze is…', title: 'Shoegaze', url: 'https://en.wikipedia.org/wiki/Shoegaze', bytes: 30000 },
    image: null, artists: [{ name: 'Slowdive', wikidata: 'Q2', spotify: 'abc', musicbrainz: 'mb' }] } } };
  const c = panelContent(model, info, shoegaze);
  assert.equal(c.name, 'Shoegaze');
  assert.equal(c.description, 'subgenre of indie and alternative rock');
  assert.deepEqual(c.facts.find(([k]) => k === 'Emerged'), ['Emerged', '1988']);
  const rel = Object.fromEntries(c.relations.map(([k, list]) => [k, list.map(x => x.name)]));
  assert.deepEqual(rel['Subgenre of'], ['Alternative rock']);
  assert(rel['Influenced by'].includes('Dream pop'));
  assert.equal(c.artists[0].name, 'Slowdive');
  assert.equal(c.wikidata, 'https://www.wikidata.org/wiki/Q1');
});

test('without genre information the window still shows the MusicBrainz facts', () => {
  const c = panelContent(model, null, id('edm'));
  assert.equal(c.summary, null);
  assert.deepEqual(c.artists, []);
  assert(c.relations.some(([k, list]) => k === 'Led to' && list.length > 50));
});

test('a more in-depth article in another language is named in English', () => {
  const g = id('edm');
  const c = panelContent(model, { genres: { [g]: { other: { lang: 'fr', title: 'Musique électronique de danse', bytes: 50000, englishBytes: 3000, url: 'x' }, artists: [], countries: [] } } }, g);
  assert.equal(c.other.language, 'French');
});

test('a missing information file is not an error', async () => {
  assert.equal(await loadGenreInfo(() => Promise.reject(new Error('404'))), null);
});

test('artists linked from the Wikipedia article are listed separately from the top five', () => {
  const g = id('dubstep');
  const c = panelContent(model, { genres: { [g]: { artists: [{ name: 'Skream' }], notable: [{ name: 'Skrillex', lead: true }], countries: [] } } }, g);
  assert.deepEqual(c.artists.map(a => a.name), ['Skream']);
  assert.deepEqual(c.notable.map(a => [a.name, a.lead]), [['Skrillex', true]]);
  assert.deepEqual(panelContent(model, null, g).notable, []);
});

test('the genre pick is the genre-tagged album, kept apart from the artists', () => {
  const g = id('dubstep');
  const tracks = { genres: { [g]: { spotify: 'abc', title: 'Bangarang', artist: 'Skrillex', type: 'EP', year: '2011', tagVotes: 8 } } };
  assert.equal(panelContent(model, null, g, tracks).album.title, 'Bangarang');
  assert.equal(panelContent(model, null, g).album, null);
});
