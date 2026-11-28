import test from 'node:test';
import assert from 'node:assert/strict';
import { selectGraph, selectUnconnected, matchesQuery } from '../graph.js';
import { realModel } from './helpers.mjs';

const model = realModel();
const named = name => model.genres.find(g => g.mbName === name);
const parentsIncluded = graph => graph.nodes.every(g => model.parents.get(g.id).every(p => graph.nodes.some(n => n.id === p)));

test('the default graph draws every connected genre and no unconnected one', () => {
  const graph = selectGraph(model);
  assert.equal(graph.nodes.length, model.genres.filter(g => g.connected).length);
  assert.equal(graph.edges.length, model.links.length);
  assert(graph.nodes.every(g => g.connected));
  assert.equal(selectUnconnected(model).length, model.genres.filter(g => !g.connected).length);
});

test('search is accent-insensitive, covers aliases and origins, and keeps all ancestors', () => {
  assert(matchesQuery(named('kasékò'), 'kaseko'));
  const techno = selectGraph(model, { query: 'techno' });
  assert(techno.matchedIds.has(named('detroit techno').id));
  assert(techno.nodes.some(g => g.mbName === 'electronic'), 'ancestors are included as context');
  assert(parentsIncluded(techno));
  const alias = named('2-step').aliases[0];
  assert(selectGraph(model, { query: alias }).matchedIds.has(named('2-step').id));
  const unconnectedMatches = selectUnconnected(model, { query: 'kaseko' });
  assert(unconnectedMatches.every(g => !g.connected) && unconnectedMatches.length >= 1);
});

test('family filters', () => {
  assert.equal(selectGraph(model, { families: [] }).nodes.length, 0);
  const metal = selectGraph(model, { families: [named('metal').family] });
  assert([...metal.matchedIds].every(id => model.byId.get(id).familyIds.includes(named('metal').family)));
  assert(parentsIncluded(metal));
});

test('genre search ranks exact and prefix matches first and finds aliases and origins', async () => {
  const { searchGenres } = await import('../graph.js');
  const top = q => searchGenres(model, q).results[0];
  assert.equal(top('techno').genre.mbName, 'techno');
  assert.equal(top('hip').genre.mbName, 'hip hop', 'ties go to the better-connected genre');
  assert.equal(top('shoe').genre.mbName, 'shoegaze');
  const rnb = top('rnb');
  assert.equal(rnb.genre.mbName, 'r&b'); assert.equal(rnb.matchedOn, 'alias');
  assert(searchGenres(model, 'japan').results.some(r => r.matchedOn === 'origin'));
  assert.deepEqual(searchGenres(model, 'kaseko').results.map(r => r.genre.mbName).sort(), ['kaseko', 'kasékò']);
  const all = searchGenres(model, 'techno', { limit: 5 });
  assert.equal(all.results.length, 5);
  assert.equal(all.total, model.genres.filter(g => matchesQuery(g, 'techno')).length, 'total counts every match');
  assert.deepEqual(searchGenres(model, '   '), { results: [], total: 0 });
});

test('genre search forgives small typos, after every real match', async () => {
  const { searchGenres, editDistance } = await import('../graph.js');
  assert.equal(editDistance('shogaze', 'shoegaze'), 1);
  assert.equal(editDistance('dubstpe', 'dubstep'), 1, 'swapped letters count once');
  const top = q => searchGenres(model, q).results[0];
  assert.equal(top('shogaze').genre.mbName, 'shoegaze'); assert.equal(top('shogaze').matchedOn, 'spelling');
  assert.equal(top('dubstpe').genre.mbName, 'dubstep');
  assert.equal(searchGenres(model, 'shogaze').total, 0, 'typo matches are not counted as matches for the chart filter');
  assert.equal(searchGenres(model, 'jaz').results[0].genre.mbName, 'jazz', 'short queries match by text only');
});
