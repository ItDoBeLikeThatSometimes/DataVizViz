"""Build a genre dataset from an official MusicBrainz full export.

Input  (data/musicbrainz/raw/): genre tables extracted from mbdump.tar.bz2
        plus CreateTables.sql from metabrainz/musicbrainz-server for column names.
Output (data/musicbrainz/):
    genres.csv           one row per MusicBrainz genre
    genre_relations.csv  one row per genre-genre relationship, as recorded
    STATS.md             coverage and structure statistics for this snapshot

Only MusicBrainz data is used. Nothing is inferred, merged or added by hand.
Run:  python scripts/build_musicbrainz_genres.py
"""
import collections
import csv
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / 'data' / 'musicbrainz' / 'raw'
OUT = ROOT / 'data' / 'musicbrainz'


def table_columns(sql, table):
    """Column names of a CREATE TABLE statement, in order (first occurrence only)."""
    m = re.search(r'CREATE TABLE ' + table + r' \((.*?)\n\);', sql, re.S)
    if not m:
        raise SystemExit(f'Table {table} not found in CreateTables.sql')
    names = []
    for line in m.group(1).split('\n'):
        hit = re.match(r'\s*([a-z_0-9]+)\s+[A-Za-z]', line)
        if hit and hit.group(1) not in names and hit.group(1) not in ('check', 'constraint'):
            names.append(hit.group(1))
    return names


def unescape(value):
    """PostgreSQL COPY text format: \\N is NULL; backslash escapes."""
    if value == r'\N':
        return None
    return re.sub(r'\\(.)', lambda m: {'t': '\t', 'n': '\n', 'r': '\r', '\\': '\\'}.get(m.group(1), m.group(1)), value)


def load(sql, table, required=True):
    path = RAW / 'mbdump' / table
    if not path.exists():
        if required:
            raise SystemExit(f'Missing dump table: {path}')
        return []
    cols = table_columns(sql, table)
    rows = []
    with open(path, encoding='utf-8', newline='\n') as f:
        for n, line in enumerate(f, 1):
            values = line.rstrip('\n').split('\t')
            if len(values) != len(cols):
                raise SystemExit(f'{table} line {n}: {len(values)} fields, schema has {len(cols)} ({cols})')
            rows.append(dict(zip(cols, map(unescape, values))))
    return rows


# MusicBrainz stores each genre-genre link once, from entity0 to entity1:
#   subgenre       entity0 has subgenre entity1      -> entity1 subgenre_of entity0
#   fusion of      entity0 is a fusion of entity1    -> entity0 fusion_of entity1
#   influenced by  entity0 has influences of entity1 -> entity0 influenced_by entity1
# Each output row reads as a sentence: "<genre> <relation> <related genre>".
RELATIONS = {
    'subgenre': ('subgenre_of', 'entity1', 'entity0'),
    'fusion of': ('fusion_of', 'entity0', 'entity1'),
    'influenced by': ('influenced_by', 'entity0', 'entity1'),
}


def main():
    sql = (RAW / 'CreateTables.sql').read_text(encoding='utf-8')
    genres = load(sql, 'genre')
    link_type_of = {r['id']: r['link_type'] for r in load(sql, 'link')}
    link_types = {r['id']: r for r in load(sql, 'link_type')}
    by_id = {g['id']: g for g in genres}

    relations, unknown = [], collections.Counter()
    for row in load(sql, 'l_genre_genre'):
        name = link_types[link_type_of[row['link']]]['name']
        if name not in RELATIONS:
            unknown[name] += 1
            continue
        relation, a, b = RELATIONS[name]
        src, dst = by_id[row[a]], by_id[row[b]]
        relations.append({'genre_mbid': src['gid'], 'genre': src['name'], 'relation': relation,
                          'related_mbid': dst['gid'], 'related_genre': dst['name']})
    if unknown:
        raise SystemExit(f'Unmapped genre-genre link types: {dict(unknown)}')
    relations.sort(key=lambda r: (r['genre'].casefold(), r['relation'], r['related_genre'].casefold()))

    # Aliases (alternative names) and origin areas ("genre origin": <genre> is a genre from <area>).
    alias_type = {r['id']: r['name'] for r in load(sql, 'genre_alias_type')}
    aliases = collections.defaultdict(set)
    for a in load(sql, 'genre_alias'):
        if alias_type.get(a['type']) != 'Search hint':
            aliases[a['genre']].add(a['name'])
    areas = {r['id']: r['name'] for r in load(sql, 'area')}
    origins = collections.defaultdict(set)
    for r in load(sql, 'l_area_genre'):
        if link_types[link_type_of[r['link']]]['name'] == 'genre origin':
            origins[r['entity1']].add(areas[r['entity0']])

    count = collections.Counter()
    for r in relations:
        count[(r['genre_mbid'], r['relation'])] += 1
        count[(r['related_mbid'], 'has_' + r['relation'])] += 1
    gid_to_name = {g['gid']: g['name'] for g in genres}
    parents = collections.defaultdict(list)
    for r in relations:
        if r['relation'] == 'subgenre_of':
            parents[r['genre_mbid']].append(r['related_genre'])

    rows = []
    for g in sorted(genres, key=lambda g: g['name'].casefold()):
        gid = g['gid']
        rows.append({
            'mbid': gid, 'name': g['name'], 'disambiguation': g['comment'] or '',
            'aliases': '|'.join(sorted(aliases[g['id']] - {g['name']}, key=str.casefold)),
            'origin_areas': '|'.join(sorted(origins[g['id']], key=str.casefold)),
            'subgenre_of': '|'.join(sorted(parents[gid], key=str.casefold)),
            'parent_count': count[(gid, 'subgenre_of')],
            'subgenre_count': count[(gid, 'has_subgenre_of')],
            'fusion_of_count': count[(gid, 'fusion_of')],
            'fusion_genre_count': count[(gid, 'has_fusion_of')],
            'influenced_by_count': count[(gid, 'influenced_by')],
            'influenced_count': count[(gid, 'has_influenced_by')],
            'musicbrainz_url': f'https://musicbrainz.org/genre/{gid}',
        })

    write_csv(OUT / 'genres.csv', rows)
    write_csv(OUT / 'genre_relations.csv', relations)
    stats = statistics(rows, relations, gid_to_name)
    (OUT / 'STATS.md').write_text(stats, encoding='utf-8')
    print(stats)


