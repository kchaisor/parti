import { readFileSync } from 'node:fs';
import { CONFIRM_BUILDS } from './theme';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { captureStroke, type CapturedStroke } from './lib/sketch/sketch3d';
import { scene } from './lib/sketch/testScene';
import { describe, expect, it } from 'vitest';
import { CodesNote } from './CodesNote';
import { SetbackFlagView, SketchPanel } from './SketchPanel';
import type { Footprint } from './lib/sketch/clip';
import { BUILDING_TYPES } from './lib/sketch/buildingTypes';
import { defaultSuggestions } from './lib/sketch/mass';
import { measureSketch } from './lib/sketch/measure';
import { MEASURE_BASIS_COPY, confirmVisible, formatConfirmBuilds, dimsNote, dimsView, flagSummary, notesCollapsed, outsideMessage, outsideTail, pointsWord, snapNote } from './lib/sketch/panelCopy';
import { parcelRect, ringAt } from './lib/sketch/testGeo';
import { rotate } from './lib/sketch/testShapes';
import { edgeLabels, formatEdgeM } from './lib/sketch/edgeLabels';
import type { SetbackRule } from './lib/sketch/rules';
import { sketchReducer, type SketchState } from './lib/sketch/state';

const TYPE = BUILDING_TYPES[0].id;
const parcel = parcelRect(0, 0, 40, 60);
const ring = ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]);
const measure = measureSketch(ring, true, parcel)!;
const LONG_COPY = 'Indicative only, not survey-grade. Vicmap Property accuracy is about 0.1–25 m.';

const flag = (initialOpen: boolean) =>
  renderToString(createElement(SetbackFlagView, { buildingTypeId: TYPE, zones: ['NRZ1'], measure, initialOpen }));

const panel = (state: SketchState) =>
  renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: null, zones: null, frame: null, notesOpen: false, onToggleNotes: () => {}, tilted: true }));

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
  it('says these are overall extents, not edge lengths, and which reference was used', () => {
    expect(dimsNote('unshared-edge', false)).toBe('Overall extent measured along the street-facing edge, not edge lengths.');
    expect(dimsNote('longest-edge', false)).toContain('longest edge');
    expect(dimsNote(null, false)).toContain('east–west');
    for (const method of ['unshared-edge', 'longest-edge', null] as const) expect(dimsNote(method, false)).toContain('not edge lengths');
  });

  it('wraps to at most two lines in the 352px content width at 12px', () => {
    for (const method of ['unshared-edge', 'longest-edge', null] as const) expect(dimsNote(method, false).length).toBeLessThanOrEqual(100);
  });

  it('drops the disclaimer when the extents are the edge lengths', () => {
    for (const method of ['unshared-edge', 'longest-edge', null] as const) expect(dimsNote(method, true)).not.toContain('not edge lengths');
  });
});

