---
license: mit
language:
- en
task_categories:
- text-classification
- other
tags:
- music
- audio
- taxonomy
- genres
- classification
- metadata
- music-information-retrieval
- mir
size_categories:
- 1K<n<10K
pretty_name: SoundStock.com Music Genres Taxonomy
---


# SoundStock Music Genres Taxonomy

A large, structured, and extensible **music genre taxonomy dataset** designed for music tagging, classification, search, recommendation systems, and audio / music machine learning workflows.

## Interactive visualization: Branch

This project includes a local, dependency-free desktop browser visualization of **all 25 main genres** and their subgenres. A **Dataset** dropdown switches between `music_genres_taxonomy.csv` and `genres_enriched.csv`. Both source files are read without modification.

With **Node.js 20 or newer**, run in this folder:

```sh
npm start
```

Open **http://localhost:4173**. No installation or build is required. Keep the command running while using the visualization. Opening `index.html` directly will not work because browsers restrict local dataset requests. Set the `PORT` environment variable to use another port.

- **Dataset dropdown:** choose **Original taxonomy** (18 columns) or **Enriched taxonomy** (21 columns). The original option uses only its recorded `parent_genre_id`; the enriched option reads every parent from `all_parent_ids`, distinguishes `extra_parent_ids`, and displays the supplied `all_paths`. No name-based parent inference is applied to either option. The former Compare features view and axis controls have been removed.
- **MusicBrainz genres** (third dataset option) loads `data/musicbrainz/genres.csv` and `genre_relations.csv` (see [data/musicbrainz/README.md](data/musicbrainz/README.md)). Solid arrows are `subgenre_of`, dashed arrows run from the genres a `fusion_of` genre combines. `influenced_by` links contain cycles, so they are listed in genre details rather than drawn. Genres are grouped by MusicBrainz ID, never merged by name. Main-genre pills are the 114 top-level genres that have subgenres, plus a *No subgenre parent* group. The SoundStock variant filter is hidden because every MusicBrainz level is a real genre.
- **Connected genres:** equal genre names share one visible node while every source record stays inspectable. For example, Latin Pop combines its Pop and Latin records, so both roots point to one genre. The **Show Latin Pop example** button opens this directly.
- **Relationship evidence:** solid arrows preserve original parent links. Dashed arrows show additional parent links explicitly supplied by the enriched CSV. The detail panel lists each parent and its provenance, plus every unique path supplied by the merged source records. A source-record selector preserves each row's metadata.
- **Sugiyama layout:** source genres start in the first layer; each node is placed after all of its parents. Edges that skip layers get invisible routing points on the layers in between. Long edges from the same parent share these points and travel as one bundle, and each routing point takes only a few pixels, so routing adds almost no empty space. Alternating barycenter sweeps reduce crossings, then coordinate assignment preserves the chosen ordering. Arrows route through the dummy vertices. Use **Top → bottom** to follow the reference or **Left → right** for horizontal labels.
- **Unconnected genres** (no parent and no child link) are never drawn, because they would appear without any arrow. They are listed in a separate *Unconnected genres* panel below the chart instead, filtered by search and the main-genre selection; clicking one opens its details. In the MusicBrainz dataset this applies to 436 genres (167 of them have influence links, listed in their details); fusion genres without a subgenre parent, such as jazz blues, stay in the chart. The SoundStock datasets have no unconnected genres, so the panel is hidden there. Main-genre counts include only drawn genres.
- **Hide implied links** (off by default) hides a direct link when a longer path already connects the same two genres. For example, in the enriched dataset Rock → Indie Rock is implied by Rock → Alternative Rock → Indie Rock. Hidden links stay in the data: genre details still list them as parents, marked "also implied via …", and the chart header reports how many are hidden. A link to a parent from another family is never implied unless that family is also reached through another parent, so cross-genre connections stay visible.
- **Shared genres only** initially emphasizes multi-parent genres and retains their complete parent context. Uncheck it to include single-parent branches. Searching automatically turns it off. Click **+** or **Open children** to inspect a branch.
- Toggle any of the 25 families, use **All / Clear**, search names or tags, or choose subgenres / era and regional variants / all variants. Membership propagates through every recorded parent. All parents of matching genres remain visible even if their family is not selected.
- Dataset switching preserves search, families, variant filters, selection, branch focus, and layer direction. **Reset** clears filters within the currently selected dataset. The selected filename is shown below the dropdown and controls the source download and SVG export filename.
- **Scroll** to explore longer diagrams at readable size. Drag with the mouse to pan, use **Ctrl + scroll** or the buttons to zoom, and use **Reset view** to restore 100% size. Zoom never falls below 85%; the drawing is not automatically shrunk to fit. With the chart focused, arrow keys scroll, **+ / −** zoom, **Home / 0** reset, and **Escape** clears selection.
- **Export SVG** downloads the **complete drawing**, including portions below or beside the scroll area, with standalone styles and full-size labels.

### Data interpretation and layout

Both CSV files contain **1,658 records**, including **25 roots**, **342 direct subgenres**, and **1,291 expanded variants**. Their normalized original 18 fields match. Equal non-root names combine into **1,643 display nodes**, while all original rows remain available in the detail panel. Roots remain distinct from similarly named subgenres to preserve source nodes and avoid cycles. With all variants enabled and Shared genres only disabled, every source record is represented.

