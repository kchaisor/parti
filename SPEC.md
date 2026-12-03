# Parti SPEC

Product name: Parti. Repo (agreed 30 Nov 2026): kchaisor/parti.
Web only. Not CityCut. Not iPhone. Not kchaisor/citycut.

## What it is
An architect (then builders) picks a Victorian parcel on a map, sketches a building outline on the ground of the lot, confirms suggested setbacks / loading / storeys, then sees a fast 3D massing. Export to Rhino. Early massing, before CAD.

## v1

### Map
- Full-screen map, CityCut spirit (https://kchaisor.github.io/citycut/). No crop square. No "fixed square then Create model".
- Type an address (Vicmap Address) OR hover a Vicmap Property parcel and click it.
- Parcels are a hoverable map layer. Do NOT live-query VaaS (or any network) on every mouse move.
- Look up zone and overlay only on click. Vicmap Planning: zone and overlay codes only, not schedule numbers.
- On click: zoom to the parcel and tilt from plan to perspective in one motion. Kelvin chose tilt-on-click.

### Sketch (later slices)
- Pick building type first (e.g. multi-storey apartment).
- Two drawing modes, both producing the same ground outline. Sketch on the ground of the 3D lot, not volumes in the air.
  1. Polyline: click-to-click, CAD-like, live width and length. Reliable path.
  2. Freehand: loose stroke, immediately simplified to that same outline, then the same live dims, setback flag and pen-up suggestions.
- While drawing: instant distance to the boundary, plus an indicative Clause 55/57 setback flag labelled as a guide, not survey-grade. Vicmap Property accuracy is about 0.1–25 m.
- On pen-up: recommend width and length, an offset if too close, single vs double loaded, and storeys. User confirms, then the mass appears. AI proposes and does not decide. No mid-stroke cloud AI.
- Export to Rhino.

### Data and legal
- Vicmap Property, Vicmap Planning (zone and overlay codes only), Vicmap Address. CC BY 4.0. Credit the State of Victoria in the product.
- Scheme numbers belong in Kelvin's own rules table, with links to https://planning-schemes.app.planning.vic.gov.au/
- Do not copy ordinance text into the app without advice. Do not scrape the VicPlan PDF report.
- Any floor-plate depth hint must cite NSW ADG 2E 12–18 m or be labelled a guess. Do not invent a Victorian number.
- When an external endpoint fails, abort or fall back. Never invent data. Surface the failure.

### Out of v1
Mid-stroke AI, aerials and paid basemaps (CIP commercial licences paused until a review due around April 2027), LiDAR, building footprints, encoding every overlay schedule, iPhone, drawing volumes in the air.

### Open, do not block
How Vicmap is attributed and licensed in the product. VaaS SLA and rate limits are unpublished. Overlay schedule numbers that change setbacks or height still have to be read by hand. Weakest risk: a wrong too-close or loading suggestion on a real lot.

## Slices
1. Scaffold + full-screen map + address search + hoverable parcel layer + click zoom+tilt + zone/overlay on click + Vicmap credit. Status: merged to main 1 Dec 2026 (PR #1, squash e0a9594). Basemap POI icons hidden.
2. Building type + polyline and freehand ground sketch, live w/l, boundary distance, indicative C55/57 flag. Status: merged to main 2 Dec 2026 (PR #4, squash 89def10), live at https://kchaisor.github.io/parti/
   - Building types are data in `src/lib/sketch/buildingTypes.ts` (only "Multi-storey apartment" so far). Picking one is required after a parcel is selected; add types by adding to that list. The chosen type shows in the panel.
   - Both modes produce the same ground outline: a lng/lat polygon on the parcel. Pointer positions come from MapLibre's ground unproject (`e.lngLat`), so sketching follows the tilt. Polyline closes on the first point or Close outline; Esc or Cancel sketch drops it. Freehand is Douglas-Peucker simplified to a 0.75 m tolerance on release, so an L stays an L.
   - Width is the east-west extent and length the north-south extent of the outline in a local metre projection centred on the parcel. Not street-aligned. (Superseded by App polish 1: width and length now follow the street-facing edge.)
   - Boundary distance is the shortest distance in that projection from the outline (or the open path plus the cursor while drawing) to any Vicmap Property boundary segment. An outline with a vertex outside the parcel or an edge crossing the boundary is reported as outside, with how far; nothing is clipped.
   - The C55/57 flag reads `src/lib/sketch/rules.ts` (typed rules table, link to https://planning-schemes.app.planning.vic.gov.au/). The table is empty, so today the flag says there is no rule yet and still shows the live boundary distance. No Victorian setback metres are invented and no NSW ADG numbers are used.
   - Sketch modules never touch the network; `src/sketchNoNetwork.test.ts` guards that, beside `src/noNetworkOnHover.test.ts`.
   - While a type is chosen and a sketch exists, clicks do not select another parcel; use Clear and return to plan.
3. Pen-up suggestions, confirm, then mass. Status: merged to main 2 Dec 2026 (PR #5, squash ee13c74), live at https://kchaisor.github.io/parti/
   - When an outline closes, the panel shows Suggestions: storeys (whole number, min 1), floor-to-floor height in metres (> 0), and a "Trim to boundary" toggle (default off). Invalid entries show an error and the last valid value stays in use.
   - Defaults are guesses, not planning figures: 4 storeys and 3.0 m floor-to-floor. Each is labelled "guess, edit me" until the user edits it, then "your value". Nothing was added to `SETBACK_RULES` and no NSW ADG numbers are used. Parti still has no Victorian storey or height figure.
   - Trim clips the outline to the parcel (`src/lib/sketch/clip.ts`) and shows the trimmed footprint area beside the untrimmed area. If nothing is left, the panel says so and Confirm is blocked.
   - Confirm (44px primary button) adds a MapLibre fill-extrusion mass (source `mass`, layer `mass-extrusion`, added idempotently, base 0, height = storeys x floor-to-floor). The panel shows total height (m) and GFA (footprint area x storeys, m2). The flat sketch fill is hidden once confirmed; the outline stays.
   - After Confirm, editing storeys, height or trim updates the mass live. Redraw, Clear and selecting another parcel remove it. Esc does not drop a closed outline, confirmed or not.
   - Sketch, suggestion, confirm and mass code never touches the network; `src/sketchNoNetwork.test.ts` covers the new modules.
   - Known limits: GFA is footprint x storeys with no allowance for walls, cores or voids. Trim uses Sutherland-Hodgman against a convex window, so a concave parcel is split into triangles first; area is exact but the 3D mass can show internal walls where triangles meet, unless the outline sits wholly inside the parcel (then it is drawn as one ring). Trim is declined with a message for parcels with holes or self-intersecting boundaries (touching vertices count) rather than show a wrong area. Trim off still allows an outline outside the parcel, flagged as in slice 2. Areas use the local metre projection, so they are indicative like the rest of the sketch measures.
4. Rhino export. Status: PARKED by Kelvin 2 Dec 2026: get the app right first. Not started.

## App polish 1 (merged to main 3 Dec 2026, PR #6, squash e35e285, live at https://kchaisor.github.io/parti/)
Six fixes on top of slices 1-3. Slice 4 stays parked.
1. Collapsed setback flag. The Clause 55/57 flag shows its title, a one-line state summary and a "more" / "less" toggle (aria-expanded, 44px tap height). Expanded shows the full copy, the "Indicative only, not survey-grade. Vicmap Property accuracy is about 0.1-25 m." line and the planning scheme link. The dims explainer is now one short sentence. To keep the Suggestions (heading, Storeys, Floor-to-floor, Trim) on screen without scrolling at 1440x900 right after an outline closes, the panel was also tightened: it starts 30px higher (top 124px, bottom edge and 16px credit clearance unchanged), the building-type heading is merged into one row, the PFI sits beside the panel title, Redraw and Clear share one footer row, and spacing is smaller. Checked by rendering the panel in headless Chrome at 1440x900 (13px to spare). A long overlay list or an "outside parcel" error adds lines and can still push Trim below the fold. There is no automated pixel check; `src/stylesOpaque.test.ts` and `src/sketchPanel.test.ts` guard the markup and CSS rules.
2. Undo last polyline point. Backspace and an Undo button in the Drawing row remove the last vertex (reducer action `undoVertex`). With one vertex left it returns to idle in the same mode with no notice. Backspace is ignored when focus is in an input, textarea, select or contenteditable, and only calls preventDefault when it acted. Freehand has no undo and the button is hidden.
3. Change building type. A "change" button next to the chosen type reopens the radio list without discarding the outline, suggestions, confirmed flag or mass (`changingType` flag on idle, drawing and closed states; `openTypePicker`, then `chooseType`). Choosing a type, including the same one, closes the picker. The parcel-selection lock is unchanged. Only one building type exists today, so choosing is a no-op in practice.
4. Address dropdown closes after a pick (slice 1 bug). Picking a hit, or pressing Enter on the first, no longer re-runs the search; typing again does (`shouldSearch` in `src/lib/addressQuery.ts`).
5. Street-aligned width and length. Width is the outline extent along the street-facing edge of the parcel and length the extent perpendicular to it (`measureSketch` takes the frame). `streetEdgeBearing` in `src/lib/sketch/streetEdge.ts` picks the longest edge of the parcel's largest outer ring that no loaded neighbouring parcel shares; an edge counts as shared when every point sampled along it (1 m spacing, ends included) is within 0.5 m of a neighbour edge that is parallel within 5 degrees. If no edge is shared, none is free, or there are no neighbours, it falls back to the longest edge; the panel says which reference was used. Neighbours come from parcels already in the in-memory ParcelStore (`ParcelStore.neighbours`) and are refreshed after tiles load. No network is used. Boundary distance and the within/outside test are unchanged.
   - Known limits, honest about the weakness: this is a proxy, not the road. A corner lot has two street edges and only the longer free one is used. Edge sharing only sees loaded z17 tiles, so a neighbour in a tile that has not loaded makes a shared edge look free, and a lot on a tile boundary can be misjudged. A rear lane or a reserve is a free edge and can win over the real street. A neighbour that covers only part of an edge does not count as sharing it. If the free edge is not the street the width and length are swapped or skewed. Not survey-grade.
   - Stacked data: Vicmap Property holds overlapping properties on the same land (proposed 'P' lots and duplicate or strata lots with the same outline; the PFI 219086422 test lot has several). Neighbours whose centroid lies inside the parcel, or that contain the parcel's centroid (`src/lib/sketch/stacked.ts`), are ignored when judging shared edges. Without this every edge of that lot read as shared and the method fell back to the longest edge. The outside-parcel message now says the mass is clipped when Trim to boundary is on.
6. Trim verified with outlines that cross the boundary (rectangular and L-shaped parcels, clockwise rings, parcel edges with extra collinear vertices, flush edges, rotated parcels): trimmed area is smaller than untrimmed, trimmed rings stay inside the parcel, and a mass built from them is clipped. No bug was found in `clip.ts` or `footprintOf`; the new tests lock the behaviour. Clip areas do not depend on the sketch frame (tested with rotated parcels).

## Draft A: live edge lengths and rationalised freehand (branch feat/sketch-dims-snap, draft PR)
1. Live edge lengths. `edgeLabels(points, cursor, closed)` in `src/lib/sketch/edgeLabels.ts` returns one label per edge (midpoint, length in metres, upright bearing in (-90, 90], `live` for the rubber band, text `x.x m`), computed in the local metre projection; zero-length edges (under `MIN_EDGE_M`) are skipped. While drawing a polyline every edge and the rubber band to the cursor are labelled; once closed (polyline or freehand) every edge including the closing edge keeps its label. A freehand stroke in progress has no per-edge labels; they appear on the rationalised closed outline. Labels are `edgelabel` features on the existing `sketch` GeoJSON source, drawn by layer `sketch-edge-label` (symbol, text-halo white, text-rotation-alignment map, allow-overlap and ignore-placement on). The text font is read from the loaded basemap style (`basemapTextFont`), so no new glyph range is fetched; if the style has no usable font the label layer is not added. Same `setData` path as the cursor, no extra source, no network, no timers, no new React state per move.
   - Placement: each label is a Point whose position is computed in screen space (`placeEdgeLabels`): `setSketchData` projects the edge endpoints with `map.project`, moves the screen midpoint 15.5px along the screen outward normal (`EDGE_LABEL_SCREEN_OFFSET_PX` = 1.5 half stroke + 6 gap + 2 halo + 6 half text), and `map.unproject`s it back, so the layer `text-offset` is `[0, 0]` and the anchor is the text centre. Closed rings use the signed area of the projected vertices so the label is on the side away from the interior; open polylines and the rubber-band segment use the left of travel on screen. Labels are recomputed on every `move`. Text is 12px `#1B2430` (live segment keeps the live colour), halo `#FFFFFF` 1.5 wide, blur 0.5, `text-keep-upright` on.
   - Hide rule: `setSketchData` passes `map.project` to `visibleEdgeLabels`; a label is dropped when its on-screen edge is shorter than its estimated width (0.6em per character at 12px) plus 16px. This also hides labels on a steeply pitched camera. Labels are re-filtered on every `move`. Labels do not follow map bearing rotation (`text-keep-upright` has no effect on point symbols).
   - Panel rows. The panel shows "Along street" and "Depth from street": the street-aligned overall extents of the outline (the measure is unchanged), not edge lengths, so they differ from the map labels for any outline that is not square to the street. `dimsView` in `panelCopy.ts` returns the labels, values and note in one place. The note reads "Overall extent measured along the street-facing edge, not edge lengths." (the longest-edge and east-west fallbacks are worded the same way). Exception: a closed outline that is a rectangle (4 vertices, opposite sides within 1%, corners 90 degrees within 0.5) with sides within `STREET_ALIGNED_RECTANGLE_DEG` (1 degree) of the street axis (east-west with no street frame) has extents equal to its side lengths, so the disclaimer is dropped.
2. Rationalise freehand on close. When a freehand stroke ends, `rationalise(ring)` in `src/lib/sketch/rationalise.ts` works in the local metre projection: near-parallel edges take a shared length-weighted direction, corners within the right-angle tolerance are squared (convex and reflex, so L and T corners square and keep their vertex count), and a 4-vertex near-rectangle becomes an exact rectangle (orientation from the length-weighted mean edge direction modulo 90 degrees, sides the means of opposite edge lengths, centred on the centroid). It iterates to a fixed point so it is idempotent. It returns `{ ring, kind: 'rectangle' | 'squared' | 'none', changed }` and rejects the snap (original ring, kind none) when the result self-intersects, moves a vertex too far, changes the area too much, collapses an edge, or flips winding. Polyline outlines are never rationalised.
3. Tolerances, all in `src/lib/sketch/tolerances.ts` (`simplify.ts` re-exports its two): `SIMPLIFY_TOLERANCE_M` 0.75 (stroke simplification), `MIN_OUTLINE_AREA_M2` 1, `DUPLICATE_POINT_M` 0.2 (drops near-duplicate stroke points), `RIGHT_ANGLE_TOLERANCE_DEG` 12 (how far from 90 a corner may be and still be squared), `PARALLEL_TOLERANCE_DEG` 10 (edges closer than this in direction are straightened together), `MAX_VERTEX_SHIFT_M` 2 (largest move of any vertex), `MAX_AREA_CHANGE_FRACTION` 0.1 (largest area change), `RECTANGLE_OPPOSITE_LENGTH_RATIO_MIN` 0.8 (opposite sides must be at least this similar for the rectangle snap), `MIN_EDGE_M` 0.05 (shortest edge that is labelled or allowed), plus numerical guards `FIXED_POINT_MAX_PASSES`, `SNAP_UNCHANGED_M`, `PARALLEL_LINES_MIN_SIN`. These are working guesses, not planning figures. A test checks `rationalise.ts` takes them from that file only.
4. Snap and undo. The closed state has an optional `snap: { original, kind }`, set by `strokeEnd` only when something changed. `undoSnap` restores the untouched simplified ring, drops the snap, keeps suggestions, confirmed and changingType, and is a no-op otherwise. Redraw, cancel and parcel changes drop it with the ring; setStoreys and the other edits keep it. The panel shows "{Snapped to rectangle | Squared up} · Undo snap" as one 13px muted line under the "Outline (freehand)" heading, flush with the heading's left edge, with `Undo snap` a text-link button at least 32px tall (testids `snap-note`, `undo-snap`). In drawing mode the Undo, Close outline and Cancel sketch buttons sit 8px apart and Close outline is the primary blue button. There is 16px between the Building type row and the Outline or Drawing heading. Dims, boundary distance, trim and the mass footprint follow the current ring, snapped or restored. `src/lib/sketch/snap.test.ts` holds the explicit (state, action) table and the seeded property test that stand in for a TLA+ model.
5. Limits. Rationalise only squares and straightens; it never invents corners or removes them. A stroke whose corners are further than the tolerances from square is left alone. Curved or very irregular outlines are not snapped. Layout was checked in a static headless-Chrome render of the panel at 1440x900 (Noto Sans fallback, classic scrollbars): with the rectangle snap line the body does not overflow (footer fade off) and the panel is about 2 px under its max height. To pay for the snap line and the 16px gap, margins were trimmed by about 16 px in total (panel body top padding, `.sketch` top, `.suggest` top, dl, flag and muted paragraph margins). The longer squared-corners line is about 342 px wide against 329-344 px available, so it can wrap to two lines and then pushes Trim about 12 px below the fold. Not checked in the live map. Slice 4 (Rhino export) stays parked.

## Draft B: 3D box sketch (not built)
Not built. No implementation, ideas only. Kelvin's ask: pen-draw a box directly in the tilted 3D view, Parti recognises it as a box, the mass conforms to it, and Parti asks the user when it is unsure.

## Draft C: chamfer stroke (not built)
Not built. No implementation, ideas only. Draw a stroke across a corner or edge of the mass and Parti prompts to chamfer it.

## Data sources
- Vicmap Property parcels: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Property/FeatureServer/0
- Vicmap Address: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Address/FeatureServer/0
- Vicmap Planning zones: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Planning/FeatureServer/3
- Vicmap Planning overlays: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Planning/FeatureServer/2
- Basemap: OpenFreeMap liberty style, https://tiles.openfreemap.org/styles/liberty (OpenStreetMap data), with the 3D building extrusions removed.
- Basemap POI icons hidden (Kelvin, 1 Dec): every liberty layer with source-layer `poi` (poi_r20, poi_r7, poi_r1, poi_transit) is removed on load. Street and suburb names stay.
- Attribution: "Contains Vicmap data © State of Victoria (CC BY 4.0)" and "© OpenStreetMap contributors via OpenFreeMap / OpenMapTiles".
- Parcel fetching: Vicmap Property is fetched in z17 tiles on map moveend, only at zoom 16 and above, and cached. Hover is feature-state only and makes no network request. Zone and overlay codes are queried on click only.

## Deploy
- GitHub Pages at https://kchaisor.github.io/parti/ (Kelvin, 1 Dec). Vite `base` is `/parti/`. Workflow `.github/workflows/pages.yml` runs tests and build on PRs and deploys from `main` only.
- Production build must emit `dist/assets/maplibre-gl-worker.mjs` beside the map chunk. MapLibre 6 loads that worker from `import.meta.url`; without it the liberty style background shows and vector tiles never draw (Kelvin, 2 Dec, live Pages blank). `src/maplibreWorker.test.ts` checks this. Dev is fine because Vite serves maplibre from `node_modules`.

## Working rules
- Vite + React + TypeScript + MapLibre. Thin deps.
- One SPEC, keep it current. Kelvin's feature asks go here.
- One draft PR per slice. Never merge without Kelvin's explicit go. No force-push on shared branches.
- Tests + typecheck on every PR. One desktop visual check per draft.
- No code comments beyond what the code cannot say.
