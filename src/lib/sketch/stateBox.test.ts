import { describe, expect, it } from 'vitest';
import { formatBoxPrompt, type BoxRead, type BoxRecognition } from './boxSketch';
import { edgeLabels, formatEdgeM, ringEdgeLengthM } from './edgeLabels';
import { BUILDING_TYPES } from './buildingTypes';
import { DEFAULT_FLOOR_HEIGHT_M } from './mass';
import { STROKE_TOO_SMALL, initialSketch, sketchReducer, type SketchAction, type SketchState } from './state';
import { at, ringAt } from './testGeo';
import type { Metres } from './projection';

const TYPE = BUILDING_TYPES[0].id;
const run = (actions: SketchAction[], from: SketchState = initialSketch) => actions.reduce(sketchReducer, from);
type Closed = Extract<SketchState, { kind: 'closed' }>;
type Drawing = Extract<SketchState, { kind: 'drawing' }>;

const corners: Metres[] = [[0, 0], [20, 0], [20, 10], [0, 10]];
const loop = (): SketchAction[] => {
  const pts: Metres[] = [];
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4];
    for (let k = 0; k < 10; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / 10, a[1] + ((b[1] - a[1]) * k) / 10]);
  });
  pts.push(corners[0]);
  const [first, ...rest] = pts.map(([x, y]) => at(x, y));
  return [{ type: 'strokeStart', point: first }, ...rest.map((point): SketchAction => ({ type: 'strokeMove', point })), { type: 'strokeEnd' }];
};
const strokeLoop = () => loop().flatMap((a) => (a.type === 'strokeStart' || a.type === 'strokeMove' ? [a.point] : []));

const boxMode: SketchAction[] = [{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'setMode', mode: 'box' }];
const phaseTwo = () => run(loop(), run(boxMode));

const read = (confidence: number, heightM = 9): BoxRead => ({
  kind: 'box',
  ring: ringAt(corners),
  snap: 'rectangle',
  corner: 0,
  widthM: 20,
  lengthM: 10,
  heightM,
  confidence,
  cues: { footprint: 1, corner: 1, vertical: 1, straight: 1 },
});
const boxRead = (recognition: BoxRecognition): SketchAction => ({ type: 'boxRead', recognition, fallback: strokeLoop() });
const accepted = (heightM = 9) => run([boxRead(read(0.95, heightM))], phaseTwo());
const asked = () => run([boxRead(read(0.6))], phaseTwo());
const closed = (s: SketchState) => s as Closed;

describe('box mode, first stroke', () => {
  it('can be chosen from idle only', () => {
    const idle = run(boxMode);
    expect(idle).toMatchObject({ kind: 'idle', mode: 'box' });
    const drawing = run([{ type: 'strokeStart', point: at(0, 0) }], idle);
    expect(sketchReducer(drawing, { type: 'setMode', mode: 'freehand' })).toBe(drawing);
  });

  it('collects the ground stroke like freehand and then waits for the upright with the footprint as the phase marker', () => {
    const idle = run(boxMode);
    const mid = run(loop().slice(0, 5), idle) as Drawing;
    expect(mid).toMatchObject({ kind: 'drawing', mode: 'box' });
    expect(mid.points).toHaveLength(5);
    expect(mid.box).toBeUndefined();
    const s = phaseTwo() as Drawing;
    expect(s).toMatchObject({ kind: 'drawing', mode: 'box', points: [] });
    expect(s.box?.footprint).toHaveLength(4);
  });

  it('behaves like freehand when the first stroke is too small', () => {
    const s = run([{ type: 'strokeStart', point: at(0, 0) }, { type: 'strokeMove', point: at(0.1, 0) }, { type: 'strokeEnd' }], run(boxMode));
    expect(s).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'box', notice: STROKE_TOO_SMALL });
  });

  it('ignores ground stroke actions during the upright phase', () => {
    const s = phaseTwo();
    for (const a of [{ type: 'strokeStart', point: at(1, 1) }, { type: 'strokeMove', point: at(2, 2) }, { type: 'strokeEnd' }] as SketchAction[]) {
      expect(sketchReducer(s, a)).toBe(s);
    }
  });

  it('Escape in either phase returns to idle in box mode', () => {
    expect(run([{ type: 'cancel' }], phaseTwo())).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'box' });
    expect(run([{ type: 'strokeStart', point: at(0, 0) }, { type: 'cancel' }], run(boxMode))).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'box' });
  });

  it('skipping the height gives a normal unconfirmed outline with the snap kept', () => {
    const s = closed(run([{ type: 'boxSkipHeight' }], phaseTwo()));
    expect(s).toMatchObject({ kind: 'closed', mode: 'box', confirmed: false });
    expect(s.box).toBeUndefined();
    expect(s.ring).toHaveLength(4);
    expect(s.suggestions.edited).toEqual({ storeys: false, floorHeightM: false });
    const idle = run(boxMode);
    expect(sketchReducer(idle, { type: 'boxSkipHeight' })).toBe(idle);
  });
});

