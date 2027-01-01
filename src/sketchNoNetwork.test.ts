import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = __dirname;
const BANNED = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'Image', 'arcgisQuery', 'fetchParcelTile', 'lookupPlanning', 'lookupSite', 'searchAddresses']);

const sketchFiles = [
  ...readdirSync(join(SRC, 'lib', 'sketch')).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.')).map((f) => join(SRC, 'lib', 'sketch', f)),
  join(SRC, 'map', 'sketch.ts'),
  join(SRC, 'map', 'mass.ts'),
  join(SRC, 'map', 'drawingLayers.ts'),
  join(SRC, 'map', 'snapPill.ts'),
  join(SRC, 'map', 'pullEdge.ts'),
  join(SRC, 'map', 'rhinoNav.ts'),
  join(SRC, 'map', 'touchInput.ts'),
  join(SRC, 'CodesNote.tsx'),
  join(SRC, 'lib', 'contrast.ts'),
  join(SRC, 'useSketch.ts'),
  join(SRC, 'usePenOnly.ts'),
  join(SRC, 'BuildingToolbar.tsx'),
  join(SRC, 'map', 'massRise.ts'),
  join(SRC, 'map', 'inkOverlay.ts'),
  join(SRC, 'map', 'formReading.ts'),
  join(SRC, 'map', 'mapCamera.ts'),
  join(SRC, 'map', 'blockOverlay.ts'),
  join(SRC, 'SketchPanel.tsx'),
  join(SRC, 'map', 'shadow.ts'),
  join(SRC, 'useSun.ts'),
  join(SRC, 'SunCard.tsx'),
  join(SRC, 'StandardsView.tsx'),
  join(SRC, 'ParkingSpaceView.tsx'),
  join(SRC, 'useParkingCategory.ts'),
  join(SRC, 'lotBuildings.ts'),
  join(SRC, 'useStandards.ts'),
  join(SRC, 'useSavedDesigns.ts'),
  join(SRC, 'AxoView.tsx'),
  join(SRC, 'OptionsView.tsx'),
  join(SRC, 'CompareView.tsx'),
  join(SRC, 'SavedLotsView.tsx'),
  join(SRC, 'useOthers.ts'),
  join(SRC, 'BuildingsView.tsx'),
  join(SRC, 'map', 'placeOverlay.ts'),
  join(SRC, 'SiteView.tsx'),
  join(SRC, 'map', 'siteLayers.ts'),
];

const networkUses = (file: string) => networkUsesOf(readFileSync(file, 'utf8'), file);

