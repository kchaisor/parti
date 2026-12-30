import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApartmentsView } from './ApartmentsView';
import { CodesNote } from './CodesNote';
import { planApartments } from './lib/sketch/apartments';
import { openEntrances } from './lib/sketch/entrances';
import { SketchPanel } from './SketchPanel';
import { StandardsView } from './StandardsView';
import type { Footprint } from './lib/sketch/clip';
import { BUILDING_TYPES } from './lib/sketch/buildingTypes';
import { defaultSuggestions } from './lib/sketch/mass';
import { measureSketch } from './lib/sketch/measure';
import { MEASURE_BASIS_COPY, dimsNote, dimsView, notesCollapsed, outsideMessage, outsideTail, pointsWord, snapNote } from './lib/sketch/panelCopy';
import { parcelRect, ringAt } from './lib/sketch/testGeo';
import { rotate } from './lib/sketch/testShapes';
import { edgeLabels, formatEdgeM } from './lib/sketch/edgeLabels';
import type { FitPlan } from './lib/sketch/fitStandards';
import type { StandardsResult } from './lib/sketch/standardChecks';
import type { SketchState } from './lib/sketch/state';

const TYPE = BUILDING_TYPES[0].id;
const parcel = parcelRect(0, 0, 40, 60);
const ring = ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]);
const measure = measureSketch(ring, true, parcel)!;

const panel = (state: SketchState) =>
  renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: null, standards: null, frame: null, notesOpen: false, onToggleNotes: () => {} }));

describe('housing standards box', () => {
  const result: StandardsResult = {
    state: 'checked',
    code: { clause: '55', name: 'Clause 55', version: 'VC315' },
    checks: [
      { id: 'height', label: 'Height', status: 'over', detail: '12.0 m, 4 storeys.', sourceUrl: 'https://planning-schemes.app.planning.vic.gov.au/x' },
      { id: 'coverage', label: 'Site coverage', status: 'meets', detail: '25% of the lot.', sourceUrl: 'https://planning-schemes.app.planning.vic.gov.au/x' },
    ],
  };
  const box = (initialOpen: boolean, r: StandardsResult = result) => renderToString(createElement(StandardsView, { result: r, initialOpen }));

  it('collapsed names what misses in one line and hides the detail', () => {
    const html = box(false);
    expect(html).toContain('Misses: height.');
    expect(html).toContain('data-misses="true"');
    expect(html).toMatch(/aria-expanded="false"[^>]*>more</);
    expect(html).not.toContain('standards-detail');
  });

  it('expanded lists every check with its source, and says what is not covered', () => {
    const html = box(true);
    expect(html).toMatch(/aria-expanded="true"[^>]*>less</);
    expect(html).toContain('data-check="coverage"');
    expect(html).toContain('href="https://planning-schemes.app.planning.vic.gov.au/x"');
    expect(html).toContain('Overshadowing and overlooking are not checked');
    expect(html).toContain('Vicmap Property accuracy is about 0.1–25 m');
    expect(html).not.toContain('standards-summary');
  });

  it('offers Fit with what it would change, or says why it cannot', () => {
    const withFit = (fit: FitPlan | null) => renderToString(createElement(StandardsView, { result, fit }));
    expect(withFit({ kind: 'fit', form: { ring, storeys: 3 }, summary: '4 to 3 storeys.' })).toMatch(/data-testid="fit"[^>]*>Fit to standard<.*4 to 3 storeys\./);
    expect(withFit({ kind: 'cannot', reason: 'Too small.' })).toContain('Too small.');
    expect(withFit({ kind: 'cannot', reason: 'Too small.' })).not.toContain('data-testid="fit"');
    expect(withFit(null)).not.toContain('Fit to standard');
  });

  it('shows no verdict without a zone', () => {
    expect(box(false, { state: 'no-zone' })).toContain('Waiting for the zone.');
  });
});

