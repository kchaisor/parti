import { describe, expect, it } from 'vitest';
import type { PolygonGeometry } from '../geo';
import { addCut, blocksOf, cornerCuts, type Split } from './blocks';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { checkForm, fitToStandards, type FitLot, type FittedForm } from './fitStandards';
import { measureSketch, polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { parcelEdges } from './streetEdge';
import { ORIGIN, parcelRect, ringAt } from './testGeo';

// A 20 × 40 m lot with its street to the south.
const sides = [parcelRect(-20, 0, 0, 40), parcelRect(20, 0, 40, 40)];
const rear = parcelRect(0, 40, 20, 80);
const parcel = parcelRect(0, 0, 20, 40);
const box = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const lotOf = (kind: FitLot['kind'], zone: string, over: Partial<FitLot> = {}, neighbours: PolygonGeometry[] = [...sides, rear]): FitLot => {
  const p = over.parcel ?? parcel;
  return { kind, zones: [zone], parcel: p, edges: parcelEdges(p, neighbours), floorHeightM: 3, trim: false, ...over };
};
const form = (ring: Metres[], storeys: number): FittedForm => ({ ring: ringAt(ring), storeys });
const metres = (f: FittedForm) => f.ring.map(localProjector(ORIGIN).project);
const bounds = (f: FittedForm) => {
  const [xs, ys] = [metres(f).map((p) => p[0]), metres(f).map((p) => p[1])];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const overs = (f: FittedForm, lot: FitLot) => {
  const r = checkForm(f, lot);
  return r.state === 'no-zone' ? ['no-zone'] : r.checks.filter((c) => c.status === 'over').map((c) => c.id);
};
function fitted(start: FittedForm, lot: FitLot): FittedForm {
  const plan = fitToStandards(start, lot);
  if (plan?.kind !== 'fit') throw new Error(`no fit: ${JSON.stringify(plan)}`);
  expect(overs(plan.form, lot)).toEqual([]);
  expect(measureSketch(plan.form.ring, true, lot.parcel)?.within).toBe(true);
  return plan.form;
}
const close = (got: number[], want: number[]) => got.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(0.03));

describe('fitToStandards', () => {
  it('has nothing to offer a building that misses nothing, or before the zone is known', () => {
    expect(fitToStandards(form(box(3, 6, 17, 30), 2), lotOf('townhouses', 'GRZ'))).toBeNull();
    expect(fitToStandards(form(box(1, 6, 19, 30), 3), lotOf('townhouses', 'GRZ', { zones: null }))).toBeNull();
    // Only a "check by hand" here.
    expect(fitToStandards(form(box(3, 2, 17, 30), 2), lotOf('townhouses', 'GRZ'))).toBeNull();
  });

  it('pulls in only the walls that are too close, just far enough', () => {
    const after = fitted(form(box(1, 6, 16, 30), 3), lotOf('townhouses', 'GRZ'));
    close(bounds(after), [3, 6, 16, 30]);
    expect(after.storeys).toBe(3);
  });

  it('lowers storeys to the zone limit and leaves the walls alone', () => {
    const start = form(box(5, 6, 15, 30), 5);
    const after = fitted(start, lotOf('apartments', 'GRZ'));
    expect(after.storeys).toBe(3);
    expect(after.ring).toBe(start.ring);
    expect(fitToStandards(start, lotOf('apartments', 'GRZ'))).toMatchObject({ summary: '5 to 3 storeys.' });
  });

  it('uses the mid-rise figures, with more from the street and from a south boundary', () => {
    close(bounds(fitted(form(box(2, 2, 18, 38), 4), lotOf('apartments', 'RGZ'))), [4.5, 4.5, 15.5, 35.5]);
    const streetNorth = lotOf('apartments', 'RGZ', {}, [...sides, parcelRect(0, -40, 20, 0)]);
    close(bounds(fitted(form(box(2, 2, 18, 38), 4), streetNorth)), [4.5, 6, 15.5, 35.5]);
  });

  it('pulls the rear wall in when the building covers too much', () => {
    const lot = lotOf('house', 'NRZ');
    const after = fitted(form(box(2, 4, 18, 38), 1), lot);
    close(bounds(after).slice(0, 3), [2, 4, 18]);
    expect(polygonAreaM2(after.ring)).toBeLessThanOrEqual(480.01);
    expect(polygonAreaM2(after.ring)).toBeGreaterThan(479);
  });

  it('keeps a low wall on the boundary and moves a tall one off it', () => {
    expect(fitToStandards(form(box(0.02, 6, 10, 20), 1), lotOf('house', 'GRZ'))).toBeNull();
    close(bounds(fitted(form(box(0.02, 6, 10, 20), 2), lotOf('house', 'GRZ'))), [1.72, 6, 10, 20]);
  });

  it('brings an outline that crosses the boundary back in, unless Trim is on', () => {
    close(bounds(fitted(form(box(-1, 8, 14, 42), 2), lotOf('townhouses', 'GRZ'))), [1.72, 8, 14, 38.28]);
    // Over the street only. Parti can't see the neighbours' front walls, so it stops at the boundary.
    close(bounds(fitted(form(box(5, -2, 15, 20), 2), lotOf('townhouses', 'GRZ'))), [5, 0.03, 15, 20]);
    expect(fitToStandards(form(box(5, -2, 15, 20), 2), lotOf('townhouses', 'GRZ', { trim: true }))).toBeNull();
  });

  it('slices a stepped or curved side back when one wall cannot slide past the next', () => {
    const steps: Metres[] = [[4, 6], [16, 6], [16, 30], [2, 30], [2, 20], [1, 20], [1, 19], [4, 19]];
    fitted(form(steps, 3), lotOf('townhouses', 'GRZ'));
    const curve = Array.from({ length: 20 }, (_, i): Metres => [10 + 9 * Math.cos((i * Math.PI) / 10), 18 + 12 * Math.sin((i * Math.PI) / 10)]);
    const after = fitted(form(curve, 3), lotOf('townhouses', 'GRZ'));
    expect(after.ring.length).toBeGreaterThan(8);
  });

  it('gives up storeys on a narrow lot, and says so when nothing works', () => {
    const narrow = parcelRect(0, 0, 8, 40);
    const plan = fitToStandards(form(box(0.5, 6, 7.5, 30), 4), lotOf('apartments', 'RGZ', { parcel: narrow }, [parcelRect(-20, 0, 0, 40), parcelRect(8, 0, 28, 40), parcelRect(0, 40, 8, 80)]));
    // Too narrow for four storeys; two need less from the side.
    expect(plan).toMatchObject({ kind: 'fit', form: { storeys: 2 } });
    const sliver = parcelRect(0, 0, 4, 40);
    expect(fitToStandards(form(box(0.5, 6, 3.9, 30), 2), lotOf('house', 'GRZ', { parcel: sliver }, [parcelRect(-20, 0, 0, 40), parcelRect(4, 0, 28, 40), parcelRect(0, 40, 4, 80)]))?.kind).toBe('cannot');
  });

  describe('with blocks', () => {
    const l: Metres[] = [[3, 6], [17, 6], [17, 16], [11, 16], [11, 34], [3, 34]];
    const at = (storeys: number[]): FittedForm => {
      const ring = ringAt(l);
      let split = cornerCuts(ring, { storeys: 1 }).reduce<Split>(addCut, { storeys: 1 });
      let i = 0;
      const fill = (s: Split): Split => ('cut' in s ? { ...s, left: fill(s.left), right: fill(s.right) } : { storeys: storeys[i++] });
      split = fill(split);
      return { ring, split, storeys: Math.max(...storeys) };
    };

    it('lowers only the blocks over the limit', () => {
      const after = fitted(at([2, 5, 1]), lotOf('apartments', 'GRZ'));
      expect(blocksOf(after.ring, after.split!).map((b) => b.storeys)).toEqual([2, 3, 1]);
      expect(after.storeys).toBe(3);
    });

    it('lowers a tall block set behind a low one, because pulling the outline cannot move it', () => {
      const ring = ringAt(box(2, 6, 12, 30));
      const [a, b] = ringAt([[3, 0], [3, 40]]);
      const start = { ring, split: { cut: [a, b], left: { storeys: 1 }, right: { storeys: 3 } } as Split, storeys: 3 };
      const after = fitted(start, lotOf('house', 'GRZ'));
      expect(after.ring).toBe(ring);
      expect(blocksOf(after.ring, after.split!).map((x) => x.storeys)).toEqual([1, 2]);
    });

    it('drops a thin block that sits wholly in the setback, and reports the tallest one left', () => {
      const [a, b] = ringAt([[3, 0], [3, 40]]);
      const start = { ring: ringAt(box(2, 6, 12, 30)), split: { cut: [a, b], left: { storeys: 3 }, right: { storeys: 1 } } as Split, storeys: 3 };
      expect(fitted(start, lotOf('house', 'GRZ')).storeys).toBe(1);
      expect(fitToStandards(start, lotOf('house', 'GRZ'))).toMatchObject({ summary: 'Removes 1 block, footprint 240 m² to 190 m².' });
    });
  });

  it('holds over many shapes: every figure met, never bigger, never taller', () => {
    let seed = 7;
    const rnd = (lo: number, hi: number) => lo + (hi - lo) * ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const count = { fit: 0, cannot: 0, none: 0 };
    const angled: PolygonGeometry = { type: 'Polygon', coordinates: [ringAt([[0, 0], [24, 3], [22, 42], [-2, 38], [0, 0]])] };
    for (let k = 0; k < 240; k++) {
      const tilt = rnd(-0.12, 0.12);
      const [cx, cy, w, h] = [rnd(7, 13), rnd(14, 26), rnd(3, 11), rnd(5, 19)];
      const raw: Metres[] = k % 3 ? box(-w, -h, w, h) : [[-w, -h], [w, -h], [w, 0], [0, 0], [0, h], [-w, h]];
      const turned = raw.map(([x, y]): Metres => [cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)]);
      const kind = (['house', 'townhouses', 'apartments'] as const)[k % 3];
      const zone = ['NRZ', 'GRZ', 'HCTZ', 'RGZ', 'MUZ', 'TZ'][Math.floor(rnd(0, 5.99))];
      const useAngled = k % 2 === 0;
      const lot = useAngled ? lotOf(kind, zone, { parcel: angled, edges: parcelEdges(angled, []).map((e, i) => ({ ...e, street: i === 0 })) }) : lotOf(kind, zone);
      const start = form(k % 4 < 2 ? turned : [...turned].reverse(), 1 + Math.floor(rnd(0, 6)));
      const plan = fitToStandards(start, lot);
      count[plan?.kind ?? 'none']++;
      if (plan?.kind !== 'fit') continue;
      expect(overs(plan.form, lot).filter((id) => id !== 'plate')).toEqual([]);
      expect(plan.form.storeys).toBeLessThanOrEqual(start.storeys);
      expect(polygonAreaM2(plan.form.ring)).toBeLessThanOrEqual(polygonAreaM2(start.ring) + 0.01);
      expect(measureSketch(plan.form.ring, true, lot.parcel)?.within).toBe(true);
      expect(fitToStandards(plan.form, lot)).toBeNull();
    }
    expect(count.fit).toBeGreaterThan(100);
    expect(count.cannot).toBeLessThan(count.fit / 5);
  });
});

describe('applying Fit', () => {
  const run = (actions: DesignAction[]) => actions.reduce<Design>(designReducer, initialDesign);

  it('is one undo step, and only happens when asked', () => {
    const corners = ringAt(box(1, 6, 16, 30)).map((point): DesignAction => ({ type: 'addVertex', point }));
    const drawn = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: 'townhouses' }, { type: 'setMode', mode: 'polyline' }, ...corners, { type: 'finish' }, { type: 'setStoreys', value: 5 }]);
    if (drawn.sketch.kind !== 'closed') throw new Error('not closed');
    const plan = fitToStandards({ ring: drawn.sketch.ring, storeys: drawn.sketch.suggestions.storeys }, lotOf('townhouses', 'GRZ'));
    if (plan?.kind !== 'fit') throw new Error('no fit');
    const after = designReducer(drawn, { type: 'applyFit', form: plan.form });
    expect(after.sketch).toMatchObject({ kind: 'closed', ring: plan.form.ring, suggestions: { storeys: 3, edited: { storeys: true } } });
    expect(designReducer(after, { type: 'undo' }).sketch).toMatchObject({ ring: drawn.sketch.ring, suggestions: { storeys: 5 } });
  });
});
