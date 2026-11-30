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
| influenced by | dotted arrow on the outer ring, from the influencing genre to the influenced one | 1,759 |

## The radial drill-down

The atlas has one view, after Yee, Fisher, Dhamija & Hearst (2001).

- It starts with a ring of the 114 top-level genres (or of search matches). Dot size shows how
  many genres sit below each one as **graduated symbols**: four classes (2–4, 5–19, 20–99,
  100+) with a legend, because the counts span 2–359 and dots with proportional area would
  make the small families invisible; +N gives the exact number. Click a genre to
  move it to the centre, and the view stays centred on it.
- The inner ring holds its parents and fusion components, then its subgenres and the fusion
  genres it is part of; the outer ring holds the genres it was influenced by and influenced.
  Upstream genres are centred at the top and downstream genres at the bottom, so reading
  top to bottom follows the arrows.
- Every link has an arrowhead (parent → subgenre, component → fusion genre, influencer →
  influenced): solid for subgenre, dashed for fusion, dotted for influence; amber arrows
  point into the centre genre, teal arrows out of it (light and grey in the colour-blind safe
  mode). Hover a link for the relation.
- A genre with nothing above it gets an **All genres** node in the parent slot, a small gold
  record with no link (a way back, not a MusicBrainz relation).
- The rings sit on a vinyl record (decoration only; each ring is a smooth track gap in the
  grooves): the paper label takes the centre genre's family colour. While the view travels
  the record turns at 33⅓ rpm: clockwise when diving in, counter-clockwise when zooming out.
- **+N** marks genres with further branches; sparse neighbourhoods get larger dots and
  labels. Genres that stay on screen glide to their new place; the trail above the chart
  (All genres › Electronic › EDM › Techno) leads back. Only the neighbourhood is drawn
  (10–100 genres), so the view stays fast and every label is readable.

## Using the atlas

- **Main genres:** each top-level genre that has subgenres forms a group (114), plus
  *No subgenre parent* for genres that only have fusion links. A fusion genre belongs
  to every group it combines. Toggle groups, or use **All / Clear**.
- **Search** is a type-ahead dropdown (combobox): typing lists matching genres without
  changing the chart, ranked exact match → name starts with → a word starts with → name
  contains, then aliases and origin areas (accents ignored; "kaseko" finds kasékò, "rnb"
  finds R&B through its alias). Each suggestion shows where the genre sits ("Electronic ›
  EDM"). Choose one with the arrow keys and Enter, or click: the drill-down walks to it. The last option, **Show all N matches in the chart**, uses
  the search as a filter instead (a ring of matches in the drill-down). Escape closes the
  list, then clears the search.
- **Search walk and click travel**: instead of jumping, the view moves one level at a time, up
  to the genre the current centre shares with the result (or straight out to the overview
  if none), then down the result's subgenre trail, e.g. Overview → Electronic → EDM →
  Dariacore. Each step is one continuous camera move. Going down, the camera pans until
  the next genre is in the middle, then zooms straight into it while the rest fades; when
  its dot is as large as a centre dot, the next level opens out of it. Going up plays this in
  reverse: the neighbours fade while the camera zooms out of the centre genre until its dot
  has the size it has in the level above; that level takes over around it and fades in
  while the camera pans to its centre. Going back to all genres folds the neighbours into
  the centre and zooms out. Each step follows a link that was on
  screen, so you see where the genre sits (staged pan-and-zoom after van Wijk & Nuij 2003;
  animation aids the mental map, Bederson & Boltman 1999). Escape skips to the end;
  clicking anything stops the walk; with reduced motion turned on it jumps straight there.
  Clicking a genre in the chart or a step of the trail above it travels the same way (one
  step for a neighbour, several for an ancestor further up). Timing: `WALK` in `app.js`.
- **Genre window**: when the view comes to rest on a genre, the record pans to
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
  A). The slices are a pie of the votes: each family's angle is its share of the artist's
  genre votes. The shares (rounded so they add up to 100) are listed in the window, not on
  the record, so no slice is labelled and another left out; hovering a slice shows its
  family, share and votes, and slices and list rows highlight each other. Genres closer to the label have more MusicBrainz
  votes (the inner ring is the artist's most votes, the outer ring is pinned at 2, the fewest a
  genre needs to be shown, so close counts stay close), and a dot's area is proportional to
  its votes. Where a thin slice holds several weak
  genres, the labels that would collide are hidden and show on hover. The
  window on the right shows the artist's Wikipedia summary, facts, genres with vote counts and
  a Spotify player. Clicking a genre (or "All genres", or Esc) flips back to side A and
  travels there. MusicBrainz allows about one request per second; the app queues requests
  and retries when it is busy. Code: `artist.js` (data), `artist-side.js` (side B).
