# Branch: a music genre atlas

An interactive, dependency-free browser visualization of every music genre in
[MusicBrainz](https://musicbrainz.org/genres) and how genres connect through subgenres,
fusions and influences.

## Run

With **Node.js 20 or newer**:

```sh
npm start        # http://localhost:4173 (set PORT to change)
npm test         # unit tests
npm run check    # syntax check
```

Opening `index.html` directly does not work, because browsers block local data requests.

## Data

`data/musicbrainz/` holds a genre dataset built from the official MusicBrainz database
export of 2026-11-21 (CC0, public domain): 2,227 genres and 3,547 relationships. Nothing
is inferred or added by hand. See [data/musicbrainz/README.md](data/musicbrainz/README.md)
for columns, provenance and how to rebuild it, and [STATS.md](data/musicbrainz/STATS.md)
for coverage.

MusicBrainz writes genre names in lower case. The atlas displays them with a capital
first letter and known abbreviations in capitals (EDM, R&B, UK garage, Hi-NRG); names
that start with a digit (2-step) are left as they are. The data files are unchanged.

| Relationship | Drawn as | Count |
| --- | --- | --- |
| subgenre of | solid arrow from parent to subgenre | 1,606 |
| fusion of | dashed arrow from each combined genre to the fusion genre | 182 |
| influenced by | bundled curve in the edge bundling view; listed in genre details (contains cycles, so the layered view cannot draw it) | 1,759 |

## Views

Choose a view with **View** in the toolbar. Filters, search and genre details are shared.

- **Radial drill-down (default):** after Yee, Fisher, Dhamija & Hearst (2001). It starts
  with a ring of the 114 top-level genres (or of search matches). Click a genre to move it
  to the centre, and the view stays centred on it. The inner ring holds its parents and
  fusion components, then its subgenres and the fusion genres it is part of; the outer
  ring holds the genres it was influenced by and influenced. Upstream genres are centred
  at the top and downstream genres at the bottom, so reading top to bottom follows the
  arrows. Every link has an arrowhead (parent → subgenre, component → fusion genre,
  influencer → influenced): solid for subgenre, dashed for fusion, dotted for influence;
  orange arrows point into the centre genre, teal arrows out of it. Hover a link for the
  relation. A genre with nothing above it (no parent or fusion component) gets an **All genres**
  node in the parent slot, a small gold record with no link (it is a way back, not a
  MusicBrainz relation); clicking it zooms out to the overview. The rings sit on a vinyl record (decoration only; each ring is a smooth track
  gap in the grooves): the paper label takes the centre genre's family colour and its main
  genre printed round the edge. While the view
  travels (search, clicks) the record turns at 33⅓ rpm: clockwise when diving in,
  counter-clockwise when zooming out, easing up, down and through each reversal.
  **+N** marks genres with further branches, and sparse neighbourhoods are drawn
  with larger dots and labels. Genres that stay on screen glide to their new place; the
  trail above the chart (All genres › electronic › edm › techno) leads back. Only the
  neighbourhood is drawn (10–90 genres), so this view stays fast and every label is readable.
- **Layered (Sugiyama):** a layered drawing of subgenre and fusion links, top → bottom or
  left → right. Best for tracing one genre's ancestry.
- **Edge bundling (radial):** hierarchical edge bundling (Holten 2006). Every shown genre
  sits on a circle in subgenre-tree order, so each top-level genre's branch forms one arc
  (coloured band). Influences, fusions and extra subgenre parents are drawn as curves routed
  through the subgenre tree via the two genres' lowest common ancestor, so links between
  the same branches bundle together. **Bundling** sets the strength (0 = straight lines).
  **Influences** toggles influence curves; when on, genres matching the filters also bring
  the genres they influenced or were influenced by. Highlighting a genre colours its links
  by direction: orange into it (what it draws from), teal out of it (what it led to). The
  view opens zoomed to fit the whole circle.

## Using the atlas

- **Main genres:** each top-level genre that has subgenres forms a group (114), plus
  *No subgenre parent* for genres that only have fusion links. A fusion genre belongs
  to every group it combines. Toggle groups, or use **All / Clear**.
- **Search** is a type-ahead dropdown (combobox): typing lists matching genres without
  changing the chart, ranked exact match → name starts with → a word starts with → name
  contains, then aliases and origin areas (accents ignored; "kaseko" finds kasékò, "rnb"
  finds R&B through its alias). Each suggestion shows where the genre sits ("Electronic ›
  EDM"). Choose one with the arrow keys and Enter, or click: the drill-down walks to it, the
  other views open its branch. The last option, **Show all N matches in the chart**, uses
  the search as a filter instead (a ring of matches in the drill-down). Escape closes the
  list, then clears the search.
- **Search walk and click travel** (drill-down): instead of jumping, the view moves one level at a time, up
  to the genre the current centre shares with the result (or straight out to the overview
  if none), then down the result's subgenre trail, e.g. Overview → Electronic → EDM →
  Dariacore. Each step is one continuous camera move. Going down, the camera pans until
  the next genre is in the middle, then zooms straight into it while the rest fades; when
  its dot is as large as a centre dot, the next level opens out of it. Going up, the
  neighbours fold into the centre genre and the camera zooms out of it into the level above
  (same place, same size, so there is no jump). Each step follows a link that was on
  screen, so you see where the genre sits (staged pan-and-zoom after van Wijk & Nuij 2003;
  animation aids the mental map, Bederson & Boltman 1999). Escape skips to the end;
  clicking anything stops the walk; with reduced motion turned on it jumps straight there.
  Clicking a genre in the chart or a step of the trail above it travels the same way (one
  step for a neighbour, several for an ancestor further up). Timing: `WALK` in `app.js`.
- **Genre window** (drill-down): when the view comes to rest on a genre, the record pans to
  the left and a line is drawn from the centre genre (45° up, then across) that opens into
  the outline of a window on the right that describes the genre: the opening of its
  Wikipedia article (credited), an image when Wikidata has one, quick facts, where it sits
  in MusicBrainz (each genre clickable) and artists to start listening with. ▶ plays an
  artist in a player docked at the bottom of the window (Spotify's iFrame API); with
  **Autoplay** on (default, remembered per browser) the genre's **genre pick** starts on arrival: a
  release tagged with the genre on MusicBrainz (`data/genre_info/genre_tracks.json`), or, for
  genres without one, the top listed artist. On side B the artist plays. Genres without an English article show the Wikidata description,
  and link a clearly longer article in another language. Data: `data/genre_info` (built by
  `scripts/build_genre_info.py`, coverage in its STATS.md). Travelling on closes the window;
  it reopens on arrival. Timing: `PANEL` in `app.js`.
- **Artists and side B**: the search dropdown has two columns, genres (from the dataset) and
  artists (searched live on MusicBrainz after a short pause; ←/→ switch columns). Both forgive
  small typos ("shogaze", "radiohed"); artists are ordered by match quality and by how much
  people listen to them (ListenBrainz), so well-known artists come first. Choosing an
  artist flips the record over to side B: the artist's **genre fingerprint**. The record is cut
  into slices, one per top-level genre family the artist is tagged with (coloured as on side
  A); genres closer to the label have more MusicBrainz votes, and dot size repeats it. The
  window on the right shows the artist's Wikipedia summary, facts, genres with vote counts and
  a Spotify player. Clicking a genre (or "All genres", or Esc) flips back to side A and
  travels there. MusicBrainz allows about one request per second; the app queues requests
  and retries when it is busy. Code: `artist.js` (data), `artist-side.js` (side B).
- **Shared genres only** (default) shows genres with more than one parent, with their
  full ancestry. Searching turns it off.
- **Hide implied links** hides a link when a longer path already connects the same two
  genres (rock → indie rock when rock → alternative rock → indie rock exists). Genre
  details still list it.
- **Genre details:** click a genre for its parents, subgenres, fusion genres, influences,
  subgenre paths, origin, aliases and a link to its MusicBrainz page. **+** or
  **Open … ↗** shows only that genre's branch.
- **Unconnected genres** (436, no subgenre or fusion link) are listed below the chart
  rather than drawn, filtered by search and main genres.
- **Navigation:** scroll or drag to pan, Ctrl + scroll or the buttons to zoom, **Reset
  view** to return. With the chart focused: arrow keys pan, + / − zoom, Home / 0 reset,
  Escape clears the selection. **Export SVG** downloads the complete drawing.

## Code

| File | Role |
| --- | --- |
| `genres.js` | Parses the two CSV files into the genre model: genres, drawn links, families, subgenre paths, influences, implied links. |
| `graph.js` | Filters: which genres and links are shown (main genres, search, branch focus, shared-only, implied links) and the unconnected list. |
| `sugiyama.js` | Layered layout: longest-path layers with shared routing points, barycenter crossing reduction, and coordinate placement that moves each layer towards all its neighbours (order-preserving isotonic regression). |
| `sugiyama-view.js` | Draws a Sugiyama layout as SVG and highlights a genre's ancestors and descendants. |
| `radial.js` | Radial drill-down layout: overview / search ring, or a centre genre's neighbourhood on two rings, grouped by relation. |
| `radial-view.js` | Draws the drill-down with animated re-centring, and colours links by direction. |
| `bundling.js` | Radial hierarchical edge bundling layout: circle slots in subgenre-tree order, control points through the lowest common ancestor, bundling strength, B-spline paths. |
| `bundling-view.js` | Draws the bundling layout (family bands, bundled curves, rotated labels) and highlights incoming and outgoing links. |
| `app.js` | Page state, controls, genre details, pan/zoom, tooltip and SVG export. Talks to the active view only through `layout`, `draw` and `highlight` (plus its title, legend and note). |
| `server.mjs` | Minimal static file server. |
| `scripts/` | Fetch the MusicBrainz dump and build `data/musicbrainz`. |

The app uses native SVG and browser APIs without third-party scripts, fonts or services.