describe('boxRead', () => {
  it('accept: a confirmed ring, the drawn storeys and floor height marked edited, and the read height', () => {
    const s = closed(accepted(9));
    expect(s).toMatchObject({ kind: 'closed', mode: 'box', confirmed: true });
    expect(s.ring).toEqual(ringAt(corners));
    expect(s.suggestions).toMatchObject({ storeys: 3, floorHeightM: 3, edited: { storeys: true, floorHeightM: true } });
    expect(s.box).toEqual({ heightM: 9, widthM: 20, lengthM: 10, confidence: 0.95, pending: false });
  });

  it('keeps storeys × floor-to-floor at the drawn height', () => {
    const { storeys, floorHeightM } = closed(accepted(10.7)).suggestions;
    expect(storeys).toBe(4);
    expect(storeys * floorHeightM).toBeCloseTo(10.7, 0);
    expect(Math.abs(storeys * floorHeightM - 10.7)).toBeLessThanOrEqual(0.05 * storeys);
    expect(DEFAULT_FLOOR_HEIGHT_M).toBe(3);
  });

  it('ask: the same ring and suggestions but unconfirmed and pending', () => {
    const s = closed(asked());
    expect(s).toMatchObject({ kind: 'closed', mode: 'box', confirmed: false });
    expect(s.box).toMatchObject({ pending: true, heightM: 9 });
    expect(s.suggestions.edited.storeys).toBe(true);
  });

  it('reject: an unconfirmed outline from the fallback stroke with a plain-words notice and no box', () => {
    const s = closed(run([boxRead({ kind: 'notBox', reason: 'upright-far-from-corner' })], phaseTwo()));
    expect(s).toMatchObject({ kind: 'closed', mode: 'box', confirmed: false, notice: 'Not read as a box: the upright stroke must start at a corner.' });
    expect(s.box).toBeUndefined();
    expect(s.ring).toHaveLength(4);
    expect(s.suggestions.edited).toEqual({ storeys: false, floorHeightM: false });
  });

  it('reject: a recognised box below the minimum confidence is also an outline', () => {
    const s = closed(run([boxRead(read(0.1))], phaseTwo()));
    expect(s.box).toBeUndefined();
    expect(s.confirmed).toBe(false);
    expect(s.notice).toMatch(/^Not read as a box/);
  });

  it('reject keeps the squared outline and its Undo snap like freehand', () => {
    const skew: Metres[] = [[0, 0], [20, 0.4], [20.3, 10], [0, 10]];
    const stroke = [...skew, skew[0]].flatMap((a, i, all) => (i === all.length - 1 ? [at(...a)] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => at(a[0] + ((all[i + 1][0] - a[0]) * k) / 10, a[1] + ((all[i + 1][1] - a[1]) * k) / 10))));
    const s = closed(run([{ type: 'boxRead', recognition: { kind: 'notBox', reason: 'above-horizon' }, fallback: stroke }], phaseTwo()));
    expect(s.snap).toBeDefined();
    const undone = closed(run([{ type: 'undoSnap' }], s));
    expect(undone.ring).toEqual(s.snap!.original);
    expect(undone.snap).toBeUndefined();
  });

  it('a fallback that cannot make an outline goes back to idle with the too-small notice', () => {
    const s = run([{ type: 'boxRead', recognition: { kind: 'notBox', reason: 'upright-too-short' }, fallback: [at(0, 0), at(0.1, 0)] }], phaseTwo());
    expect(s).toMatchObject({ kind: 'idle', mode: 'box', notice: STROKE_TOO_SMALL });
  });

  it('boxRetry: goes back to the upright stroke on the same footprint, with no new footprint stroke', () => {
    const rejected = closed(run([boxRead({ kind: 'notBox', reason: 'upright-not-vertical' })], phaseTwo()));
    expect(rejected.retry).toEqual({ footprint: rejected.ring });
    const s = run([{ type: 'boxRetry' }], rejected);
    expect(s).toEqual({ kind: 'drawing', buildingType: TYPE, mode: 'box', points: [], box: { footprint: rejected.ring } });
    const again = run([boxRead(read(0.95))], s);
    expect(closed(again)).toMatchObject({ confirmed: true, box: { pending: false } });
  });

  it('boxRetry: a low-confidence read also offers it, and a squared footprint keeps its snap', () => {
    const lowRead = closed(run([boxRead(read(0.1))], phaseTwo()));
    expect(lowRead.retry).toBeDefined();
    const skew: Metres[] = [[0, 0], [20, 0.4], [20.3, 10], [0, 10]];
    const stroke = [...skew, skew[0]].flatMap((a, i, all) => (i === all.length - 1 ? [at(...a)] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => at(a[0] + ((all[i + 1][0] - a[0]) * k) / 10, a[1] + ((all[i + 1][1] - a[1]) * k) / 10))));
    const s = closed(run([{ type: 'boxRead', recognition: { kind: 'notBox', reason: 'above-horizon' }, fallback: stroke }], phaseTwo()));
    expect(s.retry?.snap).toEqual(s.snap);
    expect(s.retry?.footprint).toEqual(s.ring);
    expect(closed(run([{ type: 'undoSnap' }], s)).retry).toBeUndefined();
  });

  it('boxRetry: not offered when the footprint was the problem, the map was flat, or nothing was usable', () => {
    for (const reason of ['footprint-not-four-corners', 'not-tilted', 'no-camera'] as const) {
      expect(closed(run([boxRead({ kind: 'notBox', reason })], phaseTwo())).retry).toBeUndefined();
    }
    const idle = run([{ type: 'boxRead', recognition: { kind: 'notBox', reason: 'upright-too-short' }, fallback: [at(0, 0), at(0.1, 0)] }], phaseTwo());
    expect(idle.kind).toBe('idle');
  });

  it('boxRetry: ignored without a retry footprint, after Confirm, and after a plain outline', () => {
    const plain = run([{ type: 'finish' }], run([{ type: 'addVertex', point: at(0, 0) }, { type: 'addVertex', point: at(10, 0) }, { type: 'addVertex', point: at(10, 10) }], run([{ type: 'setMode', mode: 'polyline' }, { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }])));
    expect(sketchReducer(plain, { type: 'boxRetry' })).toBe(plain);
    const rejected = closed(run([boxRead({ kind: 'notBox', reason: 'upright-too-short' })], phaseTwo()));
    const confirmed = run([{ type: 'confirm' }], rejected);
    expect(sketchReducer(confirmed, { type: 'boxRetry' })).toBe(confirmed);
    expect(sketchReducer(initialSketch, { type: 'boxRetry' })).toBe(initialSketch);
  });

  it('is ignored outside the upright phase', () => {
    for (const s of [initialSketch, run(boxMode), run(loop().slice(0, 4), run(boxMode)), accepted()]) {
      expect(sketchReducer(s, boxRead(read(0.95)))).toBe(s);
    }
  });
});