describe('dimsView and the panel rows', () => {
  const street = { method: 'unshared-edge' as const, angleRad: 0 };
  const rect = (deg: number) => ringAt(rotate([[10, 10], [30, 10], [30, 22], [10, 22]], deg, [20, 16]));
  const closedOf = (r: typeof ring): SketchState =>
    ({ kind: 'closed', buildingType: TYPE, mode: 'polyline', ring: r, suggestions: defaultSuggestions(), confirmed: false }) as SketchState;
  const render = (r: typeof ring) => {
    const m = measureSketch(r, true, parcel, street)!;
    const html = renderToString(createElement(SketchPanel, { state: closedOf(r), dispatch: () => {}, measure: m, footprint: null, zones: null, frame: { ...street, edgeLengthM: 40 }, notesOpen: true, onToggleNotes: () => {}, tilted: true }));
    return { m, html, view: dimsView(m, street, r) };
  };

  it('renders exactly the labels, values and note dimsView returns', () => {
    for (const r of [rect(0), rect(7)]) {
      const { html, view } = render(r);
      expect(html).toContain(`<dt>${view.alongLabel}</dt>`);
      expect(html).toContain(`<dt>${view.depthLabel}</dt>`);
      expect(html).toMatch(new RegExp(`data-testid="width"[^>]*>${formatEdgeM(view.alongM)}<`));
      expect(html).toMatch(new RegExp(`data-testid="length"[^>]*>${formatEdgeM(view.depthM)}<`));
      expect(html).toContain(view.note);
    }
  });

  it('a street-aligned rectangle shows the two edge-label lengths and no disclaimer', () => {
    const r = rect(0);
    const { view } = render(r);
    const texts = new Set(edgeLabels(r, null, true).map((l) => l.text));
    expect([...texts].sort()).toEqual([formatEdgeM(view.alongM), formatEdgeM(view.depthM)].sort());
    expect(view.edgeLengths).toBe(true);
    expect(view.note).not.toContain('not edge lengths');
  });

  it('a rectangle within 1 degree of the street still counts; 2 degrees does not', () => {
    expect(dimsView(measureSketch(rect(0.8), true, parcel, street)!, street, rect(0.8)).edgeLengths).toBe(true);
    expect(dimsView(measureSketch(rect(2), true, parcel, street)!, street, rect(2)).edgeLengths).toBe(false);
  });

  it('a rectangle 7 degrees off the street keeps the labels and the disclaimer, and its extents differ from the edge lengths', () => {
    const r = rect(7);
    const { html, view } = render(r);
    expect(html).toContain('Street extent');
    expect(html).toContain('Depth extent');
    expect(view.edgeLengths).toBe(false);
    expect(html).toContain('not edge lengths');
    const edges = edgeLabels(r, null, true).map((l) => l.text);
    expect(edges).not.toContain(formatEdgeM(view.alongM));
    expect(edges).not.toContain(formatEdgeM(view.depthM));
  });

  it('uses east-west as the axis with no street frame, and never claims edge lengths for an open path or a non-rectangle', () => {
    const m = measureSketch(rect(0), true, parcel)!;
    expect(dimsView(m, null, rect(0)).edgeLengths).toBe(true);
    expect(dimsView(m, street, null).edgeLengths).toBe(false);
    expect(dimsView(m, street, ringAt([[0, 0], [10, 0], [10, 5], [0, 8]])).edgeLengths).toBe(false);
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
        notesOpen: false,
        onToggleNotes: () => {}, tilted: true,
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

  it('says Squared up for a squared snap', () => {
    expect(panel(closedSnap('squared'))).toMatch(/data-testid="snap-note"[^>]*>Squared up</);
    expect(snapNote('squared')).toBe('Squared up');
  });

  it('shows neither without a snap', () => {
    const html = panel({ kind: 'closed', buildingType: TYPE, mode: 'freehand', ring, suggestions: defaultSuggestions(), confirmed: false } as SketchState);
    expect(html).not.toContain('snap-note');
    expect(html).not.toContain('undo-snap');
  });

  it('puts the heading on its own line with the snap line directly under it, before the dims', () => {
    const html = panel(closedSnap('rectangle'));
    const head = html.match(/<div class="outline-head">(.*?)<\/div>/s)?.[1] ?? '';
    expect(head).toMatch(/^<h3>Outline \((<!-- -->)?freehand(<!-- -->)?\)<\/h3><p class="snap-line">/);
    expect(head).toContain('Snapped to rectangle');
    expect(head).toContain('Undo snap');
    expect(html.indexOf('outline-head')).toBeLessThan(html.indexOf('data-testid="measure"'));
    const between = html.slice(html.indexOf('data-testid="flag-summary"'), html.indexOf('data-testid="suggestions"'));
    expect(between).not.toContain('snap');
  });

  it('sits flush with the heading (no inset), 13px muted, with 4px gaps', () => {
    expect(css).toMatch(/\.sketch \.snap-line\s*\{[^}]*margin:\s*4px -8px 0 0;[^}]*font-size:\s*13px;[^}]*color:\s*var\(--muted\);/s);
    expect(css).toMatch(/\.snap-sep\s*\{[^}]*margin:\s*0 0 0 4px;/s);
    expect(css).toMatch(/\.panel-body\s*\{[^}]*padding:\s*\d+px 14px \d+px;/s);
  });

  it('gives Undo snap a 32px hit area without adding line height', () => {
    expect(css).toMatch(/\.sketch \.snap-line button\.link\s*\{[^}]*min-height:\s*32px;[^}]*margin:\s*-7px 0;/s);
    expect(css).toMatch(/\.sketch \.snap-line\s*\{[^}]*line-height:\s*18px;/s);
  });

  it('keeps the outline heading row from growing', () => {
    expect(css).toMatch(/\.sketch \.outline-head h3\s*\{[^}]*margin:\s*0;/s);
    expect(css).not.toMatch(/\.snap-row/);
  });
});

