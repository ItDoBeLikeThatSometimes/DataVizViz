import { readFileSync } from 'node:fs';
import { buildGenreModel, DATA_FILES } from '../genres.js';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
export const realData = () => ({ genres: read(DATA_FILES.genres), relations: read(DATA_FILES.relations) });
let cached;
export const realModel = () => (cached ??= buildGenreModel(realData().genres, realData().relations));

/** Small hand-written dataset. relations: [genre, relation, related] by name. */
export function fixture(names, relations) {
  const id = name => `id-${name.replace(/\W+/g, '-')}`;
  const genres = ['mbid,name,disambiguation,aliases,origin_areas,musicbrainz_url',
    ...names.map(n => `${id(n)},${n},,,,https://musicbrainz.org/genre/${id(n)}`)].join('\n');
  const rels = ['genre_mbid,genre,relation,related_mbid,related_genre',
    ...relations.map(([g, r, rel]) => `${id(g)},${g},${r},${id(rel)},${rel}`)].join('\n');
  return { genres, relations: rels, id, model: () => buildGenreModel(genres, rels) };
}
