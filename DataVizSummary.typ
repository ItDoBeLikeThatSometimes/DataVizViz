// Branch: a music genre atlas. Exam summary.
// Compile with: typst compile DataVizSummary.typ

#set document(title: "Branch: a music genre atlas. Exam summary")
#set page(paper: "a4", margin: (x: 1.8cm, y: 1.6cm), numbering: "1 / 1")
#set text(size: 9.5pt, lang: "en")
#set par(justify: false, leading: 0.55em)
#set list(spacing: 0.45em)
#show heading.where(level: 1): set text(size: 17pt)
#show heading.where(level: 2): it => block(above: 1.1em, below: 0.5em, text(size: 11.5pt, fill: rgb("#5b4a1f"), it.body))

= Branch: a music genre atlas
#text(fill: luma(90))[Exam summary of the design decisions in the course project (DataVis 2026).]

== 1. Data and task
- *Source:* MusicBrainz (CC0): 2,227 genres; 1,606 subgenre, 182 fusion and 1,759 influence links; 436 genres have no subgenre or fusion link.
- *Data type:* a network that is almost a hierarchy: genres can have several parents, and influences contain cycles.
- *Derived attributes:* _family_ = a genre's top-level ancestor (categorical: 114 families plus "no subgenre parent"); _number of subgenres_ per top-level genre (quantitative, 2–359).
- *Task:* exploration: where a genre comes from, what grew out of it, what influenced it, what to listen to next.
- *Extra sources:* Wikidata, Wikipedia and Commons only describe genres in the window; they never change the taxonomy. Artist data is MusicBrainz user votes (small, crowd-sourced counts); single-vote genres are left out.

== 2. Main view: radial drill-down (Yee et al. 2001)
- *Focus+context* (Furnas 1986): the focus genre sits in the centre. The inner ring holds parents and components (top), then subgenres and fusions; the outer ring holds influences in and out.
- *Overview first, zoom and filter, details on demand* (Shneiderman 1996).
- *Reading direction:* upstream at the top, downstream at the bottom, so reading downward follows the arrows.
- *"All genres" node:* a way back to the overview, drawn without a link (it is not a MusicBrainz relation).
- *Only the neighbourhood is drawn* (10–100 genres), so every label is readable.
- *Scope:* the Sugiyama and edge-bundling views were removed to keep the project focused.

== 3. Encodings, side A
- *Link type* by line style: solid = subgenre, dashed = fusion, dotted = influence.
- *Link direction* three ways: arrowheads, colour, and position (upstream at the top).
- *Overview dot size:* *graduated symbols* (Slocum et al., _Thematic Cartography_): four classes, 2–4, 5–19, 20–99, 100+, each about twice the area of the one below, with a legend. Not proportional, because with a 2–359 range the small dots would vanish. The exact count is the *+N* label.
- *Labels* are radial and never upside down, with a dark outline.

== 4. Side B: artist fingerprint (polar dot plot / target sociogram, Northway 1940)
- *Slices = a pie of the votes:* each family's angle is its share of the artist's genre votes, adding up to 100%.
- *Linked legend:* shares are not printed on the record (only some would fit, and labelling only some is inconsistent). They are in a legend in the window, rounded so they sum to exactly 100. Hovering a slice highlights its row and vice versa; the tooltip shows family, share and votes.
- *Distance from the centre = votes:* closer means more. Position is the most accurately read channel (Cleveland & McGill 1984; Mackinlay 1986; Munzner 2014). The scale runs from the artist's most votes (inner ring) to *2 votes* (outer ring, the fewest shown), so close counts stay close.
- *Dot area ∝ votes* (lie factor 1), with a small documented minimum size.
- *Crowded thin slices:* labels that would collide are hidden and shown on hover; the pie is never distorted to make room.

== 5. Truthfulness: the lie factor (Tufte)
#table(
  columns: (auto, 1fr, 1fr),
  inset: 5pt,
  stroke: 0.5pt + luma(170),
  fill: (x, y) => if y == 0 { luma(235) },
  [*Encoding*], [*Before*], [*Now*],
  [Side B dot size], [lie factor 0.26–0.53 (offset in the formula)], [area ∝ votes, lie factor 1, tested],
  [Side B slices], [50/50 mix of vote share and genre share (Folk: 10% of the votes drawn as 16%)], [exact vote-share pie, tested],
  [Side B distance], [scale stretched per artist (a radial truncated axis)], [outer ring pinned at 2 votes, tested],
  [Overview dot size], [lie factor 0–0.35 (offset plus cap: Rock = Electronic)], [classed symbols with a legend; size only claims "bigger class"],
)

== 6. Colour
- *Colour is a secondary cue:* every genre is labelled, and hue cannot tell 114 categories apart.
- *Within one view, a colour means one family.* Side B: families get colours in order of votes until the colours run out; the rest share a light-grey *"Other families"* slice, listed in the legend. Side A genre views: a family whose colour is already used in the view is drawn as a hollow grey "other".
- *Deliberate, disclosed exception:* in the Original overview the 16 pastels repeat. Every dot is its own labelled genre, and same colours are never neighbours.
- *Original mode:* lively pastels, not colour-blind safe.
- *Same family vs other (colour-blind safe):* the centre's family is filled in its colour, other families are hollow grey (fill and lightness, not hue); arrow direction is light versus grey. Colours come from *Okabe–Ito* (Okabe & Ito 2008; Wong 2011, _Nature Methods_), checked with a validator. On side B, touching slices always get a pair that passes the colour-blind check (only bluish green with reddish purple fails, and they are never placed side by side); the grey "Other" passes next to all seven. A family keeps the same colour on side A, side B and the filter buttons.
- *Tried and dropped:* an 8-colour + grey palette (most of the chart turned grey); Viridis and cubehelix (sequential scales suggest an order families do not have, and they failed the contrast and neighbour checks).