describe('sketching never touches the network', () => {
  it('finds the sketch files', () => {
    expect(sketchFiles.length).toBeGreaterThan(6);
  });

  it('no sketch module imports lib/net or uses fetch-like globals, so draw, move and pointer events cannot call ArcGIS', () => {
    const problems = sketchFiles.flatMap((f) => networkUses(f).map((h) => `${f}: ${h}`));
    expect(problems).toEqual([]);
  });

  it('covers the clip, mass, state, map-mass, street-edge, key and copy modules', () => {
    const names = sketchFiles.map((f) => f.split(/[\\/]/).slice(-2).join('/'));
    expect(names).toEqual(
      expect.arrayContaining(['sketch/clip.ts', 'sketch/mass.ts', 'sketch/state.ts', 'map/mass.ts', 'sketch/streetEdge.ts', 'sketch/keys.ts', 'sketch/panelCopy.ts', 'sketch/stacked.ts', 'sketch/edgeLabels.ts', 'sketch/rationalise.ts', 'sketch/tolerances.ts', 'sketch/orthoSnap.ts', 'map/drawingLayers.ts', 'map/snapPill.ts', 'map/pullEdge.ts', 'sketch/pushPull.ts']),
    );
  });

  it('undo, change type and the street frame are wired without the network', () => {
    const panel = readFileSync(join(SRC, 'SketchPanel.tsx'), 'utf8');
    const hook = readFileSync(join(SRC, 'useSketch.ts'), 'utf8');
    for (const word of ['undoVertex', 'openTypePicker']) expect(panel).toContain(word);
    for (const word of ['undoVertex', 'streetEdgeBearing', 'backspaceUndoes']) expect(hook).toContain(word);
  });

  it('suggestion, confirm and mass handlers never call the network', () => {
    const panel = readFileSync(join(SRC, 'SketchPanel.tsx'), 'utf8');
    const hook = readFileSync(join(SRC, 'useSketch.ts'), 'utf8');
    for (const word of ['setStoreys', 'setFloorHeight', 'setTrim', 'confirm']) expect(panel).toContain(word);
    expect(hook).toContain('setMassData');
    expect(networkUsesOf(panel, join(SRC, 'SketchPanel.tsx'))).toEqual([]);
    expect(networkUsesOf(hook, join(SRC, 'useSketch.ts'))).toEqual([]);
  });

  it('live edge labels and snap are wired through the existing setData path without the network', () => {
    const layer = readFileSync(join(SRC, 'map', 'sketch.ts'), 'utf8');
    const panel = readFileSync(join(SRC, 'SketchPanel.tsx'), 'utf8');
    for (const word of ['edgeLabels', 'edgelabel', 'setData']) expect(layer).toContain(word);
    expect(panel).toContain('undoSnap');
    expect(layer).not.toMatch(/\b(addSource|setTimeout|setInterval|requestAnimationFrame)\b.*edgeLabels/);
    expect(networkUsesOf(layer, join(SRC, 'map', 'sketch.ts'))).toEqual([]);
  });

  it('edge label placement and hiding use the map projector only, with no timers, network or new React state', () => {
    const layer = readFileSync(join(SRC, 'map', 'sketch.ts'), 'utf8');
    const labels = readFileSync(join(SRC, 'lib', 'sketch', 'edgeLabels.ts'), 'utf8');
    const hook = readFileSync(join(SRC, 'useSketch.ts'), 'utf8');
    expect(layer).toContain('map.project');
    expect(layer).toContain('placeEdgeLabels');
    expect(hook).toContain("map.on('move', relabel)");
    expect(hook).not.toMatch(/zoomend|pitchend|rotateend/);
    expect(layer).toContain('map.unproject');
    for (const code of [layer, labels]) expect(code).not.toMatch(/\b(setTimeout|setInterval|requestAnimationFrame)\b/);
    expect(networkUsesOf(labels, join(SRC, 'lib', 'sketch', 'edgeLabels.ts'))).toEqual([]);
  });

  it('the perpendicular and parallel snap is pure geometry on the pointer path, with no network, timers or extra state', () => {
    const snap = readFileSync(join(SRC, 'lib', 'sketch', 'orthoSnap.ts'), 'utf8');
    const hook = readFileSync(join(SRC, 'useSketch.ts'), 'utf8');
    expect(networkUsesOf(snap, join(SRC, 'lib', 'sketch', 'orthoSnap.ts'))).toEqual([]);
    expect(snap).not.toMatch(/\b(setTimeout|setInterval|requestAnimationFrame|map\.)/);
    expect(snap).toContain('localProjector');
    expect(hook).toContain('orthoSnap(');
    expect(hook).toContain('altKey');
    expect(hook).toContain('SNAP_ORTHO_TOLERANCE_DEG');
  });

  it('the snap guide goes through the same setData path and the mark is an HTML pill with no network, timers or map layer', () => {
    const layer = readFileSync(join(SRC, 'map', 'sketch.ts'), 'utf8');
    const pill = readFileSync(join(SRC, 'map', 'snapPill.ts'), 'utf8');
    const hook = readFileSync(join(SRC, 'useSketch.ts'), 'utf8');
    for (const word of ['guide', 'guideLine', 'syncSnapPill']) expect(layer).toContain(word);
    expect(layer.match(/\.setData\(/g)).toHaveLength(1);
    expect(layer).not.toMatch(/snapmark|SNAP_MARK_LAYER|text-field.*snap/);
    expect(pill).toContain('map.project');
    expect(pill).toContain("pointerEvents: 'none'");
    expect(pill).not.toMatch(/\b(setTimeout|setInterval|requestAnimationFrame|addLayer|addSource|setData)\b/);
    expect(networkUsesOf(pill, join(SRC, 'map', 'snapPill.ts'))).toEqual([]);
    expect(hook).toContain('removeSnapPill');
  });

  it('the pointer move handler adds no timers and no extra React state beyond the cursor', () => {
    const hook = readFileSync(join(SRC, 'useSketch.ts'), 'utf8');
    expect(hook).not.toMatch(/\b(setTimeout|setInterval)\b/);
    expect(hook.match(/useState[<(]/g)).toHaveLength(1);
  });

  it('rhino navigation has no network, timers or React state on the pointer path', () => {
    const nav = readFileSync(join(SRC, 'map', 'rhinoNav.ts'), 'utf8');
    expect(networkUsesOf(nav, join(SRC, 'map', 'rhinoNav.ts'))).toEqual([]);
    expect(nav).not.toMatch(/\b(setTimeout|setInterval)\b/);
  });

  it('push/pull edges are pure geometry and map wiring with no network, timers or extra React state on the pointer path', () => {
    const geometry = readFileSync(join(SRC, 'lib', 'sketch', 'pushPull.ts'), 'utf8');
    const pull = readFileSync(join(SRC, 'map', 'pullEdge.ts'), 'utf8');
    const hook = readFileSync(join(SRC, 'useSketch.ts'), 'utf8');
    expect(networkUsesOf(geometry, join(SRC, 'lib', 'sketch', 'pushPull.ts'))).toEqual([]);
    expect(networkUsesOf(pull, join(SRC, 'map', 'pullEdge.ts'))).toEqual([]);
    expect(geometry).not.toMatch(/\b(setTimeout|setInterval|requestAnimationFrame|map\.)/);
    expect(pull).not.toMatch(/\b(setTimeout|setInterval)\b/);
    expect(hook).toContain('attachPullEdge');
    expect(hook.match(/useState[<(]/g)).toHaveLength(1);
  });

  it('the detector flags a network call', () => {
    const file = join(SRC, 'sketchProbe.ts');
    expect(networkUsesOf("import { lookupPlanning } from './lib/net/planning'; map.on('mousemove', () => lookupPlanning(1, 2));", file)).not.toEqual([]);
  });

  it('wires the continuous events the guard is meant to cover', () => {
    expect(readFileSync(join(SRC, 'useSketch.ts'), 'utf8')).toContain("'mousemove'");
  });
});

function networkUsesOf(code: string, file: string): string[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && /(^|\/)net(\/|$)/.test(n.moduleSpecifier.text)) hits.push(`imports ${n.moduleSpecifier.text}`);
    if (ts.isIdentifier(n) && BANNED.has(n.text)) hits.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}
