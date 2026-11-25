"""Describe each MusicBrainz genre with information from Wikidata, Wikipedia and Wikimedia Commons.

Input   data/musicbrainz/genres.csv (the MusicBrainz genre list; only its IDs are used)
Output  data/genre_info/genre_info.json   one entry per genre that Wikidata knows
        data/genre_info/STATS.md          coverage of every field

Genres are matched exactly: Wikidata records each genre's MusicBrainz genre ID (P8052).
Nothing here changes the taxonomy; this file only describes genres for the genre window.

    wikidata      item ID; description (CC0); inception year (P571); country of origin (P495)
    summary       opening of the English Wikipedia article (CC BY-SA 4.0, credited in the app)
    other         a clearly more in-depth article in another language, when the English text is
                  missing or short (by article length in bytes)
    image         Wikidata image (P18) with its Commons author and licence
    artists       up to 5 artists whose Wikidata genre (P136) is this genre, specialists first
                  (see step 6), with Spotify (P1902) and MusicBrainz (P434) artist IDs
    notable       up to 15 more artists linked from the genre's English Wikipedia article (step 7)

Responses are cached in data/genre_info/.cache (git-ignored), so a re-run only fetches
what is missing. Delete the cache for a fresh snapshot.
Run:  python scripts/build_genre_info.py
"""
import collections
import csv
import datetime
import hashlib
import json
import math
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
GENRES = ROOT / 'data' / 'musicbrainz' / 'genres.csv'
OUT = ROOT / 'data' / 'genre_info'
CACHE = OUT / '.cache'
# Wikimedia's User-Agent policy asks automated clients for a way to reach the operator.
AGENT = 'BranchGenreAtlas/1.0 (https://github.com/ItDoBeLikeThatSometimes/DataVizViz; data visualisation course project) python-urllib'
SPARQL = 'https://query.wikidata.org/sparql'

# Another language's article is linked when the English text is limited (no article, or
# one under ENGLISH_SHORT bytes) and the other article is clearly more in-depth: at least
# OTHER_MIN_BYTES and OTHER_FACTOR times the English one.
ENGLISH_SHORT, OTHER_MIN_BYTES, OTHER_FACTOR = 8000, 4000, 2.0
ARTISTS_PER_GENRE = 5
NOTABLE_PER_GENRE = 15   # artists linked from the genre's Wikipedia article
CANDIDATES = 25   # best-scoring artists checked per genre before the music filter


PAUSE = 0.6   # seconds between network requests: Wikimedia answers 429 when clients go faster
_last_request = [0.0]


def fetch(url, data=None, tries=8):
    """GET (or POST form data) with caching, pacing, retries and polite back-off.
    A 429 (too many requests) waits as long as the server asks and does not use up a try."""
    key = hashlib.sha1((url + (data or '')).encode()).hexdigest()
    path = CACHE / key[:2] / key
    if path.exists():
        return path.read_text(encoding='utf-8')
    attempt = 0
    while attempt < tries:
        time.sleep(max(0.0, _last_request[0] + PAUSE - time.time()))
        _last_request[0] = time.time()
        try:
            req = urllib.request.Request(url, data=data.encode() if data else None, headers={
                'User-Agent': AGENT, 'Accept': 'application/json, application/sparql-results+json'})
            with urllib.request.urlopen(req, timeout=90) as res:
                text = res.read().decode('utf-8')
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8')
            return text
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 429:   # rate limited: wait as asked, then try again
                time.sleep(int(e.headers.get('Retry-After') or 10) + 1)
                continue
            wait = 2 ** attempt * 3
        except (urllib.error.URLError, TimeoutError):
            wait = 2 ** attempt * 3
        attempt += 1
        if attempt < tries:
            time.sleep(wait)
    raise SystemExit(f'Giving up on {url}')


def sparql(query):
    text = fetch(SPARQL, data=urllib.parse.urlencode({'query': query, 'format': 'json'}))
    return [{k: v['value'] for k, v in row.items()} for row in json.loads(text)['results']['bindings']]


# Wikimedia projects whose site IDs also end in "wiki" but are not language Wikipedias.
NOT_WIKIPEDIA = {'commonswiki', 'specieswiki', 'metawiki', 'mediawikiwiki', 'wikidatawiki', 'sourceswiki', 'outreachwiki', 'wikimaniawiki', 'incubatorwiki'}


