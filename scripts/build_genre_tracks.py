"""Find, for each genre, an album to play that is itself tagged with that genre.

Autoplay in the genre window should play music from the genre, not an artist's biggest
hit (Lady Gaga's top track under EDM). For the genre's listed artists (see
build_genre_info.py), in order, this looks on MusicBrainz for release groups (albums, EPs,
singles) by that artist that MusicBrainz users tagged with the genre, most votes first,
and takes the first one whose release has a Spotify link recorded on MusicBrainz.
Only MusicBrainz (CC0) is used; nothing is fetched from Spotify's API.

Input   data/genre_info/genre_info.json, data/musicbrainz/genres.csv
Output  data/genre_info/genre_tracks.json   { snapshot, genres: { <genre MBID>: album } }

MusicBrainz allows one request per second (and answers "busy" at times), so a full run
takes hours; responses are cached in data/genre_info/.cache, so a re-run (or a run after
an interruption) only fetches what is missing.
Run:  python scripts/build_genre_tracks.py            (all genres)
      python scripts/build_genre_tracks.py --sample 40 (time 40 genres, write nothing)
"""
import csv
import datetime
import hashlib
import http.client
import json
import pathlib
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
INFO = ROOT / 'data' / 'genre_info' / 'genre_info.json'
GENRES = ROOT / 'data' / 'musicbrainz' / 'genres.csv'
OUT = ROOT / 'data' / 'genre_info' / 'genre_tracks.json'
CACHE = ROOT / 'data' / 'genre_info' / '.cache'
AGENT = 'BranchGenreAtlas/1.0 (https://github.com/ItDoBeLikeThatSometimes/DataVizViz; data visualisation course project) python-urllib'
ARTISTS_TRIED, RELEASE_GROUPS_TRIED = 3, 2
GAP = 1.1   # seconds between MusicBrainz requests
_last = [0.0]
STATS = {'network': 0, 'cached': 0, 'busy': 0}


def get(url, headers=None, cache=True):
    """GET JSON with caching, per-host pacing and retries (503 / 429 wait and retry)."""
    path = CACHE / 'tracks' / hashlib.sha1(url.encode()).hexdigest()
    if cache and path.exists():
        STATS['cached'] += 1
        return json.loads(path.read_text(encoding='utf-8'))
    for attempt in range(8):
        time.sleep(max(0.0, _last[0] + GAP - time.time()))
        _last[0] = time.time()
        STATS['network'] += 1
        try:
            req = urllib.request.Request(url, headers={'User-Agent': AGENT, 'Accept': 'application/json', **(headers or {})})
            with urllib.request.urlopen(req, timeout=60) as res:
                data = json.loads(res.read().decode('utf-8'))
            if cache:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(data), encoding='utf-8')
            return data
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503):
                STATS['busy'] += 1
                time.sleep(int(e.headers.get('Retry-After') or 0) or 2 + attempt * 2)
                continue
            if e.code in (400, 404):
                return None
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException):   # dropped connections too
            time.sleep(3 + attempt * 3)
    raise SystemExit(f'Giving up on {url}')


def mb(path):
    return get(f'https://musicbrainz.org/ws/2{path}{"&" if "?" in path else "?"}fmt=json') or {}


# ---------------------------------------------------------------- per genre

TYPE_ORDER = {'Album': 0, 'EP': 1, 'Single': 2}


def tagged_release_groups(tag, artist_mbid):
    """Release groups by the artist tagged with the genre, most votes for the tag first."""
    q = urllib.parse.quote(f'tag:"{tag}" AND arid:{artist_mbid}')
    groups = mb(f'/release-group?query={q}&limit=15').get('release-groups', [])
    votes = lambda rg: next((t.get('count', 0) for t in rg.get('tags', []) if t['name'].lower() == tag), 0)
    groups = [rg for rg in groups if votes(rg) > 0 and 'Compilation' not in rg.get('secondary-types', [])]
    return sorted(groups, key=lambda rg: (-votes(rg), TYPE_ORDER.get(rg.get('primary-type'), 3), rg.get('first-release-date') or '9999')), votes


def spotify_link(release_group_id):
    releases = mb(f'/release?release-group={release_group_id}&inc=url-rels&limit=25').get('releases', [])
    for release in releases:
        for rel in release.get('relations', []):
            m = re.search(r'open\.spotify\.com/album/([A-Za-z0-9]+)', rel.get('url', {}).get('resource', ''))
            if m:
                return m.group(1)
    return None


def main():
    sample = int(sys.argv[sys.argv.index('--sample') + 1]) if '--sample' in sys.argv else 0
    info = json.loads(INFO.read_text(encoding='utf-8'))['genres']
    names = {r['mbid']: r['name'] for r in csv.DictReader(open(GENRES, encoding='utf-8'))}

    result, todo = {}, [(m, g) for m, g in info.items() if g.get('artists') or g.get('notable')]
    if sample:   # an even spread of genres, for timing
        todo = todo[::max(1, len(todo) // sample)][:sample]
    started = time.time()
    for i, (mbid, g) in enumerate(todo):
        tag = names[mbid].lower()
        seen, candidates = set(), []
        for a in [*g.get('artists', []), *g.get('notable', [])]:
            if a.get('musicbrainz') and a['musicbrainz'] not in seen:
                seen.add(a['musicbrainz']); candidates.append(a)
        for artist in candidates[:ARTISTS_TRIED]:
            groups, votes = tagged_release_groups(tag, artist['musicbrainz'])
            found = None
            for rg in groups[:RELEASE_GROUPS_TRIED]:
                album = spotify_link(rg['id'])
                if album:
                    found = {'spotify': album, 'title': rg['title'], 'type': rg.get('primary-type') or '', 'year': (rg.get('first-release-date') or '')[:4],
                             'artist': artist['name'], 'artistMusicbrainz': artist['musicbrainz'], 'releaseGroup': rg['id'], 'tagVotes': votes(rg)}
                    break
            if found:
                result[mbid] = found
                break
        if i % 50 == 0:
            print(f'  {i} of {len(todo)} genres, {len(result)} with an album', file=sys.stderr)

    elapsed = time.time() - started
    print(f'{len(todo)} genres in {elapsed / 60:.1f} min: {STATS["network"]} MusicBrainz requests '
          f'({STATS["network"] / max(elapsed, 1):.2f}/s, {STATS["busy"]} "busy" answers), {STATS["cached"]} from cache; '
          f'{STATS["network"] / max(1, len(todo)):.1f} requests and {elapsed / max(1, len(todo)):.1f} s per genre; '
          f'{len(result)} genres ({len(result) / max(1, len(todo)):.0%}) got an album', file=sys.stderr)
    if sample:
        return
    snapshot = datetime.date.today().isoformat()
    OUT.write_text(json.dumps({'snapshot': snapshot, 'genres': dict(sorted(result.items()))}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    stats = ROOT / 'data' / 'genre_info' / 'STATS.md'
    text = re.sub(r'\n- Genre-tagged album to play.*', '', stats.read_text(encoding='utf-8').rstrip())
    stats.write_text(text + f'\n- Genre-tagged album to play (Spotify link from MusicBrainz): {len(result)} ({len(result) / 2227:.0%})\n', encoding='utf-8')


if __name__ == '__main__':
    main()
