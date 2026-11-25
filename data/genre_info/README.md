# Genre information (for the genre window)

Describes the MusicBrainz genres with information from Wikidata, Wikipedia and Wikimedia
Commons. It does **not** change the taxonomy: genres, links and families all come from
`data/musicbrainz`. Genres are matched exactly, through the MusicBrainz genre ID that
Wikidata records on each genre item (property P8052).

- **Build:** `python scripts/build_genre_info.py` (responses are cached in `.cache/`, which is
  git-ignored; delete it for a fresh snapshot). The snapshot date is in the file.
- **Coverage:** see [STATS.md](STATS.md).

## genre_info.json

`{ "snapshot": "YYYY-MM-DD", "genres": { "<MusicBrainz genre ID>": { … } } }`

| Field | Source | Licence |
| --- | --- | --- |
| `wikidata`, `description`, `inception` (year, P571), `countries` (P495) | Wikidata | CC0 |
| `summary` `{ text, title, url, bytes }`: opening of the English Wikipedia article | Wikipedia API (TextExtracts) | CC BY-SA 4.0, credited in the window |
| `other` `{ lang, title, url, bytes, englishBytes }`: a clearly more in-depth article in another language, only when the English text is limited (no English article, or one under 8,000 bytes) and the other article is at least 4,000 bytes and twice the English one | Wikipedia | link only |
| `image` `{ file, thumb, page, author, license, licenseUrl }`: Wikidata image (P18) | Wikimedia Commons | per image, credited in the window |
| `artists` `[{ name, wikidata, spotify, musicbrainz }]`: up to 5 artists whose Wikidata genre (P136) is this genre and who have a MusicBrainz ID. Ranked by log(1 + Wikimedia sitelinks) / √(number of our genres the artist is tagged with), so specialists beat stars with a passing link to the genre; only musical groups and people whose first-listed occupation is a music occupation are kept | Wikidata | CC0 |

## genre_tracks.json

`{ "snapshot": "YYYY-MM-DD", "genres": { "<MusicBrainz genre ID>": { spotify, title, type, year, artist, artistMusicbrainz, releaseGroup, tagVotes } } }`

The **genre pick** autoplayed in the window: a release (album, EP or single) by one of the
genre's listed artists that MusicBrainz users tagged with this genre (`tagVotes`), most votes
first, whose release has a Spotify album link recorded **on MusicBrainz**. Built by
`python scripts/build_genre_tracks.py` from MusicBrainz only (CC0); nothing is fetched from
Spotify's API (its developer terms rule out this kind of use). A full run took about 70
minutes with a warm cache and is resumable. Coverage is in STATS.md.

**Licence of this file.** The `summary.text` fields are shortened excerpts of Wikipedia
articles and remain under CC BY-SA 4.0 (attribution: the article title and URL stored with
each excerpt); any reuse of them must keep that licence and credit. Everything else in the
file comes from Wikidata (CC0) or is a link. Image files are not copied: the window loads
them from Wikimedia Commons and shows each one's author and licence. The build identifies
itself to Wikimedia with a User-Agent naming this repository, as Wikimedia's policy asks.

The Spotify player in the window is loaded from `open.spotify.com` only when the user
presses ▶ next to an artist with a Spotify artist ID (P1902).
