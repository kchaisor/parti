# Handoff: Draft B2, 3D box sketch (6 Dec 2026)

Kelvin is taking this over in Claude Code. Read CLAUDE.md and the "Draft B2" section of SPEC.md first.

## Where it stands
- Branch `feat/3d-box-sketch`, draft PR #11 (https://github.com/kchaisor/parti/pull/11). Head 82f9988. Not merged.
- Built: with the map tilted, pick 3D box, draw the ground corners as one stroke, then one upright stroke. Parti squares the footprint, reads the height against the map scale, and builds a normal confirmed outline plus height, so Draft B push/pull, corner and hinge edits work on it. When unsure it asks "Box, W × L × H?". A sideways upright is rejected with a notice.
- Checks: box sketch 27/27 and Draft B push/pull 39/39 on the preview; `npm test && npm run typecheck` pass.

## Known weak spots (next things to work on)
1. Fixed: the drawn height read about 1% high. Chrome floors mouse positions to whole pixels, which always lifts the top of the upright; box pen samples now take the sub-pixel position from the pointer event.
2. Only plain boxes are recognised, so no sloped or pitched tops.
3. Not yet tried with a real pen or stylus, only mouse events.

## Running it
- `npm install && npm run dev`, then open http://127.0.0.1:5173/parti/ and tilt the map (3D on).
- Before every commit: `npm test && npm run typecheck`.
- The site deploys to GitHub Pages from `main` only. https://parti-preview.vercel.app/ was a manual deploy from Engineerbot's computer, so pushing this branch does not update it. Use local dev, or ask Engineerbot to redeploy the preview.

## Rules that still apply
- Never merge without Kelvin's go (that's you now, so merge when you're happy).
- Keep SPEC.md current. Never invent data. Every bug fix adds a test.
- Draft C (chamfer stroke) is ideas only; do it as its own branch and PR after B2.