== 7. Interaction
- *Zoom and pan:* the wheel or a pinch zooms at the cursor; drag or two-finger scroll pans; keyboard shortcuts.
- *Search:* in the chart header (the "/" key focuses it); type-ahead with genre and artist columns, typo tolerant, artists ranked by match and popularity.
- *Filters:* main-genre buttons, folded to two rows.
- *Details on demand:* tooltips; the genre window (summary, facts, image, where it sits, artists, a genre-tagged album to play); clicking an artist opens their side B.
- *Magnifier lens:* 1.25–4× (slider or Ctrl + scroll), with click snapping to the nearest genre.
- *History:* back and forward jump straight to a view without traversal, then the window animates. A reload starts at the overview.
- *Brushing and linking:* the window, side B and the chart drive each other; the legend and slices highlight each other.
- *Narrower windows:* the layout works down to tablet width.

== 8. Animation and object constancy
- *Supports the mental map* (Bederson & Boltman 1999; Heer & Robertson 2007): genres that stay glide to their new place; new levels open out of the centre.
- *Camera walks* (van Wijk & Nuij 2003): going down pans to the genre, then zooms in; going up is the exact reverse; a target that is not on the ring gets a dive into the centre.
- *Window:* opens with a gold line and an outline; closing plays the same animation in reverse. The side A to side B flip turns the record in place.
- *Performance:* layers (record, chart, effects); camera moves, fades and level openings run on the GPU, so the chart is not redrawn per frame; a frame meter (`?fps`).

== 9. Decoration
- *The vinyl record metaphor* would be chartjunk in Tufte's terms.
- *Defence:* Bateman et al. (2010, CHI), "Useful junk?": embellished charts were remembered better and understood as accurately. Ours is low-contrast, behind the data, and the spin is off with reduced motion.

== 10. Accessibility and robustness
- *Keyboard:* full keyboard use, with a focus outline for keyboard users only. *Screen readers:* a genre list. *Reduced motion:* animations are skipped. *Colour:* the colour-blind-safe mode and labels everywhere.
- *MusicBrainz:* requests time out and a block is detected: a clear card within about 16 seconds ("API limited per network, separately from the website") with Try again. *Demo mode* (`?demo`) shows side B with made-up test artists offline.

== 11. Ethics, licences, provenance
- *Licences:* MusicBrainz and Wikidata are CC0; Wikipedia excerpts are CC BY-SA and credited; Commons images are credited per image.
- *Nothing in the taxonomy is added by hand;* snapshot dates are stated.
- *No Spotify Web API:* its terms rule out this use. Only the embedded player is used, and autoplay can be turned off.
- *API politeness:* data builds are rate-limited and identify themselves.
- *Rejected:* an audio visualizer (the player's audio cannot be read, so it would be fake data); an AcousticBrainz sound profile (not worth its cost).

== 12. Known limitations
- In crowded thin side B slices, some labels only show on hover.
- Colour clashes are resolved by size, not relevance: on side A a family important to the centre (Jazz for Acid jazz) can be greyed; on side B in Original a fairly big family can land in "Other".
- Radial layouts are read less precisely than aligned Cartesian ones; labelled rings and printed values compensate.
- Hover features need a mouse; on touch screens, tapping still travels and the window lists everything.
- Vote counts are small and crowd-sourced, and the MusicBrainz API can be throttled per network.

== Testing
44 automated tests: no side B label overlaps; exact pie angles that sum to 100%; proportional dot area; the 2-vote scale anchor; graduated classes; colour uniqueness in every genre view and on side B; the colour-blind pair rule; navigation.

== References
#set text(size: 8.5pt)
- Bateman, S. et al. (2010). Useful junk? The effects of visual embellishment on comprehension and memorability of charts. _CHI 2010_.
- Bederson, B. B. & Boltman, A. (1999). Does animation help users build mental maps of spatial information? _IEEE InfoVis_.
- Cleveland, W. S. & McGill, R. (1984). Graphical perception. _Journal of the American Statistical Association_.
- Furnas, G. W. (1986). Generalized fisheye views. _CHI 1986_.
- Heer, J. & Robertson, G. (2007). Animated transitions in statistical data graphics. _IEEE TVCG_.
- Mackinlay, J. (1986). Automating the design of graphical presentations of relational information. _ACM Transactions on Graphics_.
- Munzner, T. (2014). _Visualization Analysis and Design_. CRC Press.
- Northway, M. L. (1940). A method for depicting social relationships obtained by sociometric testing. _Sociometry_.
- Okabe, M. & Ito, K. (2008). _Color Universal Design (CUD): how to make figures and presentations that are friendly to colorblind people_.
- Shneiderman, B. (1996). The eyes have it: a task by data type taxonomy for information visualizations. _IEEE Symposium on Visual Languages_.
- Slocum, T. A. et al. _Thematic Cartography and Geovisualization_. Pearson.
- Tufte, E. R. (1983). _The Visual Display of Quantitative Information_. Graphics Press.
- van Wijk, J. J. & Nuij, W. A. A. (2003). Smooth and efficient zooming and panning. _IEEE InfoVis_.
- Wong, B. (2011). Points of view: Color blindness. _Nature Methods_.
- Yee, K.-P., Fisher, D., Dhamija, R. & Hearst, M. (2001). Animated exploration of dynamic graphs with radial layout. _IEEE InfoVis_.
