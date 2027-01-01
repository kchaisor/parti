# Parti SPEC

Product name: Parti. Repo (agreed 30 Nov 2026): kchaisor/parti.
Web only, on desktop and iPad (Kelvin, 25 Dec 2026: web app, Pencil first). Not CityCut. Not iPhone. Not kchaisor/citycut.
Kelvin's feature asks, preferences and decisions live in this file. Keep it current.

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
- Three drawing modes: polyline and freehand draw the ground outline; 3D sketch draws the building itself in the tilted view (see iPad).
  1. Polyline: click-to-click, CAD-like, live width and length. Reliable path.
  2. Freehand: loose stroke, immediately simplified to that same outline, then the same live dims, setback flag and pen-up suggestions.
- While drawing: instant distance to the boundary, plus an indicative setback check labelled as a guide (see Housing standards), not survey-grade. Vicmap Property accuracy is about 0.1–25 m.
- On pen-up: recommend width and length, an offset if too close, single vs double loaded, and storeys. The mass appears as soon as the outline is finished, with storeys marked as a guess to edit, and undo is the way back (Kelvin, 25 Dec 2026; this replaces the Confirm step). AI proposes and does not decide. No mid-stroke cloud AI.
- Export to Rhino.

### Data and legal
- Vicmap Property, Vicmap Planning (zone and overlay codes only), Vicmap Address. CC BY 4.0. Credit the State of Victoria in the product.
- Scheme numbers belong in Kelvin's own rules table, with links to https://planning-schemes.app.planning.vic.gov.au/
- Kelvin's rules table is `src/lib/sketch/standards.ts` (see Housing standards).
- Do not copy ordinance text into the app without advice. Do not scrape the VicPlan PDF report.
- Any floor-plate depth hint must cite NSW ADG 2E 12–18 m or be labelled a guess. Do not invent a Victorian number.
- When an external endpoint fails, abort or fall back. Never invent data. Surface the failure.

### Out of v1
Mid-stroke AI, aerials and paid basemaps (CIP commercial licences paused until a review due around April 2027), LiDAR, encoding every overlay schedule, iPhone.

### Open, do not block
How Vicmap is attributed and licensed in the product. VaaS SLA and rate limits are unpublished. Overlay schedule numbers that change setbacks or height still have to be read by hand. Weakest risk: a wrong too-close or loading suggestion on a real lot.

