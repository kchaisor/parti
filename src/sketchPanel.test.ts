import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SetbackFlagView, SketchPanel } from './SketchPanel';
import { BUILDING_TYPES } from './lib/sketch/buildingTypes';
import { defaultSuggestions } from './lib/sketch/mass';
import { measureSketch } from './lib/sketch/measure';
import { dimsNote, flagSummary, outsideTail } from './lib/sketch/panelCopy';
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
  });

  it('says nothing is clipped, and points to Trim, when it is off', () => {
    expect(render(false)).toContain('Nothing is clipped');
    expect(render(false)).toContain('Turn on Trim to boundary');
  });
});