The enriched file supplies extra parents on **347 records**. Its three added columns are:

| Column | Interpretation |
| --- | --- |
| `extra_parent_ids` | Additional parent IDs separated by `|`. |
| `all_parent_ids` | Original parent first, then additional parents separated by `|`; used to build the graph. |
| `all_paths` | Supplied genre paths separated by `||`; displayed as separate paths in genre details. |

For example, Indie Rock has only Rock as its parent in the original dataset. In the enriched dataset it also has Alternative Rock, and the detail panel displays both supplied paths. Paths are read as provided, rather than regenerated or guessed.

The main genres are Rock, Hip Hop, Electronic, Pop, R&B, Dance, Jazz, Blues, Country, Folk, Classical, Metal, Punk, Reggae, Latin, Soul & Funk, Gospel, World, Soundtrack, Experimental, Ambient, Singer-Songwriter, Children, Comedy, and Spoken Word.

The source has **no historical origin-year field**, only optional era tags. Missing metadata is never inferred from names or inherited from parents. Zero BPM values are treated as missing. Parent relationships and paths describe the selected taxonomy, without claims of historical influence.

`datasets.js` parses quoted CSV fields, normalizes numeric and boolean metadata, validates the schema and parent references, and builds two cached dataset models. Original mode explicitly uses source parents; enriched mode uses the CSV's full parent list. The parser supports BOM, CRLF, embedded newlines, escaped quotes, and comma-containing fields.

`relationships.js` groups records by normalized genre name, retains source rows, and unions recorded parents according to the selected parent-source mode. It validates acyclicity and propagates membership through every parent. `selectRelationshipGraph` preserves all incoming ancestry during filtering and focus. Earlier label-inference helpers remain available for regression tests but are not used by either dataset option.

`layout.js` implements the three stages separately: `assignLayers`, `reduceCrossings`, and `buildTreeLayout` for coordinate assignment. `buildConnectedLayout` uses the selected global graph in either orientation. Long edges are normalized with routing (dummy) points shared per parent and layer. Coordinate assignment gives genres a full label gap and routing points a narrow lane gap (`NODE_GAP`, `ROUTE_GAP`, `ROUTE_TO_NODE_GAP`). Routing points are never drawn; the SVG draws each complete route as a smooth curve. Crossing reduction keeps the best observed ordering without guaranteeing a global minimum. The view reports before/after crossing counts.

Run the checks with:

```sh
npm run check
npm test
```

Tests cover CSV parsing, matching original fields, exact parent sets for each dataset, extra-parent provenance, path preservation, malformed inputs, filtering, acyclicity, dummy routing, and both orientations. Browser checks verify repeated switching, actual relationship/path differences, preserved controls, removal of Compare features, source downloads, dataset-specific SVG exports, and graph interactions. The app uses native SVG and browser APIs without third-party scripts, fonts, or services.

---

This dataset provides a **hierarchical view of music genres**, including root genres, subgenres, and expanded variants (style, era, region, and fusion), with stable IDs suitable for long-term use in production systems.

---

## 📊 Dataset Overview

- **1,600+ genres**
- Hierarchical structure (root → subgenre → expanded variants)
- Stable, deterministic `genre_id` values
- Designed for:
  - Music classification
  - Metadata enrichment
  - Audio ML / MIR tasks
  - DAWs, music libraries, tagging systems
  - Search and recommendation pipelines

---

## 📁 Files

- `music_genres_taxonomy.csv` — primary tabular dataset
- `music_genres_taxonomy.jsonl` — JSON Lines format for ML pipelines

---

## 🧱 Schema

| Column | Description |
|------|-------------|
| `genre_id` | Stable unique genre identifier |
| `name` | Human-readable genre name |
| `level` | 0 = root, 1 = subgenre, 2 = expanded variant |
| `parent_genre_id` | Parent genre ID (empty for roots) |
| `root_genre_id` | Top-level genre category |
| `root_name` | Top-level genre name |
| `region` | Optional regional modifier |
| `era` | Optional era modifier (e.g. 90s, 2000s) |
| `tags_mood` | Mood tags (comma-separated) |
| `tags_context` | Context/use-case tags (comma-separated) |
| `bpm_min` | Approximate BPM minimum (if applicable) |
| `bpm_max` | Approximate BPM maximum (if applicable) |
| `aliases` | Alternative names / spellings |
| `path` | Human-readable hierarchy path |
| `notes` | Row provenance (root, subgenre, expansion) |

> ⚠️ Mood tags and BPM ranges are **approximate convenience metadata**, intended for filtering and discovery rather than musicological precision.

---

## 💡 Use Cases

- Genre classification models
- Audio tagging and metadata normalization
- Music library organization
- Search and discovery systems
- Training or evaluating MIR pipelines
- Genre embeddings and clustering

---

## 📦 Loading with 🤗 Datasets

```python
from datasets import load_dataset

dataset = load_dataset(
    "SoundStock/soundstock.com-music-genres-taxonomy",
    split="train"
)

print(dataset[0])