describe('panel spacing and drawing buttons', () => {
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
  const drawingHtml = renderToString(
    createElement(SketchPanel, {
      state: { kind: 'drawing', buildingType: TYPE, mode: 'polyline', points: ringAt([[10, 10], [20, 10], [20, 20]]) } as SketchState,
      dispatch: () => {},
      measure,
      footprint: null,
      zones: null,
      frame: null,
      notesOpen: false,
      onToggleNotes: () => {}, tilted: true,
    }),
  );

  it('leaves 16px between the Building type row and the Outline or Drawing heading', () => {
    expect(css).toMatch(/\.sketch \.type-row \+ h3,\s*\.sketch \.type-row \+ \.outline-head\s*\{[^}]*margin-top:\s*16px;/s);
  });

  it('spaces Undo, Close outline and Cancel sketch 8px apart', () => {
    expect(css).toMatch(/\.sketch \.row\s*\{[^}]*gap:\s*8px;/s);
  });

  it('makes Close outline primary blue and leaves Undo and Cancel as outline buttons', () => {
    expect(drawingHtml).toMatch(/<button type="button" class="primary" data-testid="close-outline"/);
    expect(drawingHtml).toMatch(/<button type="button" data-testid="undo"/);
    expect(drawingHtml.match(/class="primary"/g)).toHaveLength(1);
    expect(css).toMatch(/\.sketch \.row button\.primary\s*\{[^}]*background:\s*var\(--close-enabled-bg\);[^}]*border:\s*0;[^}]*color:\s*var\(--close-enabled-text\);/s);
  });

  it('gives a disabled Close outline a #EEF1F4 background, #8A939E text and no border, and the footer Confirm shares it', () => {
    expect(css).toMatch(/\.panel-actions button\.primary:disabled,\s*\.panel \.sketch \.row button\.primary:disabled\s*\{[^}]*background:\s*var\(--close-disabled-bg\);[^}]*border:\s*0;[^}]*color:\s*var\(--close-disabled-text\);/s);
    expect(css).toMatch(/\.panel-actions button\.primary\s*\{[^}]*background:\s*var\(--accent\);/s);
    expect(drawingHtml).toMatch(/data-testid="close-outline"[^>]*>/);
    expect(drawingHtml).not.toMatch(/data-testid="close-outline"[^>]*disabled/);
  });

  it('disables Close outline until there are three points', () => {
    const two = renderToString(
      createElement(SketchPanel, {
        state: { kind: 'drawing', buildingType: TYPE, mode: 'polyline', points: ringAt([[10, 10], [20, 10]]) } as SketchState,
        dispatch: () => {},
        measure,
        footprint: null,
        zones: null,
        frame: null,
        notesOpen: false,
        onToggleNotes: () => {}, tilted: true,
      }),
    );
    expect(two).toMatch(/data-testid="close-outline" disabled=""/);
  });
});

describe('notes behind one details link', () => {
  const drawing = (mode: 'polyline' | 'freehand'): SketchState => ({ kind: 'drawing', buildingType: TYPE, mode, points: ringAt([[10, 10], [20, 10], [20, 20]]) }) as SketchState;
  const render = (state: SketchState, notesOpen: boolean, fp: Footprint | null = null) =>
    renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: fp, zones: null, frame: null, notesOpen, onToggleNotes: () => {}, tilted: true }));
  const closedState = (confirmed = false) =>
    ({ kind: 'closed', buildingType: TYPE, mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed }) as SketchState;
  const fp: Footprint = { kind: 'ok', areaM2: 600, untrimmedAreaM2: 600, trimmed: false, rings: [ring] } as Footprint;
  const GFA_NOTE = 'GFA is footprint area × storeys';
  const GUESS_NOTE = 'Starting guesses, not planning rules';

  it('shows one details link once a type is chosen, and hides every note until it is opened', () => {
    const html = render(closedState(true), false, fp);
    expect(html.match(/data-testid="notes-toggle"/g)).toHaveLength(1);
    expect(html).toMatch(/data-testid="notes-toggle" aria-expanded="false"[^>]*>details</);
    expect(html).toMatch(/<button type="button" class="link" data-testid="notes-toggle"/);
    for (const text of ['data-testid="dims-note"', GFA_NOTE, GUESS_NOTE]) expect(html).not.toContain(text);
    expect(render(drawing('polyline'), false)).not.toContain('data-testid="dims-note"');
  });

  it('opens all of them behind the same link, which then reads less', () => {
    const html = render(closedState(true), true, fp);
    expect(html.match(/data-testid="notes-toggle"/g)).toHaveLength(1);
    expect(html).toMatch(/data-testid="notes-toggle" aria-expanded="true"[^>]*>less</);
    for (const text of ['data-testid="dims-note"', GFA_NOTE, GUESS_NOTE]) expect(html).toContain(text);
  });

  it('keeps the trimmed-mass caveat behind the same link', () => {
    const trimmed = { ...closedState(true), suggestions: { ...defaultSuggestions(), trim: true } } as SketchState;
    const tfp = { ...fp, trimmed: true } as Footprint;
    expect(render(trimmed, false, tfp)).not.toContain('internal walls');
    expect(render(trimmed, true, tfp)).toContain('internal walls');
  });

  it('has no link before a type is chosen, and the notes stay', () => {
    expect(render({ kind: 'needType' } as SketchState, false)).not.toContain('notes-toggle');
    expect(notesCollapsed({ kind: 'needType' } as SketchState, false)).toBe(false);
    expect(notesCollapsed({ kind: 'none' } as SketchState, false)).toBe(false);
    expect(notesCollapsed(closedState(), false)).toBe(true);
    expect(notesCollapsed(closedState(), true)).toBe(false);
    expect(notesCollapsed(drawing('polyline'), false)).toBe(true);
  });

  it('collapses the Codes only note in App behind the same state', () => {
    const app = readFileSync(join(__dirname, 'App.tsx'), 'utf8');
    expect(app).toContain('notesCollapsed(sketch.state, notesOpen)');
    expect(app).toContain('<CodesNote />');
    expect(renderToString(createElement(CodesNote))).toContain('Codes only, from the point clicked');
  });
});