describe('boxAccept and boxDecline', () => {
  it('accept builds the pending box', () => {
    const s = closed(run([{ type: 'boxAccept' }], asked()));
    expect(s.confirmed).toBe(true);
    expect(s.box).toMatchObject({ pending: false, heightM: 9 });
    expect(s.suggestions.storeys).toBe(3);
  });

  it('decline drops the box, keeps the ring unconfirmed and restores the default suggestions', () => {
    const before = closed(asked());
    const s = closed(run([{ type: 'boxDecline' }], before));
    expect(s.box).toBeUndefined();
    expect(s.confirmed).toBe(false);
    expect(s.ring).toEqual(before.ring);
    expect(s.suggestions).toEqual({ storeys: 4, floorHeightM: 3, trim: false, edited: { storeys: false, floorHeightM: false } });
  });

  it('decline keeps the Trim choice and a normal Confirm then works', () => {
    const s = run([{ type: 'setTrim', trim: true }, { type: 'boxDecline' }], asked());
    expect(closed(s).suggestions.trim).toBe(true);
    expect(closed(run([{ type: 'confirm' }], s)).confirmed).toBe(true);
  });

  it('are ignored when nothing is pending', () => {
    const done = accepted();
    for (const a of [{ type: 'boxAccept' }, { type: 'boxDecline' }] as SketchAction[]) {
      expect(sketchReducer(done, a)).toBe(done);
      expect(sketchReducer(phaseTwo(), a)).toEqual(phaseTwo());
    }
  });

  it('plain Confirm cannot skip the question', () => {
    const s = asked();
    expect(sketchReducer(s, { type: 'confirm' })).toBe(s);
  });
});

