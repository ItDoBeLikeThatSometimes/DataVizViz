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

test('branch focus, shared-only and family filters', () => {
  const focus = selectGraph(model, { focusId: named('techno').id });
  assert(focus.matchedIds.has(named('acid techno').id) && !focus.matchedIds.has(named('house').id));
  const shared = selectGraph(model, { sharedOnly: true });
  assert([...shared.matchedIds].every(id => model.parents.get(id).length > 1));
  assert(parentsIncluded(shared));
  assert.equal(selectGraph(model, { families: [] }).nodes.length, 0);
  const metal = selectGraph(model, { families: [named('metal').family] });
  assert([...metal.matchedIds].every(id => model.byId.get(id).familyIds.includes(named('metal').family)));
});

test('hiding implied links never hides a genre or disconnects it from that parent', () => {
  const shown = selectGraph(model), hidden = selectGraph(model, { hideImplied: true });
  assert.equal(hidden.nodes.length, shown.nodes.length);
  assert.equal(hidden.hiddenImpliedCount, shown.edges.length - hidden.edges.length);
  const up = new Map(hidden.nodes.map(g => [g.id, []]));
  for (const e of hidden.edges) up.get(e.target).push(e.source);
  const reaches = (from, to) => { const q = [to], seen = new Set(); while (q.length) { const id = q.pop(); if (id === from) return true; if (!seen.has(id)) { seen.add(id); q.push(...up.get(id)); } } return false; };
  for (const e of shown.edges.filter(e => e.implied)) assert(reaches(e.source, e.target));
});

test('in the bundling view, matches bring the genres they are linked to by influence', () => {
  const shoegaze = named('shoegaze');
  const plain = selectGraph(model, { query: 'shoegaze' });
  const withInfluences = selectGraph(model, { query: 'shoegaze', influenceNeighbours: true });
  for (const id of [...shoegaze.influencedBy, ...shoegaze.influenced]) {
    assert(!plain.nodes.some(g => g.id === id) || plain.matchedIds.has(id) || plain.contextIds.has(id));
    assert(withInfluences.contextIds.has(id) || withInfluences.matchedIds.has(id));
  }
  assert(withInfluences.nodes.every(g => model.parents.get(g.id).every(p => withInfluences.nodes.some(n => n.id === p))), 'ancestors stay included');
});
