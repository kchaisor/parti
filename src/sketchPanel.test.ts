import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SetbackFlagView, SketchPanel } from './SketchPanel';
import { BUILDING_TYPES } from './lib/sketch/buildingTypes';
import { defaultSuggestions } from './lib/sketch/mass';
import { measureSketch } from './lib/sketch/measure';
import { dimsNote, flagSummary, outsideMessage, outsideTail, pointsWord, snapNote } from './lib/sketch/panelCopy';
import { parcelRect, ringAt } from './lib/sketch/testGeo';
import type { SetbackRule } from './lib/sketch/rules';
import type { SketchState } from './lib/sketch/state';

const TYPE = BUILDING_TYPES[0].id;
const parcel = parcelRect(0, 0, 40, 60);
const ring = ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]);
const measure = measureSketch(ring, true, parcel)!;
const LONG_COPY = 'Indicative only, not survey-grade. Vicmap Property accuracy is about 0.1–25 m.';

const flag = (initialOpen: boolean) =>
  renderToString(createElement(SetbackFlagView, { buildingTypeId: TYPE, zones: ['NRZ1'], measure, initialOpen }));

const panel = (state: SketchState) =>
  renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: null, zones: null, frame: null }));

describe('setback flag collapse', () => {
  it('collapsed shows the title, a short summary and a more toggle, and hides the long copy', () => {
    const html = flag(false);
    expect(html).toContain('Clause 55/57 setback flag (guide only)');
    expect(html).toContain("No rule in Parti&#x27;s table yet");
    expect(html).toMatch(/aria-expanded="false"[^>]*>more</);
    expect(html).not.toContain(LONG_COPY);
    expect(html).not.toContain('planning-schemes.app.planning.vic.gov.au');
    expect(html).not.toContain('flag-detail');
  });

  it('expanded shows the full copy and the planning scheme link behind a less toggle', () => {
    const html = flag(true);
    expect(html).toMatch(/aria-expanded="true"[^>]*>less</);
    expect(html).toContain(LONG_COPY);
    expect(html).toContain('https://planning-schemes.app.planning.vic.gov.au/');
    expect(html).toContain('so no pass or fail is shown');
  });

  it('does not repeat the one-line summary once the flag is expanded', () => {
    const html = flag(true);
    expect(html).not.toContain('flag-summary');
    expect(html).not.toContain("No rule in Parti&#x27;s table yet");
    expect(html).toContain('flag-detail');
    const collapsed = flag(false);
    expect(collapsed).toContain('flag-summary');
    expect(collapsed).toContain("No rule in Parti&#x27;s table yet");
    expect(collapsed).not.toContain('flag-detail');
  });
});

describe('flagSummary', () => {
  const m = (v: number) => `${v} m`;
  it('summarises every state in a few words', () => {
    expect(flagSummary({ state: 'no-rule' }, m)).toBe("No rule in Parti's table yet");
    expect(flagSummary({ state: 'zone-unknown' }, m)).toBe('Zone not available yet');
    expect(flagSummary({ state: 'outside' }, m)).toBe('Sketch is outside the parcel');
    const rule: SetbackRule = { id: 'r', clause: 'Clause 55', buildingTypeIds: [], zonePrefixes: [], minBoundaryM: 3, sourceUrl: 'u' };
    expect(flagSummary({ state: 'meets', rule }, m)).toBe('Meets Clause 55 figure of 3 m');
    expect(flagSummary({ state: 'too-close', rule }, m)).toBe('Too close to Clause 55 figure of 3 m');
  });
});

describe('dimsNote', () => {
  it('says which reference the width used', () => {
    expect(dimsNote('unshared-edge')).toContain('street-facing edge (the longest parcel edge with no loaded neighbour)');
    expect(dimsNote('longest-edge')).toContain("parcel's longest edge (no unshared edge found)");
    expect(dimsNote(null)).toContain('east–west');
    for (const method of ['unshared-edge', 'longest-edge', null] as const) expect(dimsNote(method)).toContain('Not survey-grade');
  });

  it('stays short enough not to push the suggestions down', () => {
    for (const method of ['unshared-edge', 'longest-edge', null] as const) expect(dimsNote(method).length).toBeLessThan(120);
  });
});

describe('panel controls', () => {
  const drawing = (mode: 'polyline' | 'freehand', extra: object = {}): SketchState =>
    ({ kind: 'drawing', buildingType: TYPE, mode, points: [ring[0], ring[1]], ...extra }) as SketchState;
  const closed = (extra: object = {}): SketchState =>
    ({ kind: 'closed', buildingType: TYPE, mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed: false, ...extra }) as SketchState;

  it('shows floor-to-floor to one decimal and storeys as a whole number', () => {
    const html = panel(closed());
    expect(html).toMatch(/data-testid="floor-height"[^>]*value="3.0"|value="3.0"[^>]*data-testid="floor-height"/);
    expect(html).toMatch(/data-testid="storeys"[^>]*step="1"|step="1"[^>]*data-testid="storeys"/);
    expect(html).toMatch(/data-testid="storeys"[^>]*value="4"|value="4"[^>]*data-testid="storeys"/);
    expect(html).not.toMatch(/data-testid="storeys"[^>]*value="4\.0"|value="4\.0"[^>]*data-testid="storeys"/);
  });

  it('shows Undo only while drawing a polyline', () => {
    expect(panel(drawing('polyline'))).toContain('data-testid="undo"');
    expect(panel(drawing('freehand'))).not.toContain('data-testid="undo"');
    expect(panel(closed())).not.toContain('data-testid="undo"');
  });

  it('shows a change button beside the chosen type and no picker', () => {
    const html = panel(closed());
    expect(html).toContain('data-testid="change-type"');
    expect(html).not.toContain('data-testid="type-picker"');
  });

  it('shows the picker with the current type checked while changing, and keeps the outline and suggestions', () => {
    const html = panel(closed({ changingType: true }));
    expect(html).toContain('data-testid="type-picker"');
    expect(html).toMatch(/type="radio"[^>]*checked/);
    expect(html).not.toContain('data-testid="change-type"');
    expect(html).toContain('data-testid="suggestions"');
  });
});