- **Genre details:** click a genre for its parents, subgenres, fusion genres, influences,
  subgenre paths, origin, aliases and a link to its MusicBrainz page. **Open … ↗** travels
  to the genre.
- **Unconnected genres** (436, no subgenre or fusion link) are listed below the chart
  rather than drawn, filtered by search and main genres.
- **Back and forward:** every view you arrive at (a genre, the overview, an artist's side B)
  is an entry in the browser's history. **‹ ›** left of the trail, the browser's own buttons,
  Alt + ← / → and mouse back buttons go straight back and forth: no walk or flip, the view
  is swapped where the record is and the window opens with its usual animation (and
  autoplay), e.g. genre → artist → back → another artist. The address does not change, so
  reloading the page starts at the overview.
- **Navigation:** a mouse wheel or trackpad pinch zooms at the pointer; drag or two-finger
  scroll pans; **Reset view** returns. With the chart focused: arrow keys pan, + / − zoom,
  Home / 0 reset, Escape clears the selection. **Export SVG** downloads the drawing.
- **Colours** (menu at the top right of the chart): colour is a secondary cue (every genre is
  labelled, and hue cannot tell 114 families apart). Within one view a colour always means one
  family: on side B, families get their own colour in order of votes until the colours run
  out and the rest share a light-grey "Other families" slice (listed in the window); in an
  original-colour genre view, a family whose colour is already used there is drawn as a grey
  hollow "other family". The one deliberate exception is the original-colour overview: its
  114 dots are 114 top-level genres, each labelled, so the 16 pastels repeat around the ring
  (never on neighbours, always 16 places apart) to keep it lively; the note under the chart
  says that colour does not mean a shared group there. The colour-blind safe mode has no
  such exception. *Original*: 16 pastels cycled over the
  families, lively but not colour-blind safe. *Same family vs other (colour-blind safe)*: the
  drill-down only shows whether a genre shares the centre genre's family (filled, in its
  colour) or not (hollow, grey), and arrow direction is shown by lightness, so nothing relies
  on telling hues apart; in the overview, hovering a genre shows its family colour. Family colours in this mode
  are the Okabe–Ito palette (Okabe & Ito 2008; Wong 2011, *Nature Methods*), without black.
  On side B every two touching slices (the last touches the first) get a pair that passes the
  dataviz skill's colour-blind checks (only bluish green with reddish purple fails); a family
  keeps its colour where it can, and a colour side B has to change is remembered, so the same
  family has the same colour on side A, side B and the filter buttons. (A palette
  of the eight largest families + grey was tried and dropped: it left most of the chart grey.)
  The choice is remembered per browser.
- **Magnifier** (button at the top right of the chart, or **M**): a lens follows the pointer
  and enlarges the chart under it (1.25–4×, slider or Ctrl + scroll). With it on, a click
  that misses every genre picks the nearest one, ringed in the lens first.
- **Demo mode:** open the page with `?demo` (e.g. `http://localhost:4173/?demo`) and type
  "demo" in the search box: seven made-up test artists (`data/demo/artists.json`, named
  "Demo · …": two families, nine genres, a lopsided record with thin slices, thirty genres,
  one genre, none, a long name) open side B without any request to MusicBrainz, ListenBrainz
  or Wikidata. Their genre IDs are real MusicBrainz genres; the votes are invented.
- **Frame meter:** open the page with `?fps` to see the frame rate and how smooth the last
  camera move was.

## Code

| File | Role |
| --- | --- |
| `genres.js` | Parses the two CSV files into the genre model: genres, drawn links, families, subgenre paths, influences, implied links. |
| `graph.js` | Filters (main genres, search), the ranked genre search and the unconnected list. |
| `radial.js` | Radial drill-down layout: overview / search ring, or a centre genre's neighbourhood on two rings, grouped by relation. |
| `radial-view.js` | Draws the drill-down with animated re-centring, and colours links by direction. |
| `artist.js`, `artist-side.js` | Side B: live artist search and lookup (MusicBrainz, ListenBrainz), and the genre fingerprint layout and drawing. |
| `genre-panel.js`, `spotify.js` | The genre window's contents, and the embedded Spotify player with autoplay. |
| `svg.js`, `fps-meter.js` | SVG element helper; the `?fps` frame meter. |
| `app.js` | Page state, controls, search, camera walks, genre window, magnifier, pan/zoom, tooltip and SVG export. Talks to the view (side A or side B) through `layout`, `draw` and `highlight` (plus its title, legend and note). |
| `server.mjs` | Minimal static file server. |
| `scripts/` | Fetch the MusicBrainz dump and build `data/musicbrainz`. |

The app uses native SVG and browser APIs without libraries or frameworks. It loads data from MusicBrainz, ListenBrainz, Wikidata and Wikipedia, images from Wikimedia Commons, and Spotify's embedded player.