describe('Mass stat row', () => {
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
  const state = { kind: 'closed', buildingType: TYPE, mode: 'polyline', ring, suggestions: { ...defaultSuggestions(), trim: true }, confirmed: true } as SketchState;
  const fp = { kind: 'ok', areaM2: 600, untrimmedAreaM2: 650, trimmed: true, rings: [ring] } as Footprint;
  const html = renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: fp, zones: null, frame: null, notesOpen: false, onToggleNotes: () => {}, tilted: true }));
  const mass = html.slice(html.indexOf('data-testid="mass"'));

  it('shows Footprint, Height and GFA in that order with the existing test ids, and no Untrimmed or Total height', () => {
    expect(mass.indexOf('<dt>Footprint</dt>')).toBeLessThan(mass.indexOf('<dt>Height</dt>'));
    expect(mass.indexOf('<dt>Height</dt>')).toBeLessThan(mass.indexOf('<dt>GFA</dt>'));
    expect(mass).toMatch(/data-testid="footprint-area"[^>]*>600 m²</);
    expect(mass).toMatch(/data-testid="total-height"[^>]*>12\.0 m</);
    expect(mass).toMatch(/data-testid="gfa"[^>]*>2,400 m²</);
    expect(html).not.toContain('untrimmed-area');
    expect(html).not.toContain('Total height');
    expect(mass.match(/<dt>/g)).toHaveLength(3);
  });

  it('is a 3-column grid with 12px muted labels over 15px semibold values', () => {
    expect(css).toMatch(/dl\[data-testid='mass'\]\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*1fr\);/s);
    expect(css).toMatch(/dl\[data-testid='mass'\] dt\s*\{[^}]*font-size:\s*12px;[^}]*color:\s*var\(--muted\);/s);
    expect(css).toMatch(/dl\[data-testid='mass'\] dd\s*\{[^}]*font-size:\s*15px;[^}]*font-weight:\s*600;/s);
  });

  it('keeps Untrimmed in the pre-confirm footprint list when Trim is on', () => {
    const pre = renderToString(createElement(SketchPanel, { state: { ...state, confirmed: false } as SketchState, dispatch: () => {}, measure, footprint: fp, zones: null, frame: null, notesOpen: false, onToggleNotes: () => {}, tilted: true }));
    expect(pre).toContain('untrimmed-area');
    expect(pre).toMatch(/Footprint(<!-- -->)? \(trimmed\)/);
  });
});

describe('building type row', () => {
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
  const closed = { kind: 'closed', buildingType: 'multi-storey-apartment', mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed: true } as SketchState;
  const html = panel(closed);
  const row = html.match(/<div class="type-row" data-testid="building-type">(.*?)<\/strong><\/div>/s)?.[1] ?? '';

  it('puts the caption and the change and details links on one row, with the value on the next line', () => {
    const caption = row.match(/<div class="type-caption">(.*?)<\/div>/s)?.[1] ?? '';
    expect(caption).toMatch(/^<span class="muted">Building type<\/span><span class="type-actions">/);
    expect(caption).toContain('data-testid="change-type"');
    expect(caption).toContain('data-testid="notes-toggle"');
    expect(caption.indexOf('change-type')).toBeLessThan(caption.indexOf('notes-toggle'));
    expect(caption).not.toContain('<strong');
    expect(row).toMatch(/<\/div><strong class="type-value"/);
    expect(html).toContain('data-testid="building-type"');
  });

  it('shows the value in its own strong element, never inside the caption row', () => {
    expect(html).toMatch(/<strong class="type-value">[^<]+<\/strong>/);
  });

  it('styles the caption as a space-between flex row and the value as 14px semibold on one line', () => {
    expect(css).toMatch(/\.type-caption\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*space-between;/s);
    expect(css).toMatch(/\.type-value\s*\{[^}]*display:\s*block;[^}]*font-size:\s*14px;[^}]*font-weight:\s*600;[^}]*white-space:\s*nowrap;/s);
    expect(css).toMatch(/\.muted\s*\{[^}]*font-size:\s*12px;/s);
  });
});