def entities(ids, props, languages='en'):
    """Wikidata entities by ID (at most 50) through the Wikidata API."""
    url = 'https://www.wikidata.org/w/api.php?' + urllib.parse.urlencode({
        'action': 'wbgetentities', 'ids': '|'.join(ids), 'props': props, 'languages': languages, 'format': 'json'})
    return json.loads(fetch(url)).get('entities', {})


def sparql_once(query):
    """A SPARQL query that may fail (SystemExit) instead of retrying a timeout many times."""
    text = fetch(SPARQL, data=urllib.parse.urlencode({'query': query, 'format': 'json'}), tries=2)
    return [{k: v['value'] for k, v in row.items()} for row in json.loads(text)['results']['bindings']]


def opening(extract, limit=1100):
    """The first paragraphs of an article's introduction, cut at a sentence near `limit`."""
    text = ''
    for para in (p.strip() for p in extract.split('\n')):
        if not para:
            continue
        if text and len(text) + len(para) > limit:
            break
        text = f'{text}\n\n{para}' if text else para
        if len(text) >= 350:
            break
    if len(text) > limit:
        cut = text.rfind('. ', 0, limit)
        text = text[:cut + 1] if cut > 200 else text[:limit].rstrip() + '…'
    return text


def subclasses(roots):
    """Item IDs of the given classes and all their subclasses."""
    return {qid(r['c']) for r in sparql(f'SELECT DISTINCT ?c WHERE {{ VALUES ?root {{ {roots} }} ?c wdt:P279* ?root }}')}


def qid(uri):
    return uri.rsplit('/', 1)[-1]


def chunks(items, size):
    for i in range(0, len(items), size):
        yield items[i:i + size]