describe('outside-parcel message', () => {
  const outsideRing = ringAt([[10, 10], [60, 10], [60, 40], [10, 40]]);
  const outsideMeasure = measureSketch(outsideRing, true, parcel)!;
  const render = (trim: boolean) =>
    renderToString(
      createElement(SketchPanel, {
        state: { kind: 'closed', buildingType: TYPE, mode: 'polyline', ring: outsideRing, suggestions: { ...defaultSuggestions(), trim }, confirmed: false } as SketchState,
        dispatch: () => {},
        measure: outsideMeasure,
        footprint: null,
        zones: null,
        frame: null,
      }),
    );

  it('does not claim nothing is clipped when Trim to boundary is on', () => {
    expect(outsideTail(true)).not.toContain('Nothing is clipped');
    expect(render(true)).not.toContain('Nothing is clipped');
    expect(render(true)).toContain('clipped to the parcel');
    expect(render(true)).toMatch(/data-testid="outside"[^>]*data-tone="muted"/);
    expect(render(true)).toContain('class="muted outside-ok"');
    expect(render(true)).not.toMatch(/data-testid="outside"[^>]*class="error"/);
  });

  it('says nothing is clipped, and points to Trim, when it is off', () => {
    expect(render(false)).toContain('Nothing is clipped');
    expect(render(false)).toContain('Turn on Trim to boundary');
    expect(render(false)).toMatch(/data-testid="outside"[^>]*data-tone="error"/);
    expect(render(false)).toContain('class="error"');
  });
});

describe('outsideMessage pluralisation', () => {
  const m = (v: number) => `${v.toFixed(1)} m`;
  it('says 1 point and N points, never point(s)', () => {
    expect(pointsWord(1)).toBe('1 point');
    expect(pointsWord(2)).toBe('2 points');
    expect(pointsWord(0)).toBe('0 points');
    const one = outsideMessage({ vertices: 1, maxOutsideM: 8.4, formatM: m, trimOn: false });
    const two = outsideMessage({ vertices: 2, maxOutsideM: 8.4, formatM: m, trimOn: true });
    expect(one).toContain('1 point');
    expect(one).not.toContain('1 points');
    expect(two).toContain('2 points');
    expect(one).not.toContain('point(s)');
    expect(two).not.toContain('point(s)');
  });
});

describe('snap note and Undo snap', () => {
  const closedSnap = (kind: 'rectangle' | 'squared', mode: 'freehand' | 'polyline' = 'freehand'): SketchState =>
    ({ kind: 'closed', buildingType: TYPE, mode, ring, suggestions: defaultSuggestions(), confirmed: false, snap: { original: ring, kind } }) as SketchState;
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');

  it('says Snapped to rectangle with an Undo snap button', () => {
    const html = panel(closedSnap('rectangle'));
    expect(html).toMatch(/data-testid="snap-note"[^>]*>Snapped to rectangle</);
    expect(html).toMatch(/data-testid="undo-snap"[^>]*>Undo snap</);
  });

  it('says Squared up corners and straightened edges for a squared snap', () => {
    expect(panel(closedSnap('squared'))).toMatch(/data-testid="snap-note"[^>]*>Squared up corners and straightened edges</);
    expect(snapNote('squared')).toBe('Squared up corners and straightened edges');
  });

  it('shows neither without a snap', () => {
    const html = panel({ kind: 'closed', buildingType: TYPE, mode: 'freehand', ring, suggestions: defaultSuggestions(), confirmed: false } as SketchState);
    expect(html).not.toContain('snap-note');
    expect(html).not.toContain('undo-snap');
  });

  it('puts the note and link in the same row as the outline heading, not in a row above Suggestions', () => {
    const html = panel(closedSnap('rectangle'));
    const head = html.match(/<div class="outline-head">(.*?)<\/div>/s)?.[1] ?? '';
    expect(head).toContain('Outline (');
    expect(head).toContain('snap-note');
    expect(head).toContain('undo-snap');
    expect(html.indexOf('outline-head')).toBeLessThan(html.indexOf('data-testid="measure"'));
    const between = html.slice(html.indexOf('data-testid="flag-summary"'), html.indexOf('data-testid="suggestions"'));
    expect(between).not.toContain('snap');
  });

  it('keeps the Undo snap tap target at 44px without growing the heading row', () => {
    expect(css).toMatch(/\.panel button\.link\s*\{[^}]*min-height:\s*44px;/s);
    expect(css).toMatch(/\.sketch \.outline-head button\.link\s*\{[^}]*margin:\s*-14px -4px -14px 0;/s);
    expect(css).toMatch(/\.sketch \.outline-head\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*space-between;/s);
  });

  it('adds no new row: no extra block element between the heading row and the dims', () => {
    expect(css).not.toMatch(/\.snap-row/);
  });
});
