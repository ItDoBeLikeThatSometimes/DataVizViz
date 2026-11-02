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

This project includes a local, dependency-free desktop browser visualization of **Rock, Hip Hop, and Electronic** and their subgenres. It reads the original `music_genres_taxonomy.jsonl` at runtime; the dataset is unchanged.

With **Node.js 20 or newer**, run in this folder:

```sh
npm start
```

Open **http://localhost:4173**. No installation or build is required. Keep the command running while using the visualization. Opening `index.html` directly will not work because browsers restrict local dataset requests. Set the `PORT` environment variable to use another port.

- **Genre branches (initial view):** three separate family panels show all 75 direct subgenres with readable 14px labels. Main genre → subgenre → variant layers run left to right. The layout uses Sugiyama layer assignment, barycenter crossing reduction, and ordered coordinate assignment within each family. Click **+** beside a subgenre to open its variants without showing every other branch at once. “Show all branches” returns to the overview.
- **Compare features:** opens year (decade tag) on X and region on Y. Each distinct pair of values is represented by **one counted cell**, rather than hundreds of overlapping nodes. A colored bar shows the families' shares of that count. Click a cell or use the Group dropdown to browse its genres; select a genre to inspect its metadata and show only its ancestor connections.
- Both axis dropdowns also offer hierarchy level, main genre, minimum/maximum BPM, first mood tag, and first context tag. Swap the axes with the arrow button. The year/region combination includes an explanation of the missing joint metadata and a shortcut to compare year against genre family.
- Toggle families, search names or tags, or choose direct subgenres / era and regional variants / all variants. Ancestors of matching records stay visible so relationships are preserved. The initial filter shows direct subgenres; opening a branch includes all its variants, and entering Compare features includes era/regional variants.
- **Scroll** to explore longer diagrams at readable size. Drag with the mouse to pan, use **Ctrl + scroll** or the buttons to zoom, and use **Reset view** to restore 100% size. Zoom never falls below 85%; the drawing is not automatically shrunk to fit. With the chart focused, arrow keys scroll, **+ / −** zoom, **Home / 0** reset, and **Escape** clears selection.
- **Export SVG** downloads the **complete drawing**, including portions below or beside the scroll area, with standalone styles and full-size labels.

### Data interpretation and layout

The selected families have **633 records**, including **3 roots**, **75 direct subgenres**, and **555 expanded variants**. The initial overview shows **78 records** (roots and direct subgenres). The era/regional filter includes **330 records**, comprising the roots, all direct subgenres, and 108 era-tagged and 144 region-tagged variants. On year/region axes these become **27 counted cells**, with no lost records. All 633 are available through the variant dropdown.

The source has **no historical origin-year field**. The year axis uses explicit decade tags (1970s–2020s), with equal-width decade bands. No selected record has both an era and a region. Missing metadata appears in a **Not specified** band; it is never inferred from names or inherited from parents. Numeric BPM values are shown in labeled value bands, and zero is treated as missing. Mood and context axes use only the first listed tag; the detail panel shows both tags. Edges represent taxonomy membership, not historical influence or fusion links.

`layout.js` implements the three stages separately: `assignLayers`, `reduceCrossings`, and `buildTreeLayout` for coordinate assignment. `buildReadableTreeLayout` separates families into panels and applies fixed spacing. Long edges are normalized with dummy nodes. The crossing-reduction routine keeps the best observed ordering; its heuristic does not guarantee a global minimum. The tree view reports before/after crossing counts. `buildSummaryLayout` aggregates equal feature values without inventing metadata; this comparison view is not a Sugiyama layout. Its selected connections follow the original parent IDs.

Run the checks with:

```sh
npm run check
npm test
```

The tests exercise the real dataset, ancestor-preserving filters, cycle detection, dummy nodes, crossing reduction, layer-order preservation, missing values, coordinate/band invariants for every supported data-feature pair, readable family panels, and lossless aggregation. Browser checks verify that all 75 overview labels are at least 14px and do not overlap, alongside branch drill-down, cell inspection, axis selectors, native scrolling, keyboard controls, and SVG export. The app uses native SVG and browser APIs, with no third-party scripts, fonts, or services.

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
