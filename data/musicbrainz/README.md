# MusicBrainz genre dataset

A genre dataset built only from MusicBrainz data. Nothing is inferred, merged or added by hand,
and none of the project's earlier datasets are used.

- **Source:** official MusicBrainz full export `mbdump.tar.bz2`, export `20261121-002203`
  (replication timestamp in `raw/TIMESTAMP`, schema version in `raw/SCHEMA_SEQUENCE`).
- **Licence:** MusicBrainz core data is CC0 (public domain); see `raw/COPYING`.
- **Rebuild:** `bash scripts/fetch_musicbrainz_dump.sh 20261121-002203` then
  `python scripts/build_musicbrainz_genres.py`. The fetch streams the 7 GB archive, keeps only the
  genre tables, and checks the archive's SHA-256 against the published `SHA256SUMS`.
- **Statistics:** see [STATS.md](STATS.md).

## genres.csv — one row per genre

| Column | Meaning |
| --- | --- |
| `mbid` | MusicBrainz genre ID (stable) |
| `name` | Genre name as written in MusicBrainz (lower case) |
| `disambiguation` | MusicBrainz comment distinguishing equal names |
| `aliases` | Alternative names, `\|`-separated (search hints excluded) |
| `origin_areas` | Areas linked with "genre origin" ("<genre> is a genre from <area>"), `\|`-separated |
| `subgenre_of` | Parent genre names, `\|`-separated (empty = no parent in MusicBrainz) |
| `parent_count`, `subgenre_count` | Number of parents / direct subgenres |
| `fusion_of_count`, `fusion_genre_count` | Genres this is a fusion of / fusion genres that include it |
| `influenced_by_count`, `influenced_count` | Genres that influenced it / genres it influenced |
| `musicbrainz_url` | Link to the genre page, for provenance |

## genre_relations.csv — one row per relationship

Each row reads as a sentence: `<genre> <relation> <related_genre>`.

| `relation` | Example | MusicBrainz link type |
| --- | --- | --- |
| `subgenre_of` | ambient techno subgenre_of techno | subgenre |
| `fusion_of` | jazz blues fusion_of jazz | fusion of |
| `influenced_by` | shoegaze influenced_by dream pop | influenced by |

## raw/

Tables extracted unchanged from the dump (PostgreSQL text format) plus `CreateTables.sql` from
[metabrainz/musicbrainz-server](https://github.com/metabrainz/musicbrainz-server) for column names.
`raw/mbdump/` is git-ignored because `link` alone is ~72 MB; recreate it with the fetch script.