describe('measure basis line', () => {
  const closed = { kind: 'closed', buildingType: TYPE, mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed: false } as SketchState;
  const drawing = { kind: 'drawing', buildingType: TYPE, mode: 'polyline', points: ringAt([[10, 10], [20, 10], [20, 20]]) } as SketchState;
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');

  it('is present under the rows whenever the measure block is shown, with notes collapsed or open', () => {
    for (const state of [closed, drawing]) {
      const html = panel(state);
      expect(html).toContain('data-testid="measure"');
      expect(html).toMatch(/<\/dl><p class="muted" data-testid="measure-basis">Measured along the street edge<\/p>/);
    }
    const open = renderToString(createElement(SketchPanel, { state: closed, dispatch: () => {}, measure, footprint: null, zones: null, frame: null, notesOpen: true, onToggleNotes: () => {}, tilted: true }));
    expect(open).toContain('data-testid="measure-basis"');
    expect(MEASURE_BASIS_COPY).toBe('Measured along the street edge');
  });

  it('is absent when there is no measure block', () => {
    const html = renderToString(createElement(SketchPanel, { state: closed, dispatch: () => {}, measure: null, footprint: null, zones: null, frame: null, notesOpen: false, onToggleNotes: () => {}, tilted: true }));
    expect(html).not.toContain('measure-basis');
  });

  it('is 12px secondary via the muted class', () => {
    expect(css).toMatch(/\.muted\s*\{[^}]*color:\s*var\(--muted\);[^}]*font-size:\s*12px;/s);
  });
});

describe('GFA row spacing', () => {
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');

  it('leaves 16px from the mass numbers to the footer divider when no note follows, and changes no footer padding', () => {
    expect(css).toMatch(/dl\[data-testid='mass'\]:last-child\s*\{[^}]*margin-bottom:\s*14px;/s);
    expect(css).toMatch(/\.panel-body\s*\{[^}]*padding:\s*4px 14px 2px;/s);
    expect(css).toMatch(/\.panel-actions\s*\{[^}]*padding:\s*16px;[^}]*border-top:\s*1px solid #E3E6EA;/s);
  });

  it('puts 8px above the box height note and keeps 16px from it to the footer divider', () => {
    expect(css).toMatch(/p\[data-testid='box-height-note'\]\s*\{[^}]*margin:\s*8px 0 1px;/s);
    expect(css).toMatch(/p\[data-testid='box-height-note'\]:last-child\s*\{[^}]*margin-bottom:\s*14px;/s);
    expect(css).toMatch(/\.panel-body\s*\{[^}]*padding:\s*4px 14px 2px;/s);
  });

  it('puts the mass block last in the suggestions when the notes paragraph is hidden', () => {
    const state = { kind: 'closed', buildingType: TYPE, mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed: true } as SketchState;
    const fp: Footprint = { kind: 'ok', rings: [ring], areaM2: 600, untrimmedAreaM2: 600, trimmed: false };
    const html = renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: fp, zones: null, frame: null, notesOpen: false, onToggleNotes: () => {}, tilted: true }));
    expect(html).toMatch(/data-testid="gfa"[^>]*>[^<]*<\/dd><\/div><\/dl><\/div>/);
  });
});