def main():
    mbids = [row['mbid'] for row in csv.DictReader(open(GENRES, encoding='utf-8'))]
    known = set(mbids)

    # 1. Wikidata: item, description, inception, countries, image, English article.
    rows = sparql('''SELECT ?mbid ?item ?desc ?inception ?country ?countryLabel ?image ?article WHERE {
      ?item wdt:P8052 ?mbid .
      OPTIONAL { ?item schema:description ?desc FILTER(LANG(?desc) = "en") }
      OPTIONAL { ?item wdt:P571 ?inception }
      OPTIONAL { ?item wdt:P495 ?country . ?country rdfs:label ?countryLabel FILTER(LANG(?countryLabel) = "en") }
      OPTIONAL { ?item wdt:P18 ?image }
      OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> }
    }''')
    info = {}
    for r in rows:
        if r['mbid'] not in known:
            continue
        g = info.setdefault(r['mbid'], {'wikidata': qid(r['item']), 'description': '', 'inception': None,
                                         'countries': [], 'image': None, 'enwiki': None})
        if r.get('desc'):
            g['description'] = r['desc']
        if r.get('inception'):
            year = int(re.match(r'-?\d+', r['inception'].lstrip('+')).group())
            g['inception'] = year if g['inception'] is None else min(g['inception'], year)
        if r.get('countryLabel') and r['countryLabel'] not in g['countries']:
            g['countries'].append(r['countryLabel'])
        if r.get('image') and not g['image']:
            g['image'] = urllib.parse.unquote(r['image'].rsplit('/', 1)[-1])
        if r.get('article'):
            g['enwiki'] = urllib.parse.unquote(r['article'].rsplit('/', 1)[-1])
    print(f'Wikidata items: {len(info)} of {len(mbids)} genres', file=sys.stderr)

    # 2. Wikipedia articles in every language, with their length in bytes.
    # (The Wikidata API is used for site links: the same question in SPARQL is very slow.)
    items = {g['wikidata']: mbid for mbid, g in info.items()}
    sitelinks = []   # (mbid, lang, title)
    for batch in chunks(sorted(items), 50):
        for q, entity in entities(batch, 'sitelinks').items():
            for site, link in entity.get('sitelinks', {}).items():
                lang = site[:-4].replace('_', '-')
                if site.endswith('wiki') and site not in NOT_WIKIPEDIA:
                    sitelinks.append((items[q], lang, link['title']))
    by_lang = {}
    for mbid, lang, title in sitelinks:
        by_lang.setdefault(lang, []).append((mbid, title))
    lengths = {}   # (mbid, lang) -> bytes
    for lang, pairs in by_lang.items():
        for batch in chunks(pairs, 50):
            titles = {t: m for m, t in batch}
            url = f'https://{lang}.wikipedia.org/w/api.php?' + urllib.parse.urlencode({
                'action': 'query', 'prop': 'info', 'titles': '|'.join(titles), 'redirects': 1, 'format': 'json', 'formatversion': 2})
            try:
                text = fetch(url, tries=2)
            except SystemExit:   # an unusual language wiki that does not answer: skip it
                print(f'  skipped {lang}.wikipedia.org', file=sys.stderr)
                continue
            if not text:
                continue
            data = json.loads(text).get('query', {})
            renamed = {x['to']: x['from'] for key in ('normalized', 'redirects') for x in data.get(key, [])}
            for page in data.get('pages', []):
                name = page.get('title')
                while name in renamed and name not in titles:
                    name = renamed[name]
                if name in titles and 'length' in page:
                    lengths[(titles[name], lang)] = page['length']
    print(f'Wikipedia articles: {len(sitelinks)} in {len(by_lang)} languages', file=sys.stderr)
    titles_by = {(m, l): t for m, l, t in sitelinks}

    # 3. English summaries: the article's opening, 20 articles per request (the per-article
    # REST endpoint is rate-limited far below what 1,500 requests need).
    en_titles = {g['enwiki']: mbid for mbid, g in info.items() if g['enwiki']}
    for batch in chunks(sorted(en_titles), 20):
        url = 'https://en.wikipedia.org/w/api.php?' + urllib.parse.urlencode({
            'action': 'query', 'prop': 'extracts', 'exintro': 1, 'explaintext': 1, 'exlimit': 20, 'redirects': 1,
            'titles': '|'.join(batch), 'format': 'json', 'formatversion': 2})
        data = json.loads(fetch(url)).get('query', {})
        renamed = {x['to']: x['from'] for key in ('normalized', 'redirects') for x in data.get(key, [])}
        for page in data.get('pages', []):
            name = page.get('title')
            while name in renamed and name not in en_titles:
                name = renamed[name]
            if name in en_titles and page.get('extract'):
                mbid = en_titles[name]
                info[mbid]['summary'] = {'text': opening(page['extract']), 'title': page['title'],
                                         'url': 'https://en.wikipedia.org/wiki/' + urllib.parse.quote(page['title'].replace(' ', '_')),
                                         'bytes': lengths.get((mbid, 'en'))}
    print(f'English summaries: {sum(1 for g in info.values() if g.get("summary"))}', file=sys.stderr)

    # 4. A clearly more in-depth article in another language.
    for mbid, g in info.items():
        en = lengths.get((mbid, 'en'), 0)
        others = [(n, lang) for (m, lang), n in lengths.items() if m == mbid and lang != 'en']
        if not others:
            continue
        n, lang = max(others)
        if en < ENGLISH_SHORT and n >= OTHER_MIN_BYTES and n >= OTHER_FACTOR * max(en, 1):
            title = titles_by[(mbid, lang)]
            g['other'] = {'lang': lang, 'title': title, 'bytes': n, 'englishBytes': en or None,
                          'url': f'https://{lang}.wikipedia.org/wiki/' + urllib.parse.quote(title.replace(' ', '_'))}

    # 5. Image credits from Commons.
    files = sorted({g['image'] for g in info.values() if g['image']})
    credits = {}
    for batch in chunks(files, 50):
        url = 'https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode({
            'action': 'query', 'prop': 'imageinfo', 'iiprop': 'url|extmetadata', 'iiurlwidth': 480,
            'titles': '|'.join('File:' + f for f in batch), 'format': 'json', 'formatversion': 2})
        data = json.loads(fetch(url))['query']
        renamed = {x['to']: x['from'] for x in data.get('normalized', [])}
        for page in data.get('pages', []):
            ii = (page.get('imageinfo') or [None])[0]
            if not ii:
                continue
            meta = ii.get('extmetadata', {})
            strip = lambda s: re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', '', s or '')).strip()
            name = renamed.get(page['title'], page['title'])[5:]
            credits[name] = {'file': name, 'thumb': ii.get('thumburl'), 'page': ii.get('descriptionurl'),
                             'author': strip(meta.get('Artist', {}).get('value'))[:120],
                             'license': strip(meta.get('LicenseShortName', {}).get('value')),
                             'licenseUrl': meta.get('LicenseUrl', {}).get('value')}
    for g in info.values():
        g['image'] = credits.get(g['image']) if g['image'] else None

    # 6. Representative artists. Wikidata lists every genre anyone has added to an artist,
    # so ranking by fame alone picks stars with a passing link to a genre (Rihanna for EDM).
    # Instead an artist scores log(1 + Wikimedia site links) / sqrt(number of our genres the
    # artist is tagged with): fame still counts, but specialists come first. Only musical
    # groups and people whose first-listed occupation is a music occupation are kept (not
    # actors who once released an album, nor record labels).
    # Many genres per query (IDs and link counts only; rock alone has over 10,000 artists);
    # a batch that times out is split in half.
    def artist_rows(batch):
        values = ' '.join(f'wd:{q}' for q in batch)
        try:
            return sparql_once(f'''SELECT ?genre ?artist ?links WHERE {{ VALUES ?genre {{ {values} }}
                ?artist wdt:P136 ?genre ; wdt:P434 [] ; wikibase:sitelinks ?links }}''')
        except SystemExit:
            if len(batch) == 1:
                print(f'  artists: gave up on {batch[0]}', file=sys.stderr)
                return []
            half = len(batch) // 2
            return artist_rows(batch[:half]) + artist_rows(batch[half:])
    found = {}
    genre_ids = sorted(items)
    for i, batch in enumerate(chunks(genre_ids, 40)):
        for r in artist_rows(batch):
            found.setdefault(items[qid(r['genre'])], {})[qid(r['artist'])] = int(r['links'])
        print(f'  artists: {min((i + 1) * 40, len(genre_ids))} of {len(genre_ids)} genres', file=sys.stderr)
    tagged = collections.Counter(a for arts in found.values() for a in arts)
    score = lambda a, links: math.log1p(links) / math.sqrt(tagged[a])
    candidates = {mbid: [a for a, _ in sorted(arts.items(), key=lambda x: (-score(*x), x[0]))[:CANDIDATES]] for mbid, arts in found.items()}
    music = subclasses('wd:Q639669 wd:Q177220 wd:Q130857 wd:Q36834 wd:Q2252262 wd:Q183945 wd:Q753110 wd:Q158852')   # musician, singer, DJ, composer, rapper, producer, songwriter, conductor
    groups = subclasses('wd:Q2088357 wd:Q215380')   # musical ensemble, musical group
    people = {}   # artists that pass the music filter, by Wikidata ID
    def load_people(ids):
        for batch in chunks(sorted(set(ids) - set(people) - checked), 50):
            checked.update(batch)
            for q, e in entities(batch, 'labels|claims', 'en|mul').items():
                claims = e.get('claims', {})
                values = lambda p: [c['mainsnak']['datavalue']['value'] for c in claims.get(p, []) if c['mainsnak'].get('datavalue')]
                kinds = [v.get('id') for v in values('P31')]
                jobs = [v.get('id') for v in values('P106')]
                if 'Q5' in kinds:
                    if not jobs or jobs[0] not in music:
                        continue
                elif not any(k in groups for k in kinds):
                    continue
                labels = e.get('labels', {})
                name = (labels.get('en') or labels.get('mul') or {}).get('value')   # 'mul': the same in every language
                if name:   # an artist without a usable name is left out
                    people[q] = {'name': name, 'wikidata': q, 'spotify': next(iter(values('P1902')), None), 'musicbrainz': next(iter(values('P434')), None)}
    checked = set()
    load_people(a for ids in candidates.values() for a in ids)
    for mbid, g in info.items():
        g['artists'] = [people[a] for a in candidates.get(mbid, []) if a in people][:ARTISTS_PER_GENRE]

    # 7. Notable artists: those the genre's English Wikipedia article links to. This catches
    # big names the specialist ranking above leaves out (Skrillex for dubstep is tagged with
    # eight genres). A linked page counts as an artist when it is one of the artists known
    # from step 6 (tagged with any of our genres on Wikidata, with a MusicBrainz ID) and
    # passes the same music filter. Order: linked from the introduction (where pioneers and
    # popularisers are named), then tagged with this genre, then fame.
    fame = {}
    for arts in found.values():
        fame.update(arts)
    def article_links(title):
        """Wikidata IDs of the article's links, and of the links in its introduction."""
        title_qid, cont = {}, {}
        while True:
            data = json.loads(fetch('https://en.wikipedia.org/w/api.php?' + urllib.parse.urlencode({
                'action': 'query', 'generator': 'links', 'titles': title, 'gplnamespace': 0, 'gpllimit': 'max',
                'prop': 'pageprops', 'ppprop': 'wikibase_item', 'redirects': 1, 'format': 'json', 'formatversion': 2, **cont})))
            query = data.get('query', {})
            for page in query.get('pages', []):
                q = page.get('pageprops', {}).get('wikibase_item')
                if q:
                    title_qid[page['title']] = q
            for r in query.get('redirects', []):
                if r['to'] in title_qid:
                    title_qid[r['from']] = title_qid[r['to']]
            if 'continue' not in data:
                break
            cont = data['continue']
        for r in query.get('redirects', []):   # redirects listed before their targets were seen
            if r['to'] in title_qid:
                title_qid.setdefault(r['from'], title_qid[r['to']])
        text = fetch('https://en.wikipedia.org/w/api.php?' + urllib.parse.urlencode({
            'action': 'parse', 'page': title, 'section': 0, 'prop': 'links', 'redirects': 1, 'format': 'json', 'formatversion': 2}))
        lead = {title_qid[l['title']] for l in json.loads(text or '{}').get('parse', {}).get('links', []) if l['title'] in title_qid}
        return set(title_qid.values()), lead
    with_article = [(m, g) for m, g in info.items() if g.get('summary')]
    for i, (mbid, g) in enumerate(with_article):
        linked, lead = article_links(g['summary']['title'])
        artists_here = [a for a in linked if a in fame]
        load_people(artists_here)
        own = set(found.get(mbid, {}))
        shown = {a['wikidata'] for a in g['artists']}
        order = sorted((a for a in artists_here if a in people and a not in shown),
                       key=lambda a: (a not in lead, a not in own, -fame[a], people[a]['name']))
        g['notable'] = [{**people[a], 'lead': a in lead} for a in order[:NOTABLE_PER_GENRE]]
        if i % 100 == 0:
            print(f'  notable: {i} of {len(with_article)} articles', file=sys.stderr)

    OUT.mkdir(parents=True, exist_ok=True)
    snapshot = datetime.date.today().isoformat()
    result = {'snapshot': snapshot, 'genres': {m: info[m] for m in sorted(info)}}
    (OUT / 'genre_info.json').write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    stats = statistics(mbids, info, snapshot)
    (OUT / 'STATS.md').write_text(stats, encoding='utf-8')
    print(stats)


