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

| Relationship | Drawn as | Count |
| --- | --- | --- |
| subgenre of | solid arrow from parent to subgenre | 1,606 |
| fusion of | dashed arrow from each combined genre to the fusion genre | 182 |
| influenced by | listed in genre details (contains cycles, so not drawn) | 1,759 |

## Using the atlas

- **Main genres:** each top-level genre that has subgenres forms a group (114), plus
  *No subgenre parent* for genres that only have fusion links. A fusion genre belongs
  to every group it combines. Toggle groups, or use **All / Clear**.
- **Search** matches names, aliases and origin areas, ignoring accents (kaseko finds
  kasékò). All ancestors of a match stay visible as context.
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
| `app.js` | Page state, controls, genre details, pan/zoom, tooltip and SVG export. Talks to the view only through `layout`, `draw` and `highlight`, so another view can replace it. |
| `server.mjs` | Minimal static file server. |
| `scripts/` | Fetch the MusicBrainz dump and build `data/musicbrainz`. |

The app uses native SVG and browser APIs without third-party scripts, fonts or services.