def write_csv(path, rows):
    with open(path, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def statistics(rows, relations, gid_to_name):
    snapshot = (RAW / 'TIMESTAMP').read_text().strip()
    schema = (RAW / 'SCHEMA_SEQUENCE').read_text().strip()
    n = len(rows)
    by_rel = collections.Counter(r['relation'] for r in relations)
    sub_parents = collections.defaultdict(set)
    for r in relations:
        if r['relation'] == 'subgenre_of':
            sub_parents[r['genre_mbid']].add(r['related_mbid'])
    has_sub = {r['related_mbid'] for r in relations if r['relation'] == 'subgenre_of'}
    roots = [x for x in rows if x['parent_count'] == 0 and x['mbid'] in has_sub]
    isolated = [x for x in rows if not any(x[k] for k in ('parent_count', 'subgenre_count', 'fusion_of_count', 'fusion_genre_count', 'influenced_by_count', 'influenced_count'))]
    no_parent = [x for x in rows if x['parent_count'] == 0]
    multi = [x for x in rows if x['parent_count'] > 1]

    depth_cache = {}
    def depth(g, seen=()):  # longest subgenre_of chain up to a genre with no parent
        if g in seen:
            raise SystemExit(f'Cycle in subgenre_of at {gid_to_name[g]}')
        if g not in depth_cache:
            depth_cache[g] = 1 + max((depth(p, seen + (g,)) for p in sub_parents[g]), default=0)
        return depth_cache[g]
    depths = collections.Counter(depth(x['mbid']) for x in rows)

    # Connected components over all relation types (undirected).
    adj = collections.defaultdict(set)
    for r in relations:
        adj[r['genre_mbid']].add(r['related_mbid']); adj[r['related_mbid']].add(r['genre_mbid'])
    seen, sizes = set(), []
    for x in rows:
        if x['mbid'] in seen:
            continue
        stack, size = [x['mbid']], 0
        seen.add(x['mbid'])
        while stack:
            g = stack.pop(); size += 1
            for h in adj[g] - seen:
                seen.add(h); stack.append(h)
        sizes.append(size)
    sizes.sort(reverse=True)

    top = sorted(rows, key=lambda x: -x['subgenre_count'])[:15]
    pct = lambda k: f'{k} ({k / n:.0%})'
    return '\n'.join([
        '# MusicBrainz genre snapshot: statistics', '',
        f'Source: MusicBrainz full export `mbdump.tar.bz2`, replication timestamp {snapshot}, schema {schema}. Data licence: CC0 (see raw/COPYING).', '',
        '## Size', '',
        f'- Genres: **{n}**',
        f'- Relationships: **{len(relations)}** (subgenre_of {by_rel["subgenre_of"]}, fusion_of {by_rel["fusion_of"]}, influenced_by {by_rel["influenced_by"]})', '',
        '## Hierarchy (subgenre_of only)', '',
        f'- Top-level genres (no parent, at least one subgenre): **{len(roots)}**: ' + ', '.join(sorted((x['name'] for x in roots), key=str.casefold)),
        f'- Genres with no parent: {pct(len(no_parent))}',
        f'- Genres with more than one parent: {pct(len(multi))}',
        '- Depth (levels from a genre without parent): ' + ', '.join(f'{d}: {depths[d]}' for d in sorted(depths)), '',
        '## Connectivity (all relationship types)', '',
        f'- Genres with no relationship at all: {pct(len(isolated))}',
        f'- Connected components: {len(sizes)}; largest {sizes[0]} genres ({sizes[0] / n:.0%}); next sizes {sizes[1:8]}', '',
        '## Most subgenres', '',
        *[f'- {x["name"]}: {x["subgenre_count"]}' for x in top], '',
        '## Other fields', '',
        f'- With origin area: {pct(sum(1 for x in rows if x["origin_areas"]))}',
        f'- With aliases: {pct(sum(1 for x in rows if x["aliases"]))}',
        f'- With disambiguation comment: {pct(sum(1 for x in rows if x["disambiguation"]))}', '',
    ])


if __name__ == '__main__':
    main()
