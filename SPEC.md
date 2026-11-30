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
1. Scaffold + full-screen map + address search + hoverable parcel layer + click zoom+tilt + zone/overlay on click + Vicmap credit.
2. Building type + polyline and freehand ground sketch, live w/l, boundary distance, indicative C55/57 flag.
3. Pen-up suggestions, confirm, then mass.
4. Rhino export.

## Working rules
- Vite + React + TypeScript + MapLibre. Thin deps.
- One SPEC, keep it current. Kelvin's feature asks go here.
- One draft PR per slice. Never merge without Kelvin's explicit go. No force-push on shared branches.
- Tests + typecheck on every PR. One desktop visual check per draft.
- No code comments beyond what the code cannot say.