## Slices
1. Scaffold + full-screen map + address search + hoverable parcel layer + click zoom+tilt + zone/overlay on click + Vicmap credit. Status: merged to main 1 Dec 2026 (PR #1, squash e0a9594). Basemap POI icons hidden (Kelvin, 1 Dec).
2. Building type + polyline and freehand ground sketch, live width and length, boundary distance, indicative C55/57 flag. Status: merged to main 2 Dec 2026 (PR #4, squash 89def10), live at https://kchaisor.github.io/parti/
   - Only "Multi-storey apartment" so far. Picking a type is required after a parcel is selected; the chosen type shows in the panel.
   - Both modes produce the same ground outline on the parcel. Sketching follows the tilt. Polyline closes on the first point or Close outline; Esc or Cancel sketch drops it. Freehand is simplified on release so an L stays an L.
   - Width and length follow the street-facing edge of the parcel (see App polish 1). Boundary distance is the shortest distance from the outline, or from the open path plus the cursor while drawing, to the parcel boundary. An outline outside the parcel is reported as outside, with how far; nothing is clipped automatically.
   - The Clause 55/57 flag is a guide. The rules table is empty today, so the flag says there is no rule yet and still shows the live boundary distance. No Victorian setback metres are invented and no NSW ADG numbers are used.
   - Sketching never touches the network.
   - While a type is chosen and a sketch exists, clicks do not select another parcel; use Clear and return to plan.
3. Pen-up suggestions, confirm, then mass. Status: merged to main 2 Dec 2026 (PR #5, squash ee13c74), live at https://kchaisor.github.io/parti/
   - When an outline closes, the panel shows Suggestions: storeys (whole number, min 1), floor-to-floor height in metres (greater than 0), and a "Trim to boundary" toggle (default off). Invalid entries show an error and the last valid value stays in use.
   - Defaults are guesses, not planning figures: 4 storeys and 3.0 m floor-to-floor. Each is labelled "guess, edit me" until the user edits it, then "your value". Parti still has no Victorian storey or height figure, and no NSW ADG numbers are used.
   - Trim clips the outline to the parcel and shows the trimmed footprint area beside the untrimmed area. If nothing is left, the panel says so and Confirm is blocked.
   - Confirm (a 44px primary button) builds a 3D mass: height is storeys times floor-to-floor. The panel shows total height (m) and GFA (footprint area times storeys, m²). The flat sketch fill is hidden once confirmed; the outline stays.
   - After Confirm, editing storeys, height or trim updates the mass live. Redraw, Clear and selecting another parcel remove it. Esc does not drop a closed outline, confirmed or not.
   - Known limits: GFA is footprint times storeys, with no allowance for walls, cores or voids. On a concave parcel the 3D mass can show internal walls where the parcel was split to trim, unless the outline already sits wholly inside. Trim is declined, with a message, for parcels with holes or self-intersecting boundaries, rather than show a wrong area. Trim off still allows an outline outside the parcel, flagged as in slice 2. Areas are indicative, like the other sketch measures.
4. Rhino export. Status: PARKED by Kelvin 2 Dec 2026: get the app right first. Not started.

## App polish 1 (merged to main 3 Dec 2026, PR #6, squash e35e285, live at https://kchaisor.github.io/parti/)
Six fixes on top of slices 1–3. Slice 4 stays parked.
1. Collapsed setback flag. The Clause 55/57 flag shows its title, a one-line state summary and a "more" / "less" toggle (44px tap height). Expanded shows the full copy, the "Indicative only, not survey-grade. Vicmap Property accuracy is about 0.1–25 m." line and the planning scheme link. The dims explainer is one short sentence. The panel was tightened so Suggestions stay on screen without scrolling at 1440×900 right after an outline closes. A long overlay list or an "outside parcel" error can still push Trim below the fold.
2. Undo last polyline point. Backspace and an Undo button in the Drawing row remove the last vertex. With one vertex left it returns to idle in the same mode with no notice. Backspace is ignored when focus is in a form field. Freehand has no undo and the button is hidden.
3. Change building type. A "change" button next to the chosen type reopens the type list without discarding the outline, suggestions, confirmed mass or the like. Choosing a type, including the same one, closes the picker. Only one building type exists today, so choosing is a no-op in practice.
4. Address dropdown closes after a pick (slice 1 bug). Picking a hit, or pressing Enter on the first, no longer re-runs the search; typing again does.
5. Street-aligned width and length. Width is the outline extent along the street-facing edge of the parcel and length the extent perpendicular to it. The street-facing edge is the longest edge of the parcel that no loaded neighbouring parcel shares. If none is free, or there are no neighbours, it falls back to the longest edge; the panel says which reference was used. Neighbours come from parcels already loaded. No network is used. Boundary distance and the within/outside test are unchanged.
   - Known limits: this is a proxy, not the road. A corner lot has two street edges and only the longer free one is used. Sharing only sees parcels already loaded, so a neighbour that has not loaded can make a shared edge look free. A rear lane or a reserve is a free edge and can win over the real street. A neighbour that covers only part of an edge does not count as sharing it. If the free edge is not the street, width and length can be swapped or skewed. Not survey-grade.
   - Stacked data: Vicmap Property holds overlapping properties on the same land (proposed 'P' lots and duplicate or strata lots with the same outline). Neighbours that sit on the same land are ignored when judging shared edges. Without this, every edge of those lots read as shared and the method fell back to the longest edge. The outside-parcel message says the mass is clipped when Trim to boundary is on.
6. Trim was checked with outlines that cross the boundary, including rectangular and L-shaped parcels; the clipped mass stays inside the parcel.

## Draft A: live edge lengths and rationalised freehand (merged to main 4 Dec 2026, PR #7, live at https://kchaisor.github.io/parti/)
1. Live edge lengths. While drawing a polyline, every edge and the rubber band to the cursor is labelled on the map (`x.x m`). Once closed, every edge keeps its label. A freehand stroke in progress has no per-edge labels; they appear on the rationalised closed outline. Labels sit just outside the edge, stay upright, and hide when the on-screen edge is too short to fit the text (including at a steep pitch). The panel shows "Along street" and "Depth from street": the overall extents of the outline, not per-edge lengths, so they can differ from the map labels when the outline is not square to the street. The panel note explains this, except on a rectangle already aligned with the street, where the extents match the side lengths.
2. Rationalise freehand on close. When a freehand stroke ends, near-parallel edges are straightened, corners close to a right angle are squared (including L and T corners, which keep their vertex count), and a four-vertex near-rectangle becomes an exact rectangle. The snap is rejected, and the original outline is kept, if the result would self-intersect, move a vertex too far, change the area too much, collapse an edge, or flip winding. Polylines are squared too since 25 Dec 2026 (see Rigid shapes). The tolerances are working guesses, not planning figures.
3. Snap and undo. When a snap changed the outline, the panel shows "Snapped to rectangle" or "Squared up" with an Undo snap control. Undo restores the unsimplified-then-simplified outline and keeps suggestions and any confirmed mass. Redraw, cancel and changing parcel drop the snap with the outline; editing storeys and the other suggestion fields keeps it. Dims, boundary distance, trim and the mass footprint follow the current outline, snapped or restored.
4. Limits. Rationalise only squares and straightens; it never invents corners or removes them. A stroke whose corners are further than the tolerances from square is left alone. Curved or very irregular outlines are not snapped. Slice 4 (Rhino export) stays parked.

## Draft A, part 1 (Kelvin's feedback, t793u)
Kelvin tried the PR #7 preview: colour was unclear (heavy opaque brown in the pitched view), the mass should read as blocks, he wants to push and pull edges (built in Draft B, below), and polyline drawing should snap perpendicular to the site boundary.
1. Colours, label layer order and the per-storey mass were revised after review (see the polish section below). Idle parcels draw nothing, because stacked strata lots compounded into a heavy orange. The mass is drawn as storey blocks.
2. Perpendicular and parallel snap while drawing a polyline. The segment from the last vertex toward the cursor snaps to parallel or perpendicular to the nearest parcel boundary edge when it is close enough to those angles. Length still follows the cursor. Alt disables the snap. The first vertex has no snap; closing the outline still works; freehand is untouched. While locked, a guide runs along the reference edge and a mark beside the cursor says "perpendicular" or "parallel". The live Segment row in the panel uses the snapped cursor.
3. Limits. Only the nearest boundary edge is the reference, so on an irregular parcel the snap can follow a different edge than the one you mean. The snap is not re-evaluated when Alt is pressed or released without moving the mouse. A snapped angle is square to Vicmap data (about 0.1–25 m accuracy), not to the survey. Slice 4 stays parked.

### Draft A, part 1 polish (Designbot review of the part 1 shots)
1. After Confirm, the sketch outline, casing and edge labels sit beneath the mass so the mass hides them. During drawing there is no mass, so the sketch shows on the parcel as before.
2. After Confirm: no sketch fill, no white casing at the base of the mass, and a single 2px outline. While drawing, that outline is `#C62828`.
3. Collapsed notes. Once a building type is chosen, one "details" / "less" link (in the building type row, beside "change") hides the "Codes only…" note, the dims note, the Suggestions starting-guesses line, the GFA disclaimer and the trimmed-mass caveat. Default collapsed. Before a type is chosen the notes show and there is no link.
4. Compact mass row. After Confirm, Footprint, Height and GFA sit in one three-column row. Untrimmed area stays in the pre-confirm footprint list when Trim is on.
5. Snap guide and mark. The guide is purple (`#6D28D9`). The mark is a pill over the map that reads "perpendicular" or "parallel". Purple stays reserved for snap cues.
6. Nits. The live preview stroke is the same red as the drawing outline, dashed, over a white casing. Edge labels use a regular (not italic) face. Mass storey tones are `#D5D9DE` and `#BCC3CB`. Close outline: enabled `#1A73E8` on white; disabled a light grey with muted text. Undo, Cancel sketch and Confirm are unchanged.

### Rhino navigation
Kelvin (t795u) wants Rhino-style perspective navigation.
- Mapping: right-drag orbits; Shift + right-drag pans; Ctrl + right-drag zooms (Ctrl wins over Shift). Alt and Cmd are ignored, so Alt + right-drag still orbits (Alt is the sketch snap modifier). Left-drag still pans when not drawing. Scroll still zooms at the cursor.
- Pressing Shift or Ctrl after starting a right-drag switches mode without a jump (Kelvin, t802u). Releasing the modifier switches back the same way.
- Orbit is around the ground point under the cursor when the drag started, held fixed on screen. Zoom also keeps that pivot. Pan follows the cursor. Pitch stays within the map's min and max (max 70).
- The context menu is suppressed on the map only, not on the panel, search or footer. The sketch ignores the right button, so a right-drag cannot add a vertex, start a stroke or finish one.
- Hint in the credit footer: "Navigation: Rhino", with the mapping in its title: "Right-drag orbit · Shift-pan · Ctrl-zoom · scroll zooms at the cursor." No tooltip on touch.
- Limits: no custom trackpad handling (MapLibre defaults). Touch is covered under iPad slice 1. Ctrl on macOS is Control, not Command; Control-click is also a context-menu click there, which is suppressed on the map. A pivot aimed at the sky at a very high pitch can fall back to the centre.

## Draft B: push/pull edges (merged to main 5 Dec 2026, PR #8, live at https://kchaisor.github.io/parti/)
Kelvin (3 Dec 2026, t793u): "allow me to select edges to push and pull". Approved defaults below. Ground edges only.
1. Behaviour. After Confirm the user can drag a ground edge of the footprint in or out. In the default (parallel) mode the edge moves parallel to itself; its two neighbouring edges stretch or shrink to meet it; every other vertex stays fixed, so the opposite edge of a rectangle is untouched. Storeys and floor-to-floor stay as typed. Footprint, GFA, edge length labels, boundary distance and the per-storey mass all follow the drag live. Trim to boundary still applies.
2. Hard clamp to the parcel. An outward pull stops at the largest offset whose outline is still strictly inside the selected parcel, and lands a little inside the boundary (2 cm) so the panel keeps reading inside. Holes in the parcel are ignored by the clamp. If the confirmed outline is already outside, or closer than that clearance, outward pulls hold still and inward still works. Inward pulls are never boundary-clamped. Pulls also stop at the setbacks, see Drag limits.
3. Min-size clamp. A pull never returns an inverted, self-intersecting or collapsed outline: winding is kept, every edge and the area stay above a small minimum, and the moved edge keeps its direction. A request that would break that is held at the largest valid offset. An edge whose neighbours run almost parallel to it cannot be pulled this way.
4. Interaction. After Confirm, hover over an edge shows a resize cursor and a highlight (the cursor shows the direction the edge will move). Dragging the mid handle or the edge body starts a parallel pull; the map's usual left-drag pan is off for the gesture and the cursor is grabbing. A left click with no movement just selects the edge. Escape or window blur cancels and restores the start outline; Escape with no pull deselects. Right-drag stays with Rhino navigation. Shift+left box-zoom and Ctrl+left stay as they are. No network, no timers.
5. Visuals. Each colour has one meaning. Hover is a translucent blue; selected is a solid blue over a white casing; clamped (at the boundary or at min-size) is red over the same casing. Purple stays reserved for snap cues. A small white circle with a blue border sits at the midpoint of the selected edge. During a parallel pull a blue pill shows the signed delta in metres (always a sign, one decimal). When the pull is at the parcel boundary, a red "At boundary" pill is shown instead, just inside the footprint; a min-size clamp keeps the red highlight but shows no boundary pill. Edge labels update live and hide when the edge is short; a label that would sit on or outside the parcel flips inside. After Confirm the footprint outline is a single muted grey (`#5B6573`) on every edge; blue appears only as a highlight. While drawing, the outline stays `#C62828`.
6. Plan view. When the camera is looking straight down, the mass is shown as a flat opaque fill of the exact footprint (top storey tone) so a perspective extrusion cannot draw a grey rim outside the true ring. When pitched, the 3D mass shows again. Storey blocks abut with no gap (a gap showed as bright white lines at pitch); tones still alternate `#D5D9DE` / `#BCC3CB`.
7. Panel. Building type is a caption row with "change" and "details" on the right, and the value on the next line. Under the Along street, Depth from street and To boundary rows a muted line reads "Measured along the street edge"; edge labels stay edge lengths, so the panel and labels can differ on a rotated mass.
8. Corner and hinge edits (added scope on Draft B, approved by Kelvin). After Confirm there are three ground-plane edits:
   - Corner: a square handle at a vertex moves only that corner, freely in 2D. The two adjacent edges follow; every other vertex stays fixed. Not snapped to a direction. Cursor: move. No numeric pill; edge labels still update live.
   - Parallel edge (unchanged): the midpoint handle or a drag on the edge body slides the whole edge parallel to itself.
   - Hinge: dragging near either end of an edge (not the corner handle) pivots that edge about its opposite end, so the edge can go off-parallel. Cursor: crosshair. During a hinge only: a blue pivot dot on the fixed end, a dashed arc from the start angle to the current one, and an angle pill in whole degrees (counter-clockwise from above is positive).
   - Hit priority: corner first, then the end zone, then the mid body. The mid body of a reasonably long edge stays reachable; a very short edge has no parallel body (corner or hinge only). A known weak spot: on a short on-screen edge the hinge zone is hard to reach.
   - All three are hard-clamped to the parcel with the same 2 cm clearance as the parallel pull, and with the same min-size rules (no invert, no collapse, no self-intersection). If the start outline is already outside, the move holds still. Setbacks stop all three, see Drag limits.
   - One number per mode: metres for a parallel slide, degrees for a hinge, none for a corner. When at the boundary, only the "At boundary" pill shows, inside the site, never together with the delta or angle.
   - After Confirm every corner has a square; only the active corners are at full opacity, the others are dim until hovered.
   - The neighbouring lot does not light up mid-drag (parcel hover is locked for the gesture).
9. Limits. Ground edges only: no top-face or height pull, no chamfer, no chamfer stroke (C stays out of scope). No undo beyond Escape during a pull and Redraw. Holes in the parcel are ignored by the clamp. An edge hidden behind the mass can still be picked. At a very steep pitch near the horizon a small mouse move is a large ground move. A pull on an edge whose neighbours are nearly parallel to it is refused. A corner or hinge edit can leave unequal, non-orthogonal edges; nothing re-snaps them, and Undo snap is cleared after a real move.

## iPad (web app, Pencil first)
Kelvin (25 Dec 2026) wants Parti usable on iPad, with interaction like Planimetric (planimetric.app), but higher-level design and more editability. Kelvin chose a web app, Pencil first, over an App Store or native app.

### iPad slice 1: Pencil and touch input (merged to main 25 Dec 2026, PR #12, squash b461e26)
1. The Pencil draws and edits; fingers move the map. One finger pans, two fingers zoom, turn and tilt (MapLibre defaults).
2. Freehand: draw with the Pencil, or one finger if no Pencil has been used. A second finger cancels the stroke and moves the map.
3. Polyline: tap corners. With the Pencil, dragging draws the edge live with its length and snap guide, and lifting places the corner. Tapping the first corner closes the outline.
4. After Confirm, edges, corners and hinges pull by Pencil or finger, with the same clamps as the mouse. Targets are 44 px across, and handles are drawn bigger where touch is the main pointer. Corner targets shrink on short edges so the edge stays reachable.
5. Palm: once a Pencil has been used, fingers no longer draw or edit. A palm that lands during a Pencil stroke, or stays down after it, is ignored. A "Pencil only" checkbox then shows in the panel, to let fingers draw again.
6. Mouse and Rhino navigation are unchanged.
7. Limits. Tested with simulated touch and Pencil in Chromium only, not yet on a real iPad. Pencil squeeze, double-tap and pressure are not used. There is no way to switch the snap off by touch (Alt on desktop). The panel layout is not adapted to iPad yet.

### Loop to building (merged to main 25 Dec 2026, PR #13, squash 00350ba)
Kelvin (25 Dec 2026): "refine the whole editing like drawing a rough loop and the whole building appearing like the example ... Make sure it best represents the 3d sketch".
1. Freehand is the mode that opens. Lifting the pen, finger or mouse makes the building at once; it rises out of the ground in about a third of a second (not with reduced motion). Closing a polyline does the same. There is no Confirm button. Where older sections say "after Confirm", read "once the building is made".
2. The loop is cleaned up in screen pixels, not metres, because a wobble of a few pixels in the tilted view can be metres on the ground. Overshoots and small gaps at the ends are closed, hand-rounded corners become one sharp corner, and each wall is the best-fit line through what was drawn. Near-square shapes are then made rigid (see Rigid shapes); clearly angled walls stay.
3. A loop drawn as a curve stays a curve, as short straight walls (about 10 to 24), and is never squared.
4. Undo and Redo sit at the bottom of the map (Ctrl or Cmd + Z, with Shift to redo). They cover drawing, Redraw, pulls, storeys, floor height, trim and snap. A run of storey changes is one step. History is dropped on a new parcel and on reload.
5. A small toolbar beside the building has storeys up and down, and Redraw. It hides during a pull.
6. Limits. A small notch or a chamfer about the size of a hand-rounded corner is read as a plain corner. Editing a curve moves one short wall at a time.

### 3D sketch (merged to main 25 Dec 2026, PR #14, squash 64b4722; replaces Draft B2, the 3D box sketch)
Kelvin (25 Dec 2026): "How bout a proper 3d sketch of a l shape building not just a plan sketch".
1. "3D sketch" is a third drawing mode. Draw the building in the tilted view: roof lines, upright edges and the walls at the ground, in any order. Strokes stay on screen. Freehand is still the mode that opens.
2. When the pen rests, Parti reads the lines and shows the building under them. The panel says what it read: a height, a flat outline, or that it can't read the lines yet. Nothing is built until Build is pressed.
3. How it reads: the camera is known, so closed shapes in the strokes are tried as roof and as base over a range of heights, and the building whose edges best match the strokes wins. No AI, no network. Hidden back edges and missing ground lines are allowed.
4. The drawn height becomes whole storeys near 3 m, with the floor height set to match. A flat outline has no height, so Parti says so and uses the usual default.
5. The view holds still while strokes are on screen, because they only make sense from that angle. Undo and redo work a stroke at a time. Undo after Build or Cancel brings the strokes and their view back.
6. Limits. One footprint, one height, a flat roof: no pitched roofs or step-backs. Wings of different heights come from splitting, below. An upright edge is needed for height. Views from straight above cannot show height. Tested with simulated strokes only, not on a real iPad.

### Rigid shapes (merged to main, PR #18, squash 61bc400)
Kelvin (25 Dec 2026): "make the sketches conform to a rigid geometry so if i draw something that looks almost like a block it should be a rectangular block, or a L shape building it should be a rigid L shape building".
1. In all three drawing modes, a sketch close to a block becomes a true rectangle, and one close to an L, T or U becomes that shape with every corner square. The simplest shape that stays close to the drawing wins, so a small extra wall at a corner goes.
2. Undo snap brings back the drawn outline.
3. Kept as drawn: curves, and walls clearly meant to be angled (from about 25 to 30 degrees). A lean of about 10 degrees is squared.
4. 3D sketches square more readily, because the tilt exaggerates the wobble of a hand-drawn line. The square building is then fitted back onto the strokes. A cut corner is usually squared off, and so are some walls leaning 30 degrees. Draw those with freehand or polyline.
5. Polyline corners are placed on purpose, so squaring moves them but never removes one.
6. The tolerances in `src/lib/sketch/rigid.ts` are working guesses. Tested with simulated strokes and a trace of Kelvin's screenshot, not on a real iPad.

### In line with the site (merged to main 26 Dec 2026, PR #26)
Kelvin (26 Dec 2026): "when doing free hand drawing the blocks should try to be perpendicular to the site".
1. A building drawn by hand, in freehand or 3D sketch, turns about its middle so its walls run along and square to the site boundary. Its size and shape stay as drawn.
2. On a lot with several boundary directions it takes the nearest one. Directions within 6 degrees count as one, set by the longest boundary, and boundaries that make up less than 15 percent of the outline are ignored.
3. Kept as drawn: curves, and buildings turned about 25 degrees or more from every boundary.
4. If turning would push it over the boundary or into the next building, it moves back by up to 3 m. If there is no room, it stays turned where it is.
5. The panel says "in line with the site". Undo snap brings back the drawn outline.
6. Polylines are unchanged: they already snap to the boundary while drawing. Buildings already on a lot don't turn; Move lines them up when turned to within 4 degrees.
7. The figures are working guesses. Tested with simulated strokes and a trace of Kelvin's screenshot, not on a real iPad.

### Split into blocks (merged to main 25 Dec 2026, PR #15, squash 92efc24)
Kelvin (25 Dec 2026): "allow me to split the blocks up once's it's draw so I can have multiple heights in the same floor plan. Like the l shape plan split into 3 blocks can have different heights".
1. Split, in the toolbar beside the building, turns on a cutting line. Draw across the building where it shows on screen; the cut appears as you draw and is made on lift. It turns to run along or square to the walls when within 12 degrees, and lands on an inner corner when close.
2. "At corners" extends the walls at every inner corner in one tap: an L becomes three blocks, a U five.
3. Tap a block, on the building or in the panel, then + and - change its storeys. With no block picked they change all blocks together. All blocks share the same floor heights (see Different floors).
4. Footprint and GFA add up per block; the panel shows the tallest height. Trim applies to each block.
5. Walls can still be pulled. The blocks beside them change shape and keep their heights. A wall pulled past a cut drops that block, and pulling it back restores it.
6. Join all makes it one block again, at the tallest height. Cuts, heights and joining can all be undone.
7. How it is stored: the outline, plus a tree of cut lines with storeys at the ends (`split` in the sketch state). `blocksOf` in `src/lib/sketch/blocks.ts` turns that into block outlines.
8. Fixed alongside: panning or zooming while lots loaded could leave them stored but never drawn, with "parcels loaded" showing and nothing to pick.
9. Limits. Straight cuts right across a block only. A cut can't be dragged once made. Blocks all start at the ground. Upper floors can step back: see Different floors.

### Auto split (merged to main 26 Dec 2026, PR #27)
Kelvin (26 Dec 2026): "can the blocks auto split to the most optimized sizes instead of me doing it manually?"
1. A new apartment building is split into blocks by itself, just after it rises. Undo or Join all makes it one block again. "Auto", in the Split tool, does it again after a change, in place of the cuts there now.
2. "Most optimized" is read as: the cuts that keep the most floor in homes when each block stands on its own, with a lift and no more stairs than its height calls for (one, or two once its top floor is more than 25 m up). Any block can then go up or down on its own.
3. It cuts at inner corners first, then along each straight run, in steps of half a metre. With one stair, blocks mostly come out 10 to 30 m long, up to 40 m where they are shallow.
4. A building that one stair already serves stays whole, as does one where no cut helps. Auto then says so.
5. Apartments no longer run across a cut, whether Parti or the person made it, so every block holds whole apartments. Saved designs with cuts are laid out again this way, so their figures can change a little.
6. Heights and uses stay where they were when Auto changes the cuts.
7. How it works: `src/lib/sketch/autoSplit.ts` lays out plain rectangles with the same planner the apartments use and picks the best set of cuts. No AI, no network.
8. Limits. Apartment buildings only, with near-square walls or straight wings that meet at an angle. It sizes blocks at the tallest height, and does not run again by itself after a pull or a storey change. Each block is judged as if it had windows on all sides, but at equal heights the walls between blocks have none. Splitting can cost some apartment area: up to 3% of the floor on the shapes tried. Not tried on a real iPad.

### Several buildings on one lot (merged to main 26 Dec 2026, PR #24)
Kelvin (26 Dec 2026) said "Do all 6" to a list whose fifth item was several buildings on one lot: copy, rotate and space them.
1. "Copy" puts a copy in the nearest free spot on the lot, 9 m away, or 6 or 3 m when that is all there is room for. "Draw another" starts a new outline beside the ones already there. Each building keeps its own type, storeys, blocks, entrances, floor heights, step-backs, uses and apartment layout. They all move and turn with it: a step-back on one wall stays on that wall.
2. "Move", in the toolbar beside the building, lets any building be dragged. The round handle turns it, in whole degrees, lining up with a boundary or another building when within 4 degrees. Two buttons turn it by 15 degrees.
3. A dragged building stops at the boundary and at other buildings, and slides along them. A pulled wall also stops at the next building. One drawn outside the lot or over another building moves freely, so it can be brought back; the panel says when two overlap.
4. The clear distance to the nearest building shows on the map while moving, and can be typed in the panel. With three or more in a row, "Space evenly" makes the gaps equal and leaves the two end buildings where they are.
5. Tap a building, on the map or in the list, to work on it. The list shows each one's storeys and footprint, whether it misses a housing standard, and totals for footprint, GFA and apartments.
6. Site coverage, Fit, the shadow and the tree and easement warnings count every building. For 4 to 6 storeys, Clause 57 asks for 9 m between buildings where a main window or balcony looks across, so a smaller gap says "Check by hand". The other codes give no figure, so there the 9 m copy distance is Parti's guess.
7. How it is stored: the sketch state is still the building being worked on. The rest are `others`, and `slot` is its place among them. `buildingsOf` in `src/lib/sketch/state.ts` lists them all.
8. Limits. One building is edited at a time. Each is checked at its own height, and shadows fall on the other buildings (see Shadows and Compare on slopes). Tested with a mouse and a simulated Pencil, not on a real iPad.

### Sun and shadow (merged to main 26 Dec 2026, PR #17)
Kelvin (25 Dec 2026) picked this first from the design tools list (https://claude.ai/artifact/J2oTuRKcBEeeS2WLz5r4TW).
1. "Sun and shadow", at the top right once there is a building, opens a card with 22 September or 21 June and a time slider from 7 am to 6 pm. The building's shadow is drawn on the ground and follows the slider, pulls, splits and storey changes. On shaped ground it follows the slope (see Shadows and Compare on slopes).
2. The card lists the lots the shadow falls on between 9 am and 3 pm, longest first: which side of the site, for how long, and the largest share of the lot shaded at once. Tapping a row outlines that lot.
3. How it works: the sun's position is calculated, and the shadow is exact geometry for each block's height. The list samples every quarter hour. Lots come from parcels already loaded, with no network call. Lots stacked on the same land are counted once. If the shadow reaches ground whose lots have not loaded, the card says so.
4. Both days are outside daylight saving, so times are Victorian standard time.
5. Limits. A guide, not a planning check: no pass or fail, and a lot is not the same as its private open space. Where the ground has no contours it is taken as level. Only the buildings drawn in Parti, with no fences, trees or neighbouring buildings. Nothing is shown when the sun is below 5 degrees. A road held as a parcel would be listed as a lot.

### Next iPad slices (proposed, not built)
2. iPad layout: folding panel, one-tap Plan / Axo / 3D. 3. Save (done, see Save and compare options). 4. More editability: roof drag for height, upper-storey step-backs. 5. Draft C.

## Housing standards (merged to main 25 Dec 2026, PR #16, squash be91737)
Kelvin (25 Dec 2026): "when I draw the houses or multires it will conform to the best plan/volume size at least the minimum requirements ... we would use this as a standard in the app". Research, with sources: https://claude.ai/artifact/G3cfrtewnGuiF5vbN1RX7e
1. Three building types: Multi-storey apartment, Townhouses, House. Each starts at a guessed number of storeys (4, 2, 2).
2. Parti picks the code from type, storeys, zone and lot size: Clause 54 or Building Regulations Part 5 (house), 55 (up to 3 storeys), 57 (4 to 6), 58, the BADS standards (7 or more, or commercial-type zones).
3. A "Housing standards" box replaces the Clause 55/57 flag. It checks height, street setback, side and rear setbacks, site coverage and floor plate depth, live. Each says Meets, Misses or Check by hand, with a link to the clause.
4. "Check by hand" is used whenever Parti can't know: neighbours' front walls, a height that depends on the zone's schedule, sloping land, which side of a corner lot is the front, or more than one zone.
5. The figures are statewide, as of VC330 (15 Dec 2026). They changed several times in 2026, so recheck them.
6. Limits. Not checked: overshadowing, overlooking, garden area, tree canopy, open space, boundary wall average height. Which boundaries are streets comes from Site conditions, below. With Trim on, an outline over the boundary gets no setback check.
7. Each block is checked at its own height. The floor plate is measured on the whole outline, because walls between blocks are inside it.

### Drag limits (merged to main 30 Dec 2026, PR #39)
Kelvin (29 Dec 2026): "when i drag to expand the building it should only drag out to the offset limitations that the suburb or area has according to planning limitations".
1. A wall, corner or swung wall dragged outward stops at the setback the housing standards ask for there, for the code, zone and height of each block. A red pill names it ("4.5 m setback"). Dragging in is never limited.
2. Clause 57 (4 to 6 storeys): 4.5 m from the street, 3 m from any street on a corner lot, 4.5 m from the sides and rear, and 6 or 12 m from a south boundary. Parti can't tell which street is the front on a corner, so the panel still says the front needs 4.5 m.
3. Houses and buildings up to 3 storeys: the side and rear figures, whichever of the code's rules is easier. A wall up to 3.6 m high may go onto the boundary, for the length allowed.
4. A wall already past a setback stays where it is and can only come in. Fit moves it.
5. Limits. These stop only at the boundary, as before: the street side of houses and buildings up to 3 storeys (it follows the neighbours' front walls, which Parti doesn't measure), 7 or more storeys and commercial-type zones (no figure), lots in two zones, and any lot while its zone is loading. Moving a whole building, adding storeys and site coverage don't stop at a limit; the checks report them. A council's zone schedule can set other setbacks, and Parti doesn't read it.
6. How it works: `src/lib/sketch/pullLimits.ts`.

### Fit to standard
Kelvin (25 Dec 2026) chose "Show it, with one-tap Fit": nothing is reshaped until Fit is pressed.
1. The box shows a "Fit to standard" button when something misses, with what it would change ("4 to 3 storeys, footprint 320 m² to 245 m²"). One undo takes it back.
2. Fit only ever makes the building smaller. It lowers blocks over the height limit, slides back the walls that are too close (each stays parallel to where it was drawn), then pulls the rear wall in if the building covers too much. Where a code gives two setback options it keeps the one with more floor area.
3. If the walls can't come in far enough, it gives up a storey at a time. A tall block set behind a low one is lowered, because the outline can't move it. Steps and curves are sliced straight along the setback.
4. It also brings an outline that crosses the boundary back inside, unless Trim is on.
5. It clears what misses and leaves "Check by hand" items alone. The result is checked again before it is offered, and Parti says so when nothing usable (3.3 m deep or more) would be left.
6. Limits. It never moves a building sideways or makes it bigger to fill the allowance. It can't bring an outline back inside a lot with an inward corner. A block that lies wholly inside a setback is removed.

## Apartments in the massing (merged to main 26 Dec 2026, PR #19, squash f59c818)
Kelvin (25 Dec 2026): "I want the massing to be properly broken up so that each apartment has a proper usable foot print. Show if it's double loaded or single loaded with lift core and fire stairs", and "Make sure the data is shown on the side bar".
1. Every Multi-storey apartment building is broken into apartments as soon as it is made, on every floor. The building itself is never reshaped. "Show in building" turns the drawing off.
2. Each wing gets a corridor. From 12.5 m deep it is double loaded (homes both sides), from 7 m single loaded, below that Parti says it is too narrow. All the corridors join up: see Smarter floor plans.
3. A home is only placed where its living room and every bedroom can have a window: 3.5 m of outside wall for a studio, 6.7 m for 1 bedroom, 10.2 m for 2, 13.4 m for 3. Those come from the room widths in Clauses 55.03, 57.03 and 58.07 plus 0.2 m walls.
4. Homes stop 11 m from the window: a 9 m open-plan room plus an entry and bathroom, or up to 12.5 m with a longer entry hall. Floor beyond that is storage and services when it is big enough, drawn lilac. Anything else is grey and listed as left over.
5. Fire stairs go in until every front door is within 6 m of one, or of a point with a choice of two, with stairs 9 to 45 m apart. Two stairs on every floor once the top floor is more than 25 m up. These are NCC 2022 Volume One D2D3, D2D5 and D2D6. The longer sprinklered distances are not used, so a real scheme may need fewer stairs.
6. Lifts and stairs run straight down through lower blocks. Where blocks have different heights, each range of floors has its own plan.
7. The side bar shows apartments, net area, net to gross, lifts, stairs, the mix with sizes, and for each range of floors the loading, depth, leftover floor and a table of every apartment, numbered as on the building. "Showing floor" lifts floors off to look inside.
8. Parti's own guesses, in `src/lib/sketch/apartmentRules.ts`: smallest homes 37, 50, 70 and 90 m² (Victoria sets none), corridor 1.5 m, stair 2.8 × 5.5 m, lift 2.5 × 2.6 m, and the number of lifts.
9. Limits. Walls must be within about 12 degrees of square; curves and angled walls get a message. An outline cut by Trim is not laid out. No parking, balconies or rooms. The plan waits while a wall is being pulled. The NCC text was read from search excerpts because its site is blocked here: check it before relying on it.

### Smarter floor plans (merged to main 30 Dec 2026, PR #40)
Kelvin (29 Dec 2026): "the planning logic is a bit iffy. please lets get this down tight and with a much smarter planning logic. I wan't no mistakes", on a screenshot of an L-shaped building with grey areas, homes with no corridor and repeated numbers. Read as the apartment layout, not planning rules.
1. The corridors are planned for the whole floor at once. Parti compares several joined-up networks and keeps the one that wastes least. Upper floors use the part of the same network that is inside them, so corridors stack.
2. From 20 m deep a wing can have a pair of corridors, with homes on the outside and lifts, stairs and storage in the dark middle.
3. Every home has its own door on a corridor that reaches a lift and a stair. A corridor no lift reaches is dropped.
4. Homes may wrap round a stair if they keep 3 m of corridor wall. Stairs avoid good corners, and never leave a thin strip at an end wall if there is another way.
5. Every home, shop, office and townhouse on a floor has one number, the same in the side bar and on the building.
6. How it is checked: `faultsOf` in `src/lib/sketch/testAudit.ts` looks for homes with no door, lift, window or proper size, stairs off the corridor, long escape walks and floor counted twice or missed. The tests run it over fixed and random buildings.
7. Guesses: 12.5 m deepest home, 20 m for a pair, 3 m of corridor wall for a wrapped home.
8. Limits. A wing about 30 m deep keeps a dark middle that only suits storage: a courtyard or a notch fixes it (see Courtyards and notches). A small raised block may be too small for its own stairs, so its floor is left over or Parti warns. Not tried on a real iPad.
9. How it works: `network.ts` (corridors), `stairs.ts`, `rows.ts` (homes) and `apartments.ts` (picks the best), all in `src/lib/sketch/`.

### Lift cores and cross ventilation (merged to main 30 Dec 2026, PR #43, squash 84fa4df)
Kelvin (30 Dec 2026) asked for research on exemplar planning, then chose "Merge PR 40, then build" for its first two findings: https://claude.ai/artifact/Gbzo1bF8BuibJWSMF7vvny
1. A floor gets another lift core when more than 9 homes would share one, aiming for about 8. That is the most the NSW Apartment Design Guide allows (4F-1). It is a guide only: Victoria sets no number. Lifts are shared out between the cores before any are added.
2. Parti gives some shapes one lift core all the same, when a second would cost too much floor or a front door its stair.
3. "Air from 2 sides" in the side bar and in Compare is the share of apartments with outside walls facing two ways, 5 to 18 m apart. Under 40%, the share in Clauses 57.03-9 and 58.07-4, the side bar says so and what would help. It reads the plan's shape only, so it is not a compliance check: window sizes are not known.
4. Layouts that waste good corners score worse, but the outline sets how many corners there are. Parti does not change the outline to reach 40%, but can suggest a courtyard or notch.
5. An extra lift can be removed under Corridors and stairs. The last one can't.
6. The same building gets the same plan in every browser. Walls are put on a 1 cm grid while planning. Before this, rounding far below a millimetre could move a plan between 75% and 80% net. Moving a wall a few centimetres can still change the layout, by a percent or two on the building tested.
7. Not built from the same research: larger homes on corners, daylight to the lift lobby, open walkways. Suggesting a courtyard or notch came later (see Courtyards and notches).

### Homes around stairs (merged to main 30 Dec 2026, PR #44, squash 99061ac)
Kelvin (30 Dec 2026) sent https://www.instagram.com/reel/DhlrOy-hVJO/, a Hektar demo, for cues, and picked "Both, layout first": this layout, then drawing a building from a centre line.
1. "How homes are reached" in the side bar switches a building between "Off a corridor" (the default) and "Around stairs". It is saved with the building and can be undone.
2. Around stairs, there is no corridor. Each fire stair and lift opens onto a small landing with 3 or 4 homes: one at each end running from front to back, and one or two across from the stair. Every block has its own stairs, so homes never cross a cut.
3. Wings must be 12.5 to 18 m deep: a stair, a landing and a home across it, up to as far as Victoria counts air crossing. Each wing must be about 12 m long or more. Parti says so when a building doesn't fit, and never changes the outline or goes back to a corridor by itself.
4. Each stair has its own way in on the ground floor, beside the stair when there is room. Otherwise it goes through a home, and what is left joins the homes next to it. Switching layout puts the entrances back to Parti's pick.
5. A home running front to back must fit whole rooms on each side: a living room or bedroom can't be shared between two walls.
6. One stair a floor, so the top floor can be no more than 25 m up. Taller buildings need a corridor.
7. In tests on slim wings about two thirds of homes get air from two sides, against about 40% off a corridor, with more lifts and stairs. Net floor area was about the same or up to 6 points better. It gives fewer, bigger homes: a 14 m deep L of 5 storeys went from 80 to 59.
8. Mix, smallest sizes, shops and offices, and Auto split all work with it. Not yet: Arrange, locked homes, townhouses, step-backs, angled or curved walls. Not tried on a real iPad.

### Draw a line, get a building (merged to main 30 Dec 2026, PR #45, squash bd440f0)
The second half of Kelvin's pick of 30 Dec 2026, from the same reel.
1. Line is a drawing mode beside Polyline, Freehand and 3D sketch. Tap or click along the middle of the building and it shows at full width as you go. The width starts at 14 m, can be 5 to 40 m, and can be changed at any time while drawing.
2. Each leg snaps square to the leg before it, or to the nearest boundary. Hold Alt to draw at any angle.
3. Tap the last point again, press Enter or press Build to finish. Undo and Backspace take back the last point. With the Pencil, dragging draws the next leg live.
4. Parti won't build a line that makes the building run into itself, or that bends back by more than 120 degrees, and says so.
5. The result is an ordinary outline: walls pull, blocks split and apartments lay out as usual. It starts with homes off a corridor. "Around stairs" is one tap away.
6. Limits. The width can't be changed as one number after building, only by pulling walls. A line can't close into a full ring round a courtyard, but a wide building can have a courtyard cut into it, and a U or a C works. Not tried on a real iPad.

### Plans on angled wings (merged to main 30 Dec 2026, PR #49)
Kelvin (30 Dec 2026): "why can't i see any floor plans or block splits. i used the line tool to draw this", with a zigzag whose short middle wing turned about 66 degrees. Any wall more than 12 degrees off square used to stop the plans and Auto split for the whole building. Kelvin picked "Lay out plans on angled wings".
1. Straight wings can meet at any angle up to about 120 degrees. Each wing gets homes, a corridor, stairs and lifts square to its own walls. The outline is never changed.
2. The wall between homes at a bend runs from the inner corner to the outer corner. No home, stair or lobby crosses it. The corridor turns there.
3. Auto split cuts along the bends as well as at square corners, and a cut drawn by hand near a bend lands on it.
4. It works with raised blocks, Arrange, rotated cores, locked homes, moved walls, entrances, home widths, and walls or corners that have been pulled.
5. How it works: `src/lib/sketch/bends.ts` finds the bends. `unfold.ts` swings the wings out straight, the usual planner lays out the straight building, and the result is folded back. Floor lost on the inside of a bend and gained on the outside is counted.
6. When a corner is dragged and tilts a wall by less than 12 degrees, the wing is planned square and its outer walls then meet the tilted wall.
7. Limits. Curved walls and walls that slant within a wing are still refused, and the side bar says so. Around stairs is not available on angled wings yet. A courtyard or notch must be square to the wing it is in. After a corner is dragged on a building that is also split, up to about 0.5% of a floor can go unaccounted for beside the bend, and the wall between homes there can sit up to about 1 m off the line between blocks. Roofs treat the building as before. Not tried on a real iPad.

### Courtyards and notches (merged to main 30 Dec 2026, PR #46, squash d927afd)
Kelvin (30 Dec 2026) picked "Courtyards and notches" as the next thing to build: cut openings into deep buildings to bring in light and air, for some floor area.
1. Courtyard, beside the building, starts it. Drag a box on the roof, or tap for 9 x 9 m. Inside the building it is a courtyard. Within 2 m of a wall it runs out through that wall and is a notch.
2. Drag an opening to move it, or type its size in the side bar under Courtyards and notches. Remove is in both places. Every step can be undone. Up to 12 openings a building, each side 3 m or more.
3. An opening goes through every floor. Homes, corridors, stairs, roofs, step-backs, GFA, footprint, site coverage, shadows, Fit, saved options and Compare all count it. A notch stays open when its wall is pulled.
4. Suggest one tries up to 48 places, lays the apartments out round each, looks again near the best, and shows up to two: most floor area in homes, and most homes with air from two sides (40% first, then floor area). Each shows figures before and after. Nothing is cut until Add it. It says so when no opening would clearly help. It runs off the page's main thread, so the map stays smooth.
5. On the L-shaped building that prompted this (66 m long, 5 storeys), one 9 x 9 m courtyard takes homes with air from two sides from 31% to 43%, or home floor area from 6,973 to 7,363 m², with 80 homes either way. GFA falls from 8,795 to 8,390 m².
6. Guesses: 9 m across, which Clause 57.02 asks between buildings of 4 to 6 storeys and Parti uses inside one. Narrower openings get a "check by hand" note. A suggestion must gain 1% of home floor or 5 points of air, and may cost up to 12% of home floor for air.
7. Limits. Openings are rectangles, square to the building's longest wall, and the same on every floor. Setbacks are measured to the full outline, so a notch does not count as extra setback. Auto split picks its cuts without looking at openings. "Around stairs" needs slim wings on every side of an opening. Suggest one took about 16 seconds in a test browser. On a phone the Courtyard button can sit behind the map credit: Draw one in the side bar does the same. Not tried on a real iPad.
8. How it works: `openings.ts` cuts the floors, `suggestOpenings.ts` and `openingWorker.ts` look for places, `openingOverlay.ts` draws the outlines.

### Widths on the plans (merged to main 30 Dec 2026, PR #47, squash 4518460)
Kelvin (30 Dec 2026): "i'd also like the floor plans to show width dimensions, make sure graphically they are not too imposing", on a screenshot of the plan drawn on a building.
1. Every home, shop, office and townhouse shows its width in metres, written small and grey along the inside of its outside wall. No dimension lines: the walls between homes mark the ends.
2. The width is read along the wing, on the longest straight piece of outside wall, to the middle of the walls between homes. At a corner it is the width along the home's own corridor. A home with only an end wall outside is measured on that.
3. Names come first. A name moves up to 10 px off the wall to let the width in, and never out of its home. If there is still no room the width is left out until you zoom in. It never shows without the name.
4. Only widths, not depths. They are not in the side bar.

### Entrances
Kelvin (25 Dec 2026): "it also needs abit of flexibility on where to locate entrances let's say I want the entrance to be the other way etc or it's open on both ends".
1. Parti starts with one entrance per separate corridor system, on the side that looks like the street (the boundary with no neighbouring parcel) and near a lift.
2. Drag the arrow on the ground to any wall, or use Flip, Open both ends, Add entrance and Remove in the side bar. All of it can be undone.
3. An entrance at the end of a corridor costs no floor. One through a side cuts a 2.4 m lobby (a guess) through the row of homes, clear of stairs and lifts, and the homes beside it are laid out again on that floor only. Two entrances dropped on the same spot become one.
4. Entrances are kept as points and snap to the nearest wall when the building changes shape.

### Ground floor use
Kelvin (25 Dec 2026): "add ability to add other building programs for ground floor like mixuse and townhouses".
Now one part of Different floors, below, which replaced the single choice for the whole ground floor.
1. Shops and townhouses open straight outside. The corridor stays behind them, linking the entrance to the lifts and stairs, which do not move. A lobby beside townhouses is two storeys high.
2. The side bar counts them apart from the apartments and says how many are on the street side.
3. Townhouses take the whole of the bottom two floors. They need 2 storeys in every block, 3 in the tallest, and no step-back at floor 2. Otherwise Parti says so and keeps apartments.
4. Guesses: shop frontage 5 m, 40 to about 100 m²; townhouse 40 or 55 m² a floor at least. Townhouse widths use the same Victorian room widths.
5. Limits. Parti does not check whether the zone allows a use. Housing standards checks are unchanged by it.

### Arranging the layout (merged to main 26 Dec 2026, PR #21, squash c249925)
Kelvin (26 Dec 2026): "Do all 6", to a list whose first two items were moving the core and corridor, and setting the apartment mix and sizes.
1. Arrange, beside the building, puts handles on every stair, lift core and corridor. The apartments rearrange as one is dragged. A core snaps to the nearest place it fits beside a corridor. A corridor snaps to a side of its wing, or anywhere that leaves 5.5 m for homes on both sides.
2. The side bar switches each wing between homes on both sides and homes on one named side. It also adds a stair where the walk to one is longest, removes stairs, and hands everything back to Parti.
3. Once a stair is moved, added or removed, all of them stay where they are. Parti never adds one by itself after that. It says when a front door is too far from a stair. The last lift can't be removed.
4. Mix: a wanted share for any of studio, 1, 2 and 3 bedrooms, and a smallest size for each. Empty boxes are left to Parti. Shares over 100% are scaled. Parti gets as close as the building allows without moving stairs or breaking the escape distances, and the side bar shows the real share next to the wanted one.
5. The window widths still apply whatever the size. Moves are kept as points on the map, so they survive a change of outline. All of it can be undone.

### Rotating stairs and lifts (merged to main 30 Dec 2026, PR #48)
Kelvin (30 Dec 2026): "it would be good if the cores can rotate, lets say i want the lift to be on the left side where the entry lobby is".
1. In Arrange, tap the handle of a stair or lift core to rotate it. Rotate in the side bar does the same. Dragging still moves it.
2. A core with lifts has four ways round: the lifts at either end, and the stair running away from the corridor or along it. The first tap puts the lifts at the other end. A fire stair on its own has two.
3. Doors always stay on the corridor, so a core never turns its back on it. Homes and shops rearrange round the new shape. Other cores, locked homes and the number of lifts stay as they are.
4. A way round that does not fit is skipped. When none fits, Parti says there is no room to rotate it there.
5. The way round is kept as a compass direction, so it holds when the core is dragged or the building is moved or turned. It is saved with the building and can be undone.
6. Limits. A core with its stair along the corridor is wider, so it can push a lobby beside it along. Every floor has the core the same way round. A core with its stair along the corridor goes back to the usual way if it is dragged where only that fits. Parti does not rotate cores by itself to suit a lobby. Not with homes around stairs. Not tried on a real iPad.

### Stairs drawn as stairs (merged to main 30 Dec 2026, PR #51)
Kelvin (30 Dec 2026), on a screenshot of a fire stair drawn as one long flight: "are these stairs?", then "yes please and make sure they make sense" to redrawing them the way a plan shows them.
1. Every stair is two flights side by side with a half landing at the far end and a landing at the door. The door opens off the corridor, at the lift end when the stair has been turned to run along the corridor.
2. The steps climb the real height of their floor, so a 4 m shop floor has more than a 3 m one. A 3 m floor has 16 risers of 187.5 mm and goings of 280 mm. Above about 4.5 m the stair goes round twice.
3. Limits used, from NCC 2022 Volume One, D3D14: risers 115 to 190 mm, goings at least 250 mm, twice the riser plus the going 550 to 700 mm, 2 to 18 risers in a flight. They were read from search excerpts because the NCC site is blocked here, and the 1 m clear width was not confirmed: check them before relying on them.
4. UP and DN arrows start at the landing on the floor being shown. The ground floor shows only the way up, cut off by a break line. The top floor still goes up, to the door onto the roof. A stair that stops under higher floors shows only the way down.
5. Floor behind a stair that is too shallow for a room is named Services.
6. Guesses: 0.2 m walls, 1.1 m flights with 0.2 m between them, landings at least 1.1 m deep, a 0.9 m door. The size of the stair core has not changed, so no layout moves.
7. Limits. In small or tilted views only every second, third or fourth tread is drawn, then the words, arrows and treads are left out, so count steps from close up. The way out at the bottom, handrails and refuge space are not drawn. A floor too low for proper steps shows only the walls and door. Not tried on a real iPad.
8. How it works: `stairSteps.ts` works out the steps and the drawing, `corePlan` in `rows.ts` says which end the door is.

### Single apartments (merged to main 26 Dec 2026, PR #25, squash 6741cd1)
Third item of the same "Do all 6" list.
1. While arranging, tap an apartment to pick it. Lock holds it as it is when anything else changes. Merge joins it with the one next door. The handles on its shared walls resize it and its neighbour.
2. A shared wall stops where either home would lose its door, its windows or its smallest size. Homes changed by hand are locked. Stairs are held too, so nothing else jumps.
3. A change applies on every floor where that home fits, because homes stack. Where a lobby, shop, office or townhouse is in the way, that floor is laid out around it.
4. Stairs dragged onto a locked home land beside it. If the building changes so much that a locked home fits nowhere, Parti lays that part out again and says so in the side bar.
5. Homes can only be merged along one side of a corridor, not across it or round a stair.

## Parking and shared space (merged to main 1 Jan 2027, PR #56)
Kelvin (1 Jan 2027) picked "Parking first": work out the car parking and shared open space a design needs from its number of apartments, to see whether the scheme fits the lot.
1. A "Parking and shared space" box follows the apartments in the side bar. It counts every building on the lot: apartments, townhouses on the lower floors, houses, shops and offices. Compare shows the same two figures for each option.
2. Car parking depends on the lot's category, 1 to 4, on the state's Car Parking Requirement Maps. No Vicmap layer has them (all its services were checked on 1 Jan 2027), so Parti shows what each category would need and the person picks the one they looked up in VicPlan. Parti never guesses it. The pick is kept with the lot on that device, and isn't part of undo.
3. Spaces for each home: category 1 at least 1.2, category 2 at least 1, categories 3 and 4 none needed and at most 2. Shops and offices have their own rates. The total is rounded down. Clause 52.06-5, as of VC277 (18 Dec 2025).
4. A Parking Overlay can set other rates. Parti warns when the lot has one, and doesn't read its schedule.
5. Shared open space, Clauses 57.03 and 58.03: 30 m² outdoors from 10 homes, and from 13 homes 2.5 m² more for each home, up to 220 m², indoors or out. For apartments up to 3 storeys (Clause 55) Parti found no figure and says to check by hand.
6. Once a category is picked, Parti compares the parking and outdoor shared space with the open ground, which is the lot less its buildings' footprints, and says how many levels the parking would fill under the buildings. A car takes at least 21 m²: a 2.6 × 4.9 m space and half of a 6.4 m lane (Clause 52.06-9, Table 2).
7. Limits. Areas only: nothing is laid out or drawn, and a shape that fits by area may not take cars. Ramps, columns, driveways and bicycle parking are left out. Open ground includes setbacks. Sun on the shared space is not checked. Buildings of the Townhouses type, and apartments Parti can't lay out, have no home count, so the box says it can't work the lot out. The scheme site is blocked in the cloud container, so the clauses were read from search excerpts: check them before relying on them.
8. How it works: `src/lib/sketch/parkingSpace.ts`. Open ground is `openGroundM2` in `openGround.ts`, shared with landscaping.

## Different floors (merged to main 26 Dec 2026, PR #23, squash d680497)
Kelvin (26 Dec 2026) said "Do all 6" to a list whose fourth item was: "a taller ground floor for shops, upper levels that step back, and a different use on each floor or part of a floor".
1. A Floors box in the side bar shows the building in section, one row a floor. Tap a floor to change it. Every change is one undo.
2. Height: any floor can have its own floor to floor height. Shops on the ground floor raise it to 4 m, a guess, until it is typed over.
3. Step back: from any floor up, all sides, the street side or the rear move in, 3 m to start with (a guess). Steps add up. A step the building is too narrow for is left out, and Parti says so.
4. Use: apartments or offices on any floor, and shops or townhouses at the ground. With the building split, pick a block to change only its part of the floor. House and Townhouses types have heights and step-backs but no uses.
5. Offices open off the corridor: 5 m of outside wall, 50 to about 150 m² (guesses).
6. The layout, floor area, shadow, housing standards and Fit all follow. Each setback is checked at the height that stands there. Fit keeps the step-backs and moves the drawn walls.
7. How it is stored: `ownHeights`, `steps` and `uses` in the sketch state. `topOf` in `src/lib/sketch/floors.ts` gives heights and `tiersOf` in `src/lib/sketch/stepBacks.ts` gives the outline of each run of floors.
8. Limits. Heights and step-backs apply to every block. A step-back follows the drawn outline, so a wall that rises above a lower block stays put. Every floor is at least as big as the one above: no overhangs. Terraces are not counted as open space. Offices use the stair distances for apartments.
9. With Arrange: stairs, corridors and locked apartments hold on every floor. A locked apartment gives way where its part of a floor is shops, offices or townhouses. The mix is worked out as if every floor were apartments, so the real share can drift when some are not.

## Roofs and raised cores (merged to main 26 Dec 2026, PR #28)
Kelvin (26 Dec 2026): "also top should be roof and the cores should protrude up", on a screenshot of the apartment massing.
1. Every building has a flat roof in the tilted view, on each block and step-back. Stairs and lifts rise 2.7 m through it (a guess, `CORE_RISE_M` in `src/lib/sketch/apartmentRules.ts`).
2. "Roof off", in the toolbar beside the building, shows the top floor's plan. In the side bar, "Lift the roof off" is the first step before lifting floors off, and "See the plan of" any floor works too. Arrange takes the roof off and puts it back after. Looking straight down always shows the plan.
3. The raised cores count in the shadow and show in Compare. Height, GFA, setbacks and Fit leave them out.
4. Clause 73.01 measures building height to "the roof or parapet at any point" and has no exemption for stairs and lifts (read 26 Dec 2026, VC330). So when the main roof meets the height limit but a core passes it, the height check says "Check by hand" instead of "Meets". Some local overlays do exempt them.
5. How it works: `coreHeads` in `src/lib/sketch/coreHeads.ts` gives the raised part of each core as a tier whose storeys end part way up a floor. A core that ends under higher floors has none. Nothing is saved: whether the roof is on is only a view.
6. Limits. No parapet, plant or roof terrace. Stairs and lifts rise by the same amount. A building with no apartment layout (houses, townhouses, curves, a trimmed outline) has a roof but no cores. Tapping a raised core picks whatever is behind it.

## Roof options (merged to main 26 Dec 2026, PR #29)
Kelvin (26 Dec 2026): "I also want proper roof options, like faceted etc".
1. The Roof box in the side bar sets the form: flat, skillion, gable, hip, sawtooth or faceted. With a block picked it changes that block, otherwise the whole building. Any building type can have one. New buildings start flat.
2. Pitch can be typed, from 2 to 60 degrees. "Turn the roof" swings it a quarter turn. Hip roofs have nothing to turn.
3. Guesses to edit: skillion 8, gable and hip 25, sawtooth and faceted 20 degrees. Sawtooth teeth are about 6 m and faceted folds about 9 m, both fixed.
4. The ridge counts in the Height figure, the height check, Fit, the shadow and Compare, because Clause 73.01 measures to the roof "at any point". Side and rear setbacks are checked to the eaves. When a gable or other raised wall would need more, they say "Check by hand".
5. Stairs and lifts still reach 2.7 m above the top floor. Kelvin (26 Dec 2026): "I think the faceted ones can incorporate the core heights into it so it essentially conceals the core". So a faceted roof folds up over them and none show. Its folds move to stand on each side of a core, and its peaks go a little higher than the core (by 0.2 m plus some that grows with the pitch, a guess). Where a core is against an outside wall, the roof edge rises there too. In the other forms they show where they are higher than the roof.
6. Only the top of each block slopes. Step-back terraces stay flat, and so does an outline cut by Trim. A hip needs square walls or an outline with no inward corners; elsewhere it is drawn flat and the box says so.
7. How it works: `roofs` in the sketch state is a list of rules, by block path, carried through moving, turning, cutting, joining and saving. `roofShape` in `src/lib/sketch/roofs.ts` gives the faces. `src/map/roofLayer.ts` draws them, and the edges of every roof, in the map's own 3D view, because MapLibre's building layer can only make flat tops.
8. Limits. No eaves overhang, gutters or rooms in the roof, and floor area does not change. Blocks are roofed one by one, so ridges do not join across a cut. While a wall is pulled there is no apartment layout, so a faceted roof drops back until it is let go. Tapping a ridge picks what is behind it. The split tool shows flat roofs while it is on.

## Site conditions (merged to main 26 Dec 2026, PR #20)
Kelvin (26 Dec 2026) picked "Real site conditions" as the next addition: roads, existing trees, easements and slope on the lot.
1. Clicking a lot also looks up the roads, road reserves, address points, trees, easements and contours around it. Each loads on its own. One that fails says so, with Retry, and is never shown as "none".
2. Streets come from the real roads, not from which lots are missing next door. A boundary is on a road when the road reserve starts just past it, and takes the name of the road opposite. Setback checks, Fit, "Along street" and the usual entrance all follow it.
3. A lane (no name, or named Lane, Alley, Walk or Path) counts as a side or rear boundary, unless it is the only way in or the lot's address is on it. A reserve or railway beside the lot is never a street.
4. On a corner, "Along street" follows the street in the lot's address. Which street is the front for setbacks is still "Check by hand", because that depends on the way the new building faces.
5. If the roads fail to load, or none touches the lot (a unit behind others), the old guess from neighbouring lots stands.
6. Trees are drawn at their mapped canopy size. The panel counts those on the lot and says when the building stands on one. A tree at least 5 m high with a 4 m canopy is "large": removing one can need a permit in the residential zones (Clause 52.37).
7. Easement lines are dashed. The panel warns when the building sits over one.
8. Slope is the flat plane that best fits the contours within about 40 m, rounded to half a metre.
9. Limits. Vicmap has trees and fine contours for metropolitan Melbourne and only some regional towns, so "None mapped" is not proof. The Brunswick trees are from 2019 photos, and tree heights can be wrong. Easements are lines only, with no purpose or width.
10. Checked on 1,748 lots with addresses in eight areas (units counted separately): the old guess called a lane or other non-road a street on 524 of them.

## Landscaping (merged to main 1 Jan 2027, PR #57)
Kelvin (1 Jan 2027): "Let's add landscaping as well". Read as trees, lawn, planting and paving on the open ground around the buildings.
Kelvin (1 Jan 2027, later): "It should give me a few landscaping options". Read as several layouts to compare and pick from.
1. "Suggest options", near the end of the side bar, shows up to four layouts as small plans with the street at the bottom, each with its new trees and canopy. Lawn and borders: lawn with beds on the side and rear boundaries. Woodland: planting throughout, a round clearing, and trees to twice the canopy figure. Terrace garden: 4 m of paving along the wall furthest from the street, lawn and deeper beds. Tree-lined edges: small trees every 5 m along the side and rear boundaries. All have a straight path from each apartment entrance to the street and aim for the canopy figure; one that misses it says so. A layout the lot has no room for is left out. Mapped trees that no building stands on are kept and counted first. Nothing is planted until a plan is tapped. Tapping replaces any landscaping there, and undo brings it back. Moving a wall or door closes the plans, because they no longer fit.
2. "Draw it" (or Edit) turns on the tools. Tap open ground to plant a small, medium or large tree (4, 8 or 12 m wide and 6, 8 or 12 m high when grown). Draw a loop for lawn, planting or paving; near-square loops are squared. Tap a tree to pick, resize or remove it, or drag it. With a ground tool on, tap a piece to pick it. The tools are in the side bar, so the lot stays in view.
3. Trees stand up in 3D on the shaped ground, new ones lighter than mapped ones, and show as circles in plan. Courtyards and notches are open ground.
4. The panel gives the open ground, the area of each kind, the trees and the canopy. Crowns that overlap count once, and nothing past the boundary counts. A kept tree counts only when it is at least 5 m high and 4 m from a building (Mid-Rise Code Guidelines).
5. The canopy figure: 10% of the lot up to 1,000 m², 15% up to 1,500 m² and 20% above, in Clauses 55.02 and 57.02; 5% up to 1,000 m², then stepping up, in Clause 58.03. Clause 54 counts trees, so a house says "Check by hand". These were read through search extracts of the scheme, because its site can't be opened from the cloud. Check them against the scheme.
6. Landscaping belongs to the lot, not to a building. It is saved, kept in options and has a row in Compare. A tree a building is moved over is left out, and the panel offers to remove it.
7. How it works: `grounds` on the lot (`src/lib/sketch/grounds.ts`) holds `trees` and `areas`, a list of kinds and outlines with later ones on top. Parking or shared space laid out on the ground should be more kinds in that list. `openGround.ts` gives the open area, `landscape.ts` the figures and the layouts, `src/GardenPlan.tsx` the small plans, and `src/map/grounds.ts` the drawing.
8. Guesses, not confirmed: the four layouts and their sizes, 1.5 m beds and paths (2.5 m beds with a terrace), a crown's width kept clear of walls, medium trees on lots up to 1,500 m² and large ones above, and 10% canopy where there is no figure.
9. Limits. Trees cast no shadow in Sun and shadow, and Compare's drawings leave landscaping out. Soil depth, deep soil, basements under the garden, species, fences and driveways are not covered. Paths are only for apartments. On a slope, the ground is not terraced. Tested with a mouse and simulated touch in Chromium, not on a real iPad.

## Save and compare options (merged to main 26 Dec 2026, PR #22)
Kelvin (26 Dec 2026) said "Do all 6" to a list that included "Save and compare options: keep versions of a scheme and see them side by side".
1. Every building on each lot is kept on the device as it is worked on. Reloading the page opens the same lot with the same buildings. Undo history is not kept.
2. "Save as an option", in the side bar, keeps a version: Option A, B and so on. After more changes, Update replaces it or "Save as new option" adds another. Tapping an option puts it on the lot, and undo brings back what was there.
3. Compare shows every option side by side, drawn at one scale from one side, with height, footprint, GFA, apartments, mix, other uses, net area, lifts and stairs, and the housing standards. With several buildings, the figures are for all of them together. Unsaved work has its own column. Options are renamed, opened and deleted there. A delete can be undone until something else is done.
4. "Saved designs" lists the lots with a design when no lot is open. A lot is named by its address if it was found by address search, or by its PFI. "Clear and return to plan" is now "Close and return to plan", because the building is kept.
5. Only the design is saved, never a result. Numbers and checks are worked out again each time, so they follow the current rules. The zone, roads and other site conditions are looked up again. The lot opens with its saved shape until Vicmap loads, then uses Vicmap's, and Parti says so if Vicmap no longer has the lot.
6. For anyone adding to what a building holds: `src/lib/sketch/savedBuilding.ts` won't compile until it has a check for the new field. This covers the fields of a building and of the lot (`others`, `slot`, `option`). Make new fields optional, so older saved designs still open; a test holds one from 26 Dec 2026 to prove it. A design that can't be read is reported and left alone, not deleted.
7. Limits. Saved in one browser on one device: no account, no syncing, no file to share. Safari can delete a site's saved data after 7 days of use without a visit. Options belong to one lot, so two lots can't be compared. After Redraw on a lot with one building, the old one is kept until a new one is drawn.

## Contoured 3D ground (merged to main 30 Dec 2026, PR #50, squash 8fb7d65)
Kelvin (30 Dec 2026): "i think we can't have the ground plane as flat moving forward, buildings should conform to the contoured 3d surface. lets start building that with the smallest possible contours which i think are 1m contours".
1. Once a lot is picked and the zoom has stopped, the ground takes its real shape, from Vicmap's finest contours (1 m in the places checked) and its spot heights, for about 600 m around the lot. Streets, lots, trees, shadows and the sketch drape over it. Closing the lot flattens the map again.
2. Contours show across that ground, fainter away from the lot. "Show trees, easements and contours" turns them off.
3. A building keeps level floors. Unless it steps (see Stepping down a slope), its ground floor sits halfway between the lowest and highest ground at its walls (a guess), so it digs in uphill, and a grey base fills the gap downhill. It finds its level again as it is drawn, dragged, moved or turned. Each building on a lot has its own level.
4. The panel gives the ground on the lot and the ground floor in metres above sea level (Vicmap heights are AHD), and how far the ground falls along the walls.
5. The height limit, the side and rear setbacks, Fit and the stops on a dragged wall count height from the lowest ground at each block's walls, not from the ground floor. This is on the safe side: the roof may not be highest right over the lowest ground.
6. Surrounding buildings stand on the ground too, each at the ground under its middle.
7. Where Vicmap has no fine contours, the ground stays flat and the panel says so. The next contours Vicmap has are 10 to 20 m apart, too coarse to stand a building on. If the download fails, the panel says so, the ground stays flat, and Retry tries again.
8. How it works: `src/lib/ground.ts` stretches a smooth sheet between the contours on a 4 m grid. `src/map/groundLayer.ts` hands it to MapLibre as height tiles made in the browser, so there is no new host or package. MapLibre lifts each shape by the ground under its own middle, which would break a building's floors up room by room, so on shaped ground the floors are drawn by the roof layer (`standingOn` in `src/map/mass.ts`).
9. Limits. Not a survey. Between contours the shape is an estimate, and retaining walls and cuts are smoothed. A 3D sketch is read as if drawn level with the middle of the lot, then stood on its own ground. The ground floor can't be set by hand yet. The mass figure "Height" is from the ground floor. While height tiles are still arriving, far ground can show a step for a moment. Tested in Chromium with software graphics only, not on a real iPad, so its speed there is unknown.

### Stepping down a slope (merged to main 31 Dec 2026, PR #52)
Kelvin (30 Dec 2026): "the buildings doesn't deal the slopping terrain well, ideally the blocks should split at and optimized width or length so it essentially steps to deal with slops".
1. A new building on shaped ground is split into blocks just after it rises, and each block's ground floor sits halfway between the lowest and highest ground at its own walls. One undo gives the single level back. It waits for the ground to load first.
2. "Step blocks down the slope", under Ground in the panel, turns this on and off for any building, saved ones included. Turned on, it keeps cuts that are already there. "Split again to suit the slope" makes new cuts, for example after a move. Cuts made by hand in a stepping building get their own levels too.
3. Where it cuts: it weighs the earth dug out and built up under each block against the length of each step, so steeper ground gets shorter blocks. It tries cuts across the building and along it, and at inner corners. Nothing is cut where every block would end up within 0.3 m of the others.
   - Kelvin (30 Dec 2026): "can you do abit more research on the splits", then "do more research for victoria" and "also look at exemplar architect precedents". Findings and sources: https://claude.ai/artifact/CaPmHiao9udsYPemVGoHn2. Three limits came out of it, and give way only where the ground is too steep, or a block too short for its lift and stair, to keep them. None is a rule for Kew.
     - A block digs in or stands up by no more than about 1 m, apartments included: Victoria's Apartment Design Guidelines (2021, page 73). Wodonga's guidelines for sloping land say 0.9 m.
     - Homes side by side step by no more than 0.6 m: a NSW Housing Pattern Book terrace design, read second hand. No Victorian figure was found. A Clayton row that VCAT allowed (Chen v Monash CC [2022] VCAT 415) steps 1.2 m between pairs of homes.
     - A step inside a home is no more than 1.5 m: NSW low-rise housing design guide, search extract only.
4. Townhouses are cut along the row only at the walls between equal homes of about 6.6 m. Where the ground falls from front to back, a row can be cut along its length instead, which gives each home two levels.
5. Apartments are cut only where each block has its own lift, stair and way in, because a step would break a level corridor. No corridor, home or stair crosses from one block to the next while the building steps.
6. Heights for the standards, Fit and the drag stops count from the ground at each block's own walls and its own floor level.
7. How it works: `stepped` on a building, `src/lib/sketch/levels.ts` for the levels, `slopeSplit.ts` and `earthwork.ts` for the cuts. The map draws a stepping building as one building for each block (`src/map/standingBlocks.ts`).
8. Guesses, not confirmed: 2 m³ of earth for each metre of step, a 5 m shortest block front to back, the 0.3 m least step, the 6.6 m home, and, in apartments, a cubic metre of earth weighing as much as 0.25 m² of homes on a floor and each metre past the 1 m limit as much as 300 m².
9. Limits. Cuts don't follow a building as it moves, so use "Split again". Levels can't be set by hand. Not tried on a real iPad.

### Shadows and Compare on slopes
Kelvin (31 Dec 2026) said "Yes go" to "Sun and shadow and Compare still treat the ground as level. Do you want me to fix those next?"
1. Every block casts its shadow from its own ground floor level, and the shadow ends where it meets the real ground: longer downhill, shorter uphill. The list of lots in shadow counts it the same way.
2. Compare draws each option on the sloping lot, with the contours that cross it, blocks at their own levels, and the grey base where a floor stands clear of the ground. What is dug in is hidden. All options still share one scale. A "Ground floor" row gives the levels.
3. How it works: `castShadow` in `src/lib/sketch/shadow.ts` stretches each corner of the building until it meets the ground, and adds corners where a straight edge bends by more than 0.25 m. `axoOf` in `axo.ts` cuts walls off at the ground.
4. Two older faults fixed on the way. Zoomed in close on shaped ground, MapLibre kept showing old drawings of anything flat, so shadows and the lot outline could be missing. Sources drawn flat now use `DRAPED` (`src/map/draped.ts`). In Compare the last figures were printed on top of each other.
5. Kelvin (31 Dec 2026) replied "Fixnit" to "Shadows still don't fall on lower blocks, and shade from the hills isn't shown", read as "fix it":
   - Shadows fall on the roofs and walls of lower blocks and of the other buildings drawn on the lot, on sloping and flat ground. Walls and roofs turned from the sun are shaded too. `src/lib/sketch/faceShade.ts` works out the patches exactly and `roofLayer.ts` lays them over the faces. They hide while the roof is off or floors are cut away.
   - The hills' own shade is drawn on the ground within about 500 m, wherever the ground is more than 0.1 m under the sun's rays. It shows only when the sun is lower than a slope is steep. The list of lots in shadow leaves it out, so it still shows what the building adds.
6. Limits. The hills' shade is not drawn on the buildings, and shadows are not drawn on surrounding buildings. Shadows are as good as the 1 m contours. Small drawings under Saved designs stay flat, because the ground isn't loaded there. Tested in Chromium with software graphics on the Barry Street lot, not on a real iPad.

## Draft C: chamfer stroke (not built)
Not built. No implementation, ideas only. Draw a stroke across a corner or edge of the mass and Parti prompts to chamfer it.

## Data sources
- Vicmap Property parcels: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Property/FeatureServer/0
- Vicmap Address: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Address/FeatureServer/0
- Vicmap Planning zones: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Planning/FeatureServer/3
- Vicmap Planning overlays: https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Planning/FeatureServer/2
- Site conditions, on the same service: Vicmap_Transport/FeatureServer/1 (roads), Vicmap_Property_Easements_and_Road_Casements/FeatureServer/0 (easements) and /1 (road reserves), Vicmap_Vegetation_Tree_Urban/FeatureServer/0, Vicmap_Elevation_METRO_1_to_5_metre/FeatureServer/1 (contours) and /0 (spot heights, for the 3D ground). Queried on click only.
- Basemap: OpenFreeMap liberty style, https://tiles.openfreemap.org/styles/liberty (OpenStreetMap data), with the 3D building extrusions removed.
- Basemap POI icons hidden (Kelvin, 1 Dec). Street and suburb names stay.
- Building heights in the City of Melbourne: 2023 Building Footprints, https://data.melbourne.vic.gov.au/explore/dataset/2023-building-footprints (CC BY 4.0), kept in `public/heights`.
- Attribution: "Contains Vicmap data © State of Victoria (CC BY 4.0)" and "© OpenStreetMap contributors via OpenFreeMap / OpenMapTiles".
- Parcel fetching: Vicmap Property is fetched in zoom-17 tiles on map move-end, only at zoom 16 and above, and cached. Hover makes no network request. Zone and overlay codes are queried on click only.

## Deploy
- GitHub Pages at https://kchaisor.github.io/parti/ (Kelvin, 1 Dec). The app is built with base `/parti/`. Tests and build run on PRs; the site deploys from `main` only.
- Production build must ship the MapLibre worker file beside the map chunk. Without it the basemap background shows and vector tiles never draw (Kelvin, 2 Dec, live Pages blank). Dev is fine.

## Dark map and surrounding buildings (merged to main 27 Dec 2026, PR #30)
Kelvin (26 Dec 2026): "change it to a dark theme map, and then when I click on a site it slowly fades into a white theme also with surrounding buildings and context shown but obviously just a certain radius ... Allow me to adjust the radius of how much context to show". This brings building footprints, once out of v1, in as context only.
1. The map, search box and other cards open dark. Picking a lot spreads white out from it in a circle with a wide, soft gradient at its edge, in 1.8 seconds (Kelvin, 30 Dec 2026: "make spread slightly faster"; it was 2.4), along with the zoom and tilt. "Close and return to plan" closes the circle back in to the lot and leaves the map dark. Kelvin (28 and 29 Dec 2026): "with the black to white fade, can it be more of a spread instead of a fade?", then "lets try a pixelated spread", then, on a phone, "Doesn't look pixelated" and "Still looks the same, it should be square pixels flowing in or out", then, once the squares showed, "Looks abit tacky can we make it look better", then "can we go back to the spread but with a gradient", which dropped the pixels, and last "lets redo one more flow without graident" and "make sure the cards/huds are are affected by the flow as well", then (30 Dec) "also do a version with gradient flow". The cards, search box, credits and zoom buttons change, come and go as the gradient crosses them. A lot reopened on reload is white at once. How it works: `src/map/themeSpread.ts` puts a picture of the old map on a plain canvas over the new one. The gradient rubs that picture out. Copies of the cards in the old colours fade the same way over the real ones. The gradient's width (half of the way from the lot to the furthest corner) is a guess. People whose device asks for less motion get the spread too, and a phone that stalls plays the rest late instead of skipping it.
   - On a phone (up to 700 px wide) the panel sits over the bottom 44% and the search box and credit step aside while a lot is picked, so the zoom has room. The rest of Parti is still not laid out for phones.
2. The buildings around the lot then stand up in 3D, see-through so the design shows behind a neighbour. The view stops about 30 m wider than the lot, so the neighbours are in it.
3. "Surrounding buildings", at the top right, slides from off to 500 m, measured from the lot's boundary. It starts at 150 m (a guess) and is remembered on the device.
4. Outside the City of Melbourne, outlines and heights are OpenStreetMap's, from the basemap tiles already loaded. Where OpenStreetMap has no height or storeys, the basemap gives 5 m. Those are drawn grey, and the card counts them. A real 5 m building is counted with them, because the tiles don't tell them apart.
   Inside it they are the council's own, see Measured heights below.
5. What stands on the lot is left out to make way for the design. The tiles join buildings that touch, so a terrace running across the lot loses only the part on it.
6. If part of the basemap fails to load, the card says buildings may be missing.
7. How it works: `src/map/basemap.ts` gives each basemap layer one plain colour per theme, from `BASEMAP_COLOURS`, because MapLibre can only fade plain colours. Relief shading, patterns, road shields and one-way arrows are dropped, as they can't change colour. `src/lib/surroundings.ts` measures and picks the buildings.
8. Limits. OpenStreetMap is patchy in the suburbs, so a gap is not proof of an empty lot. Flat roofs. A joined terrace is counted once and comes in whole. Buildings load as the view reaches them, so the count can grow. Neighbours are not in the shadow, setback or privacy checks.

## Measured heights around a lot (merged to main 28 Dec 2026, PR #31, squash 83b174f)
Kelvin (28 Dec 2026): "Build both", to a draft with free council height surveys, the suburbs staying grey.
1. In the City of Melbourne, the buildings around a lot come from the council's 2023 Building Footprints (CC BY 4.0). They keep their steps: a tower stands on its podium. About four in five were captured in May 2018, and the rest up to May 2023.
2. Overture Maps outlines fill in what the survey has no building for. They have a height only where OpenStreetMap has one, and are grey otherwise. Microsoft's estimated heights are left out: they give one-storey and two-storey buildings nearly the same height.
3. The card says how many of the buildings shown were measured, and by whom. The pieces of one building count once.
4. If the files fail to load, the card says so and OpenStreetMap's buildings are used.
5. How it works: `pipeline/build_heights.py` makes `public/heights`, one small file per zoom-17 tile (about 240 m), from the survey that `pipeline/fetch_surveys.py` downloads. A tile listed in `index.json` replaces the basemap's buildings there. Picking a lot reads the files within 500 m, from Parti's own site, so there is no new host. `src/lib/heightTiles.ts` unpacks them.
6. Limits. Buildings put up or pulled down since the survey can be wrong. Heights are above the lowest ground at each building, and on sloping ground each neighbour stands at the ground under its middle. At the council's edge a joined-up basemap shape can overlap a surveyed one. Files change only when the script is run again.
7. Not yet: the City of Yarra's 2015 survey, which would cover Fitzroy. data.gov.au, which holds it, is closed until 4 Jan 2027.