describe('apartments box', () => {
  const box = (plan: ReturnType<typeof planApartments>, roof = false) => renderToString(createElement(ApartmentsView, { plan, entrances: plan.kind === 'ok' ? openEntrances(plan, undefined, 180).entrances : [], picked: false, shut: false, streetDeg: 180, useProblem: null, layout: undefined, preview: () => {}, pickedHome: null, pick: () => {}, turnCore: () => null, stuckCore: null, dispatch: () => {}, shown: true, setShown: () => {}, floor: 4, tallest: 4, setFloor: () => {}, roof, arranging: false, heads: [] })).replace(/<!-- -->/g, '');

  it('shows shops and townhouses apart from the apartments', () => {
    const outline = ringAt([[0, 0], [40, 0], [40, 18], [0, 18]]);
    const plan = planApartments(outline, [{ path: '', ring: outline, storeys: 4 }], 3);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    for (const use of ['shops', 'townhouses'] as const) {
      const { floors } = openEntrances(plan, undefined, 180, [{ floor: 1, use }]);
      const html = box({ ...plan, floors });
      expect(html).toContain(`data-testid="${use}">${floors[0].premises.length}<`);
      expect(html).toMatch(/data-testid="on-street">[^<]* \d+ of \d+ on the street side\./);
    }
  });

  it('puts the count, areas, loading, lifts, stairs and every apartment in the side bar', () => {
    const outline = ringAt([[0, 0], [40, 0], [40, 18], [0, 18]]);
    const plan = planApartments(outline, [{ path: '', ring: outline, storeys: 4 }], 3);
    if (plan.kind !== 'ok') throw new Error(plan.reason);
    const html = box(plan);
    const each = plan.floors[0].homes.length;
    expect(html).toContain(`data-testid="homes">${each * 4}<`);
    expect(html).toContain('Double loaded</strong>, wing 18.0 m deep');
    expect(html).toContain(`data-testid="stairs">${plan.stairs}<`);
    expect(html).toContain(`data-testid="lifts">${plan.lifts}<`);
    expect(html).toMatch(/data-testid="efficiency">\d\d%</);
    expect(html).toContain('Showing floor 4 of 4');
    expect(box(plan, true)).toContain('Roof on');
    expect(box(plan, true)).toContain('aria-label="Lift the roof off"');
    expect(html.match(/<tr>/g)).toHaveLength(each + 1 + 5);
    expect(html).toContain('Parti&#x27;s guesses');
    expect(html).toContain('South side, to the street, by a lobby');
    expect(html).toContain('Open both ends');
  });

  it('offers homes around stairs, and hides the corridor controls once they are on', () => {
    const outline = ringAt([[0, 0], [40, 0], [40, 14], [0, 14]]);
    const plans = [{}, { access: 'stairs' as const }].map((layout) => planApartments(outline, [{ path: '', ring: outline, storeys: 4 }], 3, layout));
    const [corridor, stairs] = plans.map((p) => box(p));
    expect(corridor).toContain('data-testid="places"');
    expect(corridor).toMatch(/aria-pressed="false">Around stairs</);
    expect(stairs).not.toContain('data-testid="places"');
    expect(stairs).toContain('<dt>Landing</dt>');
    expect(stairs).not.toContain('Double loaded');
  });

  it('gives the reason when there is no plan', () => {
    expect(box({ kind: 'none', reason: 'Too narrow.' })).toContain('Too narrow.');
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
    const html = renderToString(createElement(SketchPanel, { state: closedOf(r), dispatch: () => {}, measure: m, footprint: null, standards: null, frame: { ...street, edgeLengthM: 40 }, notesOpen: true, onToggleNotes: () => {} }));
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
    expect(html).toContain('Along street');
    expect(html).toContain('Depth from street');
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
        standards: null,
        frame: null,
        notesOpen: false,
        onToggleNotes: () => {},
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
    expect(snapNote({ kind: 'squared' })).toBe('Squared up');
    expect(snapNote({ kind: 'rectangle', lined: true })).toBe('Snapped to rectangle, in line with the site');
    expect(snapNote({ kind: 'turned', lined: true })).toBe('Lined up with the site');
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
    const between = html.slice(html.indexOf('data-testid="measure-basis"'), html.indexOf('data-testid="suggestions"'));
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
      standards: null,
      frame: null,
      notesOpen: false,
      onToggleNotes: () => {},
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

  it('gives a disabled Close outline a #EEF1F4 background, #8A939E text and no border, and leaves Confirm as it was', () => {
    expect(css).toMatch(/\.sketch \.row button\.primary:disabled\s*\{[^}]*background:\s*var\(--close-disabled-bg\);[^}]*border:\s*0;[^}]*color:\s*var\(--close-disabled-text\);/s);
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
        standards: null,
        frame: null,
        notesOpen: false,
        onToggleNotes: () => {},
      }),
    );
    expect(two).toMatch(/data-testid="close-outline" disabled=""/);
  });
});

describe('notes behind one details link', () => {
  const drawing = (mode: 'polyline' | 'freehand'): SketchState => ({ kind: 'drawing', buildingType: TYPE, mode, points: ringAt([[10, 10], [20, 10], [20, 20]]) }) as SketchState;
  const render = (state: SketchState, notesOpen: boolean, fp: Footprint | null = null) =>
    renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: fp, standards: null, frame: null, notesOpen, onToggleNotes: () => {} }));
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
  const html = renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: fp, standards: null, frame: null, notesOpen: false, onToggleNotes: () => {} }));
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
    const pre = renderToString(createElement(SketchPanel, { state: { ...state, confirmed: false } as SketchState, dispatch: () => {}, measure, footprint: fp, standards: null, frame: null, notesOpen: false, onToggleNotes: () => {} }));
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
    const open = renderToString(createElement(SketchPanel, { state: closed, dispatch: () => {}, measure, footprint: null, standards: null, frame: null, notesOpen: true, onToggleNotes: () => {} }));
    expect(open).toContain('data-testid="measure-basis"');
    expect(MEASURE_BASIS_COPY).toBe('Measured along the street edge');
  });

  it('is absent when there is no measure block', () => {
    const html = renderToString(createElement(SketchPanel, { state: closed, dispatch: () => {}, measure: null, footprint: null, standards: null, frame: null, notesOpen: false, onToggleNotes: () => {} }));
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
    expect(css).toMatch(/\.panel-actions\s*\{[^}]*padding:\s*16px;[^}]*border-top:\s*1px solid var\(--rule\);/s);
  });

  it('puts the mass block last in the suggestions when the notes paragraph is hidden', () => {
    const state = { kind: 'closed', buildingType: TYPE, mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed: true } as SketchState;
    const fp: Footprint = { kind: 'ok', rings: [ring], areaM2: 600, untrimmedAreaM2: 600, trimmed: false };
    const html = renderToString(createElement(SketchPanel, { state, dispatch: () => {}, measure, footprint: fp, standards: null, frame: null, notesOpen: false, onToggleNotes: () => {} }));
    expect(html).toMatch(/data-testid="gfa"[^>]*>[^<]*<\/dd><\/div><\/dl><\/div>/);
  });
});