describe('3D box mode panel', () => {
  const boxPanel = (state: SketchState, tilted: boolean, fp: Footprint | null = null) =>
    renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: fp, zones: null, frame: null, notesOpen: false, onToggleNotes: () => {}, tilted }));
  const idle = (mode: 'polyline' | 'freehand' | 'box') => ({ kind: 'idle', buildingType: TYPE, mode } as SketchState);
  const box = (over: object = {}) => ({ type: 'box', heightM: 9, widthM: 20, lengthM: 10, confidence: 0.9, pending: false, ...over });
  const closedBox = (b: object | undefined, confirmed: boolean) =>
    ({ kind: 'closed', buildingType: TYPE, mode: 'box', ring, suggestions: { ...defaultSuggestions(), storeys: 3, floorHeightM: 3, edited: { storeys: true, floorHeightM: true } }, confirmed, ...(b ? { box: b } : {}) }) as SketchState;
  const fp = { kind: 'ok', areaM2: 200, untrimmedAreaM2: 200, trimmed: false, rings: [ring] } as Footprint;

  it('adds a third radio, 3D sketch, after Polyline and Freehand', () => {
    const html = boxPanel(idle('polyline'), true);
    const labels = [...html.matchAll(/role="radio"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(labels).toEqual(['Polyline', 'Freehand', '3D sketch']);
    expect(html).not.toContain('disabled');
  });

  it('disables 3D sketch with a short hint when the map is not tilted', () => {
    const html = boxPanel(idle('polyline'), false);
    expect(html).toMatch(/role="radio"[^>]*disabled=""[^>]*>3D sketch</);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toMatch(/data-testid="box-tilt-hint"[^>]*>Tilt the map to sketch in 3D</);
    expect(boxPanel(idle('polyline'), true)).not.toContain('box-tilt-hint');
  });

  it('shows the tilt hint instead of the draw hint when the map is flattened while idle in box mode', () => {
    const flat = boxPanel(idle('box'), false);
    expect(flat).toContain('Tilt the map to sketch in 3D');
    expect(flat).not.toContain('Sketch the building in perspective');
    const tilted = boxPanel(idle('box'), true);
    expect(tilted).toContain('Sketch the building in perspective');
    expect(tilted).not.toContain('Tilt the map');
  });

  it('phase 1 asks for the ground corners with no Skip height; phase 2 asks for one upright stroke and offers Skip height', () => {
    const one = boxPanel({ kind: 'drawing', buildingType: TYPE, mode: 'box', points: [] } as SketchState, true);
    expect(one).toContain('Draw round the ground corners');
    expect(one).not.toContain('Skip height');
    const two = boxPanel({ kind: 'drawing', buildingType: TYPE, mode: 'box', points: [], box: { footprint: ring } } as SketchState, true);
    expect(two).toContain('Now one upright stroke from a corner for the height');
    expect(two).toMatch(/data-testid="skip-height"[^>]*>Skip height</);
    expect(two).toContain('Cancel sketch');
  });

  it('puts the step instruction above the buttons, prefixed with the step', () => {
    const one = boxPanel({ kind: 'drawing', buildingType: TYPE, mode: 'box', points: [] } as SketchState, true);
    expect(one).toContain('Step 1 of 2 \u00B7 Draw round the ground corners');
    const two = boxPanel({ kind: 'drawing', buildingType: TYPE, mode: 'box', points: [], box: { footprint: ring } } as SketchState, true);
    expect(two).toContain('Step 2 of 2 \u00B7 Now one upright stroke from a corner for the height');
    for (const html of [one, two]) expect(html.indexOf('data-testid="box-hint"')).toBeLessThan(html.indexOf('Cancel sketch'));
    expect(two.indexOf('data-testid="box-hint"')).toBeLessThan(two.indexOf('data-testid="skip-height"'));
  });

  it('an ask shows the prompt with Build box and Outline only, before the measures', () => {
    const html = boxPanel(closedBox(box({ pending: true, lengthM: 30 }), false), true, fp);
    expect(html).toMatch(/data-testid="box-prompt"[^>]*><strong>Box, 20\.0 × 30\.0 × 9\.0 m\?<\/strong>/);
    expect(html).toMatch(/data-testid="box-accept"[^>]*>Build box</);
    expect(html).toMatch(/data-testid="box-decline"[^>]*>Outline only</);
    expect(html.indexOf('box-ask')).toBeLessThan(html.indexOf('data-testid="measure"'));
    expect(html.indexOf('Outline (3D sketch)')).toBeLessThan(html.indexOf('box-ask'));
  });

  it('a sketched courtyard asks Cut courtyard or Keep solid, with its size; no ask once answered', () => {
    const hole = ringAt([[5, 5], [11, 5], [11, 9], [5, 9]]);
    const asked = { ...(closedBox(box(), true) as object), holes: [hole], courtyard: 'ask' } as SketchState;
    const html = boxPanel(asked, true, fp);
    expect(html).toMatch(/data-testid="courtyard-prompt"[^>]*><strong>Courtyard drawn, 6\.0 × 4\.0 m\. Cut it out of the block\?<\/strong>/);
    expect(html).toMatch(/data-testid="courtyard-cut"[^>]*>Cut courtyard</);
    expect(html).toMatch(/data-testid="courtyard-solid"[^>]*>Keep solid</);
    const { courtyard: _ask, ...answered } = asked as SketchState & { courtyard?: string };
    expect(boxPanel(answered as SketchState, true, fp)).not.toContain('courtyard-ask');
    const src = readFileSync(join(__dirname, 'SketchPanel.tsx'), 'utf8');
    expect(src).toContain("dispatch({ type: 'courtyardCut' })");
    expect(src).toContain("dispatch({ type: 'courtyardSolid' })");
  });

  it('the buttons dispatch boxAccept and boxDecline', () => {
    const src = readFileSync(join(__dirname, 'SketchPanel.tsx'), 'utf8');
    expect(src).toContain("dispatch({ type: 'boxAccept' })");
    expect(src).toContain("dispatch({ type: 'boxDecline' })");
    expect(src).toContain("dispatch({ type: 'boxSkipHeight' })");
  });

  it('no ask row once the box is built, declined, or was never a box', () => {
    for (const s of [closedBox(box(), true), closedBox(undefined, false), closedBox(undefined, true)]) {
      const html = boxPanel(s, true, fp);
      expect(html).not.toContain('box-ask');
      expect(html).not.toContain('Build box');
    }
  });

  it('a built box shows the drawn storeys and floor-to-floor, the total height and the muted source line', () => {
    const html = boxPanel(closedBox(box(), true), true, fp);
    expect(html).toMatch(/data-testid="storeys"[^>]*value="3"/);
    expect(html).toMatch(/data-testid="floor-height"[^>]*value="3\.0"/);
    expect(html).toMatch(/data-testid="total-height"[^>]*>9\.0 m</);
    expect(html).toMatch(/data-testid="box-height-note"[^>]*>Height read from your upright stroke</);
  });

  it('reads from your stroke on a box, your value once the user edits it, and guess, edit me on a plain outline', () => {
    const html = boxPanel(closedBox(box(), true), true, fp);
    expect(html).toContain('from your stroke');
    expect(html).not.toContain('your value');
    const edited = boxPanel(closedBox(box({ edited: { storeys: true } }), true), true, fp);
    expect(edited.match(/from your stroke/g)).toHaveLength(1);
    expect(edited.match(/your value/g)).toHaveLength(1);
    const plain = { kind: 'closed', buildingType: TYPE, mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed: true } as SketchState;
    expect(boxPanel(plain, true, fp)).toContain('guess, edit me');
  });

  it('drops the source line once the storeys no longer match the drawn height, and for a plain outline', () => {
    const edited = closedBox(box(), true) as Extract<SketchState, { kind: 'closed' }>;
    const moved = { ...edited, suggestions: { ...edited.suggestions, storeys: 5 } } as SketchState;
    expect(boxPanel(moved, true, fp)).not.toContain('Height read from your upright stroke');
    expect(boxPanel(closedBox(undefined, true), true, fp)).not.toContain('Height read from your upright stroke');
  });

  it('shows the plain-words notice on a rejected box outline', () => {
    const rejected = { ...(closedBox(undefined, false) as object), notice: 'Not read as a box: the upright stroke must start at a corner.' } as SketchState;
    expect(boxPanel(rejected, true, fp)).toMatch(/data-testid="outline-notice"[^>]*>Not read as a box: the upright stroke must start at a corner\.</);
  });

  const rejectedState = (retry: boolean, over: object = {}) =>
    ({ ...(closedBox(undefined, false) as object), notice: 'Not read as a box: the upright stroke must go straight up.', ...(retry ? { retry: { footprint: ring } } : {}), ...over }) as SketchState;

  it('draws the reject notice as its own block, outside the snap row, with Try again for box rejects only', () => {
    const html = boxPanel(rejectedState(true, { snap: { original: ring, kind: 'rectangle' } }), true, fp);
    const snapRow = html.slice(html.indexOf('class="snap-line"'), html.indexOf('</p>', html.indexOf('class="snap-line"')));
    expect(snapRow).not.toContain('outline-notice');
    expect(snapRow).not.toContain('box-retry');
    expect(html).toMatch(/<div class="notice" role="status"><p data-testid="outline-notice">[^<]+<\/p><button[^>]*data-testid="box-retry"[^>]*>Try again</);
    expect(html.indexOf('snap-line')).toBeLessThan(html.indexOf('class="notice"'));
    expect(boxPanel(rejectedState(false), true, fp)).not.toContain('box-retry');
    expect(boxPanel(rejectedState(true, { confirmed: true }), true, fp)).not.toContain('box-retry');
    const src = readFileSync(join(__dirname, 'SketchPanel.tsx'), 'utf8');
    expect(src).toContain("dispatch({ type: 'boxRetry' })");
  });

  it('styles the notice from the theme tokens: 13px #1B2430 on #FFF4E5, 3px #B26A00 bar, 8px 12px padding, 8px gap', () => {
    const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
    const rule = css.match(/\.sketch \.notice \{([^}]*)\}/)![1];
    expect(rule).toContain('margin: var(--notice-gap) 0');
    expect(rule).toContain('padding: var(--notice-padding)');
    expect(rule).toContain('background: var(--notice-bg)');
    expect(rule).toContain('color: var(--notice-text)');
    expect(rule).toContain('border-left: var(--notice-bar-width) solid var(--notice-bar)');
    expect(rule).toContain('font-size: var(--notice-text-size)');
  });

  it('says what Confirm builds from the guesses, live, only in the reject outline state', () => {
    expect(formatConfirmBuilds(4, 3)).toBe('Confirm builds a 12.0 m box (4 \u00d7 3.0 m).');
    expect(formatConfirmBuilds(3, 3.25)).toBe('Confirm builds a 9.8 m box (3 \u00d7 3.3 m).');
    const html = boxPanel(rejectedState(true, { suggestions: defaultSuggestions() }), true, fp);
    expect(html).toMatch(/data-testid="confirm-builds"[^>]*>Confirm builds a 12\.0 m box \(4 × 3\.0 m\)\.</);
    const edited = rejectedState(true, { suggestions: { ...defaultSuggestions(), storeys: 5, floorHeightM: 3.2 } });
    expect(boxPanel(edited, true, fp)).toContain('Confirm builds a 16.0 m box (5 \u00d7 3.2 m).');
    for (const s of [closedBox(box(), true), closedBox(box({ pending: true }), false), closedBox(undefined, false), closedBox(undefined, true)]) {
      expect(boxPanel(s, true, fp)).not.toContain('confirm-builds');
    }
  });

  it('sets the Confirm builds line 12px #5B6672 with 8px clear of the footer divider, as the last thing in the suggestions', () => {
    const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
    expect(CONFIRM_BUILDS).toEqual({ text: '#5B6672', textPx: 12, clearanceAbovePx: 8 });
    for (const [name, value] of [['--confirm-builds-text', CONFIRM_BUILDS.text], ['--confirm-builds-size', `${CONFIRM_BUILDS.textPx}px`], ['--confirm-builds-clearance', `${CONFIRM_BUILDS.clearanceAbovePx}px`]]) expect(css).toContain(`${name}: ${value};`);
    expect(css).toMatch(/p\[data-testid='confirm-builds'\]\s*\{[^}]*font-size:\s*var\(--confirm-builds-size\);[^}]*color:\s*var\(--confirm-builds-text\);/s);
    expect(css).toMatch(/p\[data-testid='confirm-builds'\]:last-child\s*\{[^}]*margin-bottom:\s*calc\(var\(--confirm-builds-clearance\) - 2px\);/s);
    expect(css).toMatch(/\.panel-body\s*\{[^}]*padding:\s*4px 14px 2px;/s);
    const html = boxPanel(rejectedState(true, { suggestions: defaultSuggestions() }), true, fp);
    expect(html).toMatch(/data-testid="confirm-builds"[^>]*>[^<]*<\/p><\/div>/);
  });

  it('the footer Confirm is not rendered while the box question is open, and is back after Outline only', () => {
    const asked = closedBox(box({ pending: true }), false);
    expect(confirmVisible(asked)).toBe(false);
    const declined = sketchReducer(asked, { type: 'boxDecline' });
    expect(confirmVisible(declined)).toBe(true);
    const built = sketchReducer(asked, { type: 'boxAccept' });
    expect(confirmVisible(built)).toBe(false);
    expect(confirmVisible(closedBox(box(), true))).toBe(false);
    expect(confirmVisible(closedBox(undefined, false))).toBe(true);
    expect(confirmVisible(idle('box'))).toBe(false);
  });

  it('App renders Confirm through confirmVisible, with Build box the only primary in the ask', () => {
    const app = readFileSync(join(__dirname, 'App.tsx'), 'utf8');
    expect(app).toContain('{confirmVisible(sketch.state) && (');
    expect(app).not.toContain('box?.pending');
    expect(app).toContain('tilted={tilted}');
    const html = boxPanel(closedBox(box({ pending: true }), false), true, fp);
    expect(html.match(/class="primary"/g)).toHaveLength(1);
    expect(html).toMatch(/class="primary"[^>]*data-testid="box-accept"/);
    expect(html).not.toMatch(/data-testid="box-decline"[^>]*class="primary"|class="primary"[^>]*data-testid="box-decline"/);
  });
});