describe('a box is edited by the Draft B pull actions unchanged', () => {
  const pulled = (s: SketchState) => run([{ type: 'pullStart', edge: 1, point: at(20, 5) }, { type: 'pullMove', point: at(24, 5), parcel: null }, { type: 'pullEnd' }], s) as Closed;

  it('accepted: push/pull changes the ring and keeps storeys and floor-to-floor', () => {
    const before = closed(accepted(9));
    const after = pulled(before);
    expect(after.ring).not.toEqual(before.ring);
    expect(after.pull).toBeUndefined();
    expect(after.suggestions).toEqual(before.suggestions);
    expect(after.box).toEqual(before.box);
  });

  it('accepted: corner drag and hinge also work', () => {
    const before = closed(accepted(9));
    const vertex = closed(run([{ type: 'pullStart', kind: 'vertex', vertex: 2, point: at(20, 10) }, { type: 'pullMove', point: at(23, 12), parcel: null }, { type: 'pullEnd' }], before));
    expect(vertex.ring).not.toEqual(before.ring);
    const hinge = closed(run([{ type: 'pullStart', kind: 'hinge', edge: 1, vertex: 1, point: at(20, 5) }, { type: 'pullMove', point: at(22, 5), parcel: null }, { type: 'pullEnd' }], before));
    expect(hinge.ring).not.toEqual(before.ring);
    expect(hinge.suggestions).toEqual(before.suggestions);
  });

  it('asked: not editable until accepted, then editable', () => {
    const pending = asked();
    const start: SketchAction = { type: 'pullStart', edge: 1, point: at(20, 5) };
    expect(sketchReducer(pending, start)).toBe(pending);
    expect(pulled(run([{ type: 'boxAccept' }], pending)).ring).not.toEqual(closed(pending).ring);
  });

  it('declined: not editable until Confirm', () => {
    const declined = run([{ type: 'boxDecline' }], asked());
    const start: SketchAction = { type: 'pullStart', edge: 1, point: at(20, 5) };
    expect(sketchReducer(declined, start)).toBe(declined);
    expect(pulled(run([{ type: 'confirm' }], declined)).ring).not.toEqual(closed(declined).ring);
  });

});

describe('one rounding for every box length', () => {
  const texts = (s: SketchState) => edgeLabels(closed(s).ring, null, true).map((l) => l.text);
  const prompt = (s: SketchState) => formatBoxPrompt({ ...closed(s).box!, heightM: 9 });
  const wl = (s: SketchState) => [`${closed(s).box!.widthM.toFixed(1)} m`, `${closed(s).box!.lengthM.toFixed(1)} m`];

  it('accept and ask: edge labels read the stored W and L, two of each', () => {
    for (const s of [accepted(), asked()]) {
      const [w, l] = wl(s);
      expect(texts(s)).toEqual([w, l, w, l]);
      expect(prompt(s)).toBe(`Box, ${w.slice(0, -2)} × ${l.slice(0, -2)} × 9.0 m?`);
    }
  });

  it('reject with a four-corner fallback: the outline labels are its own tenths, snapped', () => {
    const s = run([boxRead({ kind: 'notBox', reason: 'upright-too-short' })], phaseTwo());
    expect(closed(s).retry).toBeDefined();
    expect(texts(s)).toEqual(['20.0 m', '10.0 m', '20.0 m', '10.0 m']);
  });

  it('the waiting footprint after stroke 1 is snapped to its own tenths', () => {
    const fp = (phaseTwo() as Drawing).box!.footprint;
    expect(edgeLabels(fp, null, true).map((l) => l.text)).toEqual(['20.0 m', '10.0 m', '20.0 m', '10.0 m']);
  });

  it('built edges equal the ask numbers for lengths near a rounding boundary', () => {
    for (const [w, l] of [[9.84, 14.86], [9.85, 12.449], [9.86, 7.051]]) {
      const ring = ringAt([[3, 4], [3 + w, 4], [3 + w, 4 + l], [3, 4 + l]]);
      const s = closed(run([boxRead({ ...read(0.6), ring })], phaseTwo()));
      const ask = formatBoxPrompt({ ...s.box!, heightM: 9 });
      const built = s.ring.map((_, i) => formatEdgeM(ringEdgeLengthM(s.ring, i)).replace(' m', ''));
      expect(ask).toBe(`Box, ${built[0]} × ${built[1]} × 9.0 m?`);
      expect(built).toEqual([built[0], built[1], built[0], built[1]]);
    }
  });
});
