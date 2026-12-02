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
   - Width is the east-west extent and length the north-south extent of the outline in a local metre projection centred on the parcel. Not street-aligned.
   - Boundary distance is the shortest distance in that projection from the outline (or the open path plus the cursor while drawing) to any Vicmap Property boundary segment. An outline with a vertex outside the parcel or an edge crossing the boundary is reported as outside, with how far; nothing is clipped.
   - The C55/57 flag reads `src/lib/sketch/rules.ts` (typed rules table, link to https://planning-schemes.app.planning.vic.gov.au/). The table is empty, so today the flag says there is no rule yet and still shows the live boundary distance. No Victorian setback metres are invented and no NSW ADG numbers are used.
   - Sketch modules never touch the network; `src/sketchNoNetwork.test.ts` guards that, beside `src/noNetworkOnHover.test.ts`.
   - While a type is chosen and a sketch exists, clicks do not select another parcel; use Clear and return to plan.
3. Pen-up suggestions, confirm, then mass. Status: draft PR (number to be filled by the human), branch feat/slice-3-mass.
   - When an outline closes, the panel shows Suggestions: storeys (whole number, min 1), floor-to-floor height in metres (> 0), and a "Trim to boundary" toggle (default off). Invalid entries show an error and the last valid value stays in use.
   - Defaults are guesses, not planning figures: 4 storeys and 3.0 m floor-to-floor. Each is labelled "guess, edit me" until the user edits it, then "your value". Nothing was added to `SETBACK_RULES` and no NSW ADG numbers are used. Parti still has no Victorian storey or height figure.
   - Trim clips the outline to the parcel (`src/lib/sketch/clip.ts`) and shows the trimmed footprint area beside the untrimmed area. If nothing is left, the panel says so and Confirm is blocked.
   - Confirm (44px primary button) adds a MapLibre fill-extrusion mass (source `mass`, layer `mass-extrusion`, added idempotently, base 0, height = storeys x floor-to-floor). The panel shows total height (m) and GFA (footprint area x storeys, m2). The flat sketch fill is hidden once confirmed; the outline stays.
   - After Confirm, editing storeys, height or trim updates the mass live. Redraw, Clear and selecting another parcel remove it. Esc does not drop a closed outline, confirmed or not.
   - Sketch, suggestion, confirm and mass code never touches the network; `src/sketchNoNetwork.test.ts` covers the new modules.
   - Known limits: GFA is footprint x storeys with no allowance for walls, cores or voids. Trim uses Sutherland-Hodgman against a convex window, so a concave parcel is split into triangles first; area is exact but the 3D mass can show internal walls where triangles meet, unless the outline sits wholly inside the parcel (then it is drawn as one ring). Trim is declined with a message for parcels with holes or self-intersecting boundaries (touching vertices count) rather than show a wrong area. Trim off still allows an outline outside the parcel, flagged as in slice 2. Areas use the local metre projection, so they are indicative like the rest of the sketch measures.
4. Rhino export. Status: not started.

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