describe('3D sketch strokes panel', () => {
  const sc = scene({ altitudeM: 120, pitchDeg: 55, bearingDeg: 20 });
  const at = ([x, y]: [number, number], z = 0) => sc.screenOf([sc.lookAtM[0] + x, sc.lookAtM[1] + y], z);
  const stroke = (pts: { x: number; y: number }[]) =>
    captureStroke(
      pts.flatMap((p, i) => (i === 0 ? [p] : [...Array(20)].map((_, k) => ({ x: pts[i - 1].x + ((p.x - pts[i - 1].x) * (k + 1)) / 20, y: pts[i - 1].y + ((p.y - pts[i - 1].y) * (k + 1)) / 20 })))).map((s) => ({ screen: s, ground: sc.groundAt(s) })),
      sc.view,
    )!;
  const corners: [number, number][] = [[-5, -7], [5, -7], [5, 7], [-5, 7], [-5, -7]];
  const loop = stroke(corners.map((c) => at(c)));
  const upright = stroke([at(corners[0]), at(corners[0], 9)]);
  const panel = (strokes: CapturedStroke[]) =>
    renderToString(createElement(SketchPanel, { state: { kind: 'drawing', buildingType: TYPE, mode: 'box', points: [], strokes } as SketchState, dispatch: () => {}, measure, footprint: null, zones: null, frame: null, notesOpen: false, onToggleNotes: () => {}, tilted: true }));

  it('counts strokes, offers Undo stroke, and Build mass once a height is read', () => {
    const html = panel([loop, upright]);
    expect(html).toContain('2 strokes');
    expect(html).toMatch(/data-testid="undo-stroke"[^>]*>Undo stroke</);
    expect(html).toMatch(/data-testid="sketch-build"[^>]*>Build mass</);
  });

  it('without an upright it asks for one and offers the outline only', () => {
    const html = panel([loop]);
    expect(html).toContain('add an upright stroke for the height');
    expect(html).toMatch(/data-testid="sketch-build"[^>]*>Use outline</);
  });
});