def statistics(mbids, info, snapshot):
    n = len(mbids)
    count = lambda f: sum(1 for m in mbids if m in info and f(info[m]))
    pct = lambda k: f'{k} ({k / n:.0%})'
    return '\n'.join([
        '# Genre information: coverage', '',
        f'Fetched {snapshot} from Wikidata, Wikipedia and Wikimedia Commons for the {n} MusicBrainz genres.', '',
        f'- Wikidata item (matched by MusicBrainz genre ID): {pct(len(info))}',
        f'- Wikidata description: {pct(count(lambda g: g["description"]))}',
        f'- English Wikipedia summary: {pct(count(lambda g: g.get("summary")))}',
        f'- More in-depth article in another language: {pct(count(lambda g: g.get("other")))}',
        f'- Nothing beyond the Wikidata description: {pct(count(lambda g: not g.get("summary") and not g.get("other")))}',
        f'- Inception year: {pct(count(lambda g: g["inception"] is not None))}',
        f'- Country of origin: {pct(count(lambda g: g["countries"]))}',
        f'- Image with credit: {pct(count(lambda g: g["image"]))}',
        f'- At least one artist: {pct(count(lambda g: g["artists"]))}',
        f'- At least three artists: {pct(count(lambda g: len(g["artists"]) >= 3))}',
        f'- At least one artist with a Spotify ID: {pct(count(lambda g: any(a["spotify"] for a in g["artists"])))}',
        f'- Notable artists linked from the Wikipedia article: {pct(count(lambda g: g.get("notable")))} (5 or more: {pct(count(lambda g: len(g.get("notable", [])) >= 5))})', '',
    ])


if __name__ == '__main__':
    main()
