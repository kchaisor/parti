import { describe, expect, it } from 'vitest';
import type { PenStroke } from './boxSketch';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { captureStroke, interpretSketch, liftTo, screenCorners, type CapturedStroke } from './sketch3d';
import { scene, type Scene } from './testScene';
import { sketchReducer, type SketchAction, type SketchState } from './state';

type P3 = [number, number, number];

function draw(sc: Scene, path: P3[], stepsPerEdge = 24): PenStroke {
  const out: PenStroke = [];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    for (let k = i === 1 ? 0 : 1; k <= stepsPerEdge; k++) {
      const t = k / stepsPerEdge;
      const s = sc.screenOf([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], a[2] + (b[2] - a[2]) * t);
      out.push({ screen: s, ground: sc.groundAt(s) });
    }
  }
  return out;
}

const capture = (sc: Scene, path: P3[]) => captureStroke(draw(sc, path), sc.view)!;
const at = (sc: Scene, [x, y]: Metres, z = 0): P3 => [sc.lookAtM[0] + x, sc.lookAtM[1] + y, z];

function ringMetres(sc: Scene, ring: [number, number][]) {
  const { project } = localProjector(sc.view.camera.ground);
  return ring.map((p) => project(p)).map(([x, y]) => [x - sc.lookAtM[0], y - sc.lookAtM[1]] as Metres);
}

function expectRing(sc: Scene, ring: [number, number][], corners: Metres[], tolM = 0.3) {
  const got = ringMetres(sc, ring);
  expect(got).toHaveLength(corners.length);
  for (const c of corners) expect(Math.min(...got.map((g) => Math.hypot(g[0] - c[0], g[1] - c[1])))).toBeLessThan(tolM);
}

const BOX: Metres[] = [
  [-5, -7],
  [5, -7],
  [5, 7],
  [-5, 7],
];

describe('screenCorners', () => {
  it('keeps the ends and the corners of a hand-drawn polyline', () => {
    const pts = [...Array(11)].map((_, i) => ({ x: i * 10, y: 0 })).concat([...Array(10)].map((_, i) => ({ x: 100, y: (i + 1) * 10 })));
    expect(screenCorners(pts)).toEqual([0, 10, 20]);
  });
});

describe('captureStroke', () => {
  const sc = scene({ altitudeM: 120, pitchDeg: 55, bearingDeg: 20 });

  it('reads a stroke that follows the local vertical as an upright with its height', () => {
    const c = capture(sc, [at(sc, BOX[0]), at(sc, BOX[0], 9)]);
    expect(c.segments).toHaveLength(1);
    const v = c.segments[0];
    expect(v.kind).toBe('vertical');
    expect(v.kind === 'vertical' && v.heightM).toBeCloseTo(9, 1);
  });

  it('reads the same upright drawn top-down', () => {
    const v = capture(sc, [at(sc, BOX[1], 12), at(sc, BOX[1])]).segments[0];
    expect(v.kind === 'vertical' && v.heightM).toBeCloseTo(12, 1);
  });

  it('splits a one-stroke box corner into its edges and upright, and knows a loop is closed', () => {
    const c = capture(sc, [at(sc, BOX[3]), at(sc, BOX[0]), at(sc, BOX[1]), at(sc, BOX[1], 9)]);
    expect(c.segments.map((s) => s.kind)).toEqual(['edge', 'edge', 'vertical']);
    expect(c.closed).toBe(false);
    expect(capture(sc, [...BOX, BOX[0]].map((p) => at(sc, p))).closed).toBe(true);
  });
});

describe('liftTo', () => {
  it('moves a ground hit back along the camera ray to the point at that height', () => {
    const sc = scene({ altitudeM: 100, pitchDeg: 50 });
    const top = sc.screenOf([3, 140], 10);
    const lifted = liftTo(sc.groundAt(top)!, sc.view.camera, 10);
    const [x, y] = localProjector(sc.view.camera.ground).project(lifted);
    expect(x).toBeCloseTo(3, 4);
    expect(y).toBeCloseTo(140, 4);
  });
});

describe('interpretSketch: perspective sketches become masses', () => {
  const cameras = [
    { altitudeM: 120, pitchDeg: 55, bearingDeg: 20 },
    { altitudeM: 90, pitchDeg: 62, bearingDeg: 200 },
    { altitudeM: 150, pitchDeg: 45, bearingDeg: 315 },
  ];

  for (const cam of cameras) {
    it(`a box sketched as uprights and a top face reads as the box, not its ground shadow (bearing ${cam.bearingDeg})`, () => {
      const sc = scene(cam);
      const strokes = [
        ...BOX.map((c) => capture(sc, [at(sc, c), at(sc, c, 9)])),
        capture(sc, [...BOX, BOX[0]].map((c) => at(sc, c, 9))),
      ];
      const m = interpretSketch(strokes)!;
      expect(m.heightM).toBeCloseTo(9, 1);
      expectRing(sc, m.ring, BOX);
    });
  }

  it('a box drawn in one continuous stroke: bottom edges, upright, top face', () => {
    const sc = scene(cameras[0]);
    const path: P3[] = [at(sc, BOX[3]), at(sc, BOX[0]), at(sc, BOX[1]), at(sc, BOX[1], 9), at(sc, BOX[2], 9), at(sc, BOX[3], 9), at(sc, BOX[0], 9), at(sc, BOX[1], 9)];
    const m = interpretSketch([capture(sc, path)])!;
    expect(m.heightM).toBeCloseTo(9, 1);
    expectRing(sc, m.ring, BOX);
  });

  it('an L-shaped block: the top outline keeps its concave corner', () => {
    const sc = scene(cameras[0]);
    const L: Metres[] = [
      [-8, -8],
      [8, -8],
      [8, 0],
      [0, 0],
      [0, 8],
      [-8, 8],
    ];
    const strokes = [capture(sc, [at(sc, L[0]), at(sc, L[0], 15)]), capture(sc, [at(sc, L[1]), at(sc, L[1], 15)]), capture(sc, [...L, L[0]].map((c) => at(sc, c, 15)))];
    const m = interpretSketch(strokes)!;
    expect(m.heightM).toBeCloseTo(15, 1);
    expectRing(sc, m.ring, L);
    expect(polygonAreaM2(m.ring)).toBeCloseTo(192, -1);
  });

  it('an L drawn edge by edge, over several strokes, still closes into an L (not its hull)', () => {
    const sc = scene(cameras[1]);
    const L: Metres[] = [
      [-8, -8],
      [8, -8],
      [8, 0],
      [0, 0],
      [0, 8],
      [-8, 8],
    ];
    const strokes = [
      capture(sc, [at(sc, L[0]), at(sc, L[0], 12)]),
      capture(sc, [L[0], L[1], L[2]].map((c) => at(sc, c, 12))),
      capture(sc, [L[2], L[3], L[4]].map((c) => at(sc, c, 12))),
      capture(sc, [L[4], L[5], L[0]].map((c) => at(sc, c, 12))),
    ];
    const m = interpretSketch(strokes)!;
    expect(m.heightM).toBeCloseTo(12, 1);
    expectRing(sc, m.ring, L);
    expect(m.holes).toEqual([]);
  });

  it.each(cameras.map((c, i) => [i, c] as const))('a block with a courtyard loop drawn on its roof gives the courtyard as a hole (camera %i)', (_i, cam) => {
    const sc = scene(cam);
    const outer: Metres[] = [
      [-12, -10],
      [12, -10],
      [12, 10],
      [-12, 10],
    ];
    const yard: Metres[] = [
      [-5, -4],
      [5, -4],
      [5, 4],
      [-5, 4],
    ];
    const strokes = [
      capture(sc, [at(sc, outer[0]), at(sc, outer[0], 15)]),
      capture(sc, [...outer, outer[0]].map((c) => at(sc, c, 15))),
      capture(sc, [...yard, yard[0]].map((c) => at(sc, c, 15))),
    ];
    const m = interpretSketch(strokes)!;
    expectRing(sc, m.ring, outer);
    expect(m.holes).toHaveLength(1);
    expectRing(sc, m.holes[0], yard, 0.5);
  });

  it('a small loop outside the block, or one almost as big as it, is not a courtyard', () => {
    const sc = scene(cameras[0]);
    const strokes = [
      capture(sc, [at(sc, BOX[0]), at(sc, BOX[0], 9)]),
      capture(sc, [...BOX, BOX[0]].map((c) => at(sc, c, 9))),
      capture(sc, [[20, 20], [24, 20], [24, 24], [20, 24], [20, 20]].map((c) => at(sc, c as Metres, 9))),
    ];
    expect(interpretSketch(strokes)!.holes).toEqual([]);
  });

  it('strokes drawn from different viewpoints, after orbiting, still meet in one mass', () => {
    const a = scene(cameras[0]);
    const b = scene({ ...cameras[0], bearingDeg: 80, camera: a.world([a.lookAtM[0] - 60, a.lookAtM[1] + 20]) });
    const lookB = (m: Metres): Metres => {
      const { project } = localProjector(b.view.camera.ground);
      const ground = a.world([a.lookAtM[0] + m[0], a.lookAtM[1] + m[1]]);
      return project(ground);
    };
    const atB = (m: Metres, z = 0): P3 => [...lookB(m), z];
    const strokes: CapturedStroke[] = [capture(a, [at(a, BOX[0]), at(a, BOX[0], 11)]), capture(b, [...BOX, BOX[0]].map((c) => atB(c, 11)))];
    const m = interpretSketch(strokes)!;
    expect(m.heightM).toBeCloseTo(11, 1);
    expectRing(a, m.ring, BOX);
  });

  it('a ground loop and one upright from a corner: the classic two-stroke box', () => {
    const sc = scene(cameras[1]);
    const m = interpretSketch([capture(sc, [...BOX, BOX[0]].map((c) => at(sc, c))), capture(sc, [at(sc, BOX[2]), at(sc, BOX[2], 6)])])!;
    expect(m.heightM).toBeCloseTo(6, 1);
    expectRing(sc, m.ring, BOX);
  });

  it('with no upright it stays a ground outline with no height read', () => {
    const sc = scene(cameras[0]);
    const m = interpretSketch([capture(sc, [...BOX, BOX[0]].map((c) => at(sc, c)))])!;
    expect(m.heightM).toBeNull();
    expectRing(sc, m.ring, BOX);
  });

  it('is null for nothing or for a lone upright', () => {
    const sc = scene(cameras[0]);
    expect(interpretSketch([])).toBeNull();
    expect(interpretSketch([capture(sc, [at(sc, BOX[0]), at(sc, BOX[0], 9)])])).toBeNull();
  });
});

describe('sketch reducer', () => {
  const sc = scene({ altitudeM: 120, pitchDeg: 55, bearingDeg: 20 });
  const loop = capture(sc, [...BOX, BOX[0]].map((c) => at(sc, c, 9)));
  const post = capture(sc, [at(sc, BOX[0]), at(sc, BOX[0], 9)]);
  const idle: SketchState = { kind: 'idle', buildingType: 'apartment', mode: 'box' };
  const run = (...actions: SketchAction[]) => actions.reduce(sketchReducer, idle);

  it('collects strokes, undoes the last, and goes back to idle when none are left', () => {
    const two = run({ type: 'sketchStroke', stroke: post }, { type: 'sketchStroke', stroke: loop });
    expect(two.kind === 'drawing' && two.strokes).toHaveLength(2);
    expect(sketchReducer(sketchReducer(two, { type: 'sketchUndoStroke' }), { type: 'sketchUndoStroke' }).kind).toBe('idle');
  });

  it('moving the pen or mouse between strokes never adds ground points (the stray line after lift-off)', () => {
    const one = run({ type: 'sketchStroke', stroke: post });
    const hovered = [[144.9, -37.8], [144.91, -37.81]].reduce((s, point) => sketchReducer(s, { type: 'strokeMove', point: point as [number, number] }), one);
    expect(hovered).toBe(one);
  });

  it('Build makes a confirmed mass at the sketched height, in storeys, that push/pull can edit', () => {
    const built = run({ type: 'sketchStroke', stroke: post }, { type: 'sketchStroke', stroke: loop }, { type: 'sketchBuild' });
    expect(built.kind).toBe('closed');
    if (built.kind !== 'closed') return;
    expect(built.confirmed).toBe(true);
    expect(built.box?.heightM).toBeCloseTo(9, 1);
    expect(built.suggestions.storeys * built.suggestions.floorHeightM).toBeCloseTo(9, 0);
    expect(built.ring).toHaveLength(4);
  });

  it('Build with no upright gives an unconfirmed outline that still asks for storeys', () => {
    const built = run({ type: 'sketchStroke', stroke: capture(sc, [...BOX, BOX[0]].map((c) => at(sc, c))) }, { type: 'sketchBuild' });
    expect(built.kind === 'closed' && !built.confirmed && !built.box).toBe(true);
  });

  it('Build with a courtyard asks whether to cut it out; Cut keeps the hole, Keep solid drops it', () => {
    const yard = capture(sc, [[-2, -3], [2, -3], [2, 3], [-2, 3], [-2, -3]].map((c) => at(sc, c as Metres, 9)));
    const asked = run({ type: 'sketchStroke', stroke: post }, { type: 'sketchStroke', stroke: loop }, { type: 'sketchStroke', stroke: yard }, { type: 'sketchBuild' });
    expect(asked.kind === 'closed' && asked.courtyard).toBe('ask');
    expect(asked.kind === 'closed' && asked.holes).toHaveLength(1);
    const cut = sketchReducer(asked, { type: 'courtyardCut' });
    expect(cut.kind === 'closed' && !cut.courtyard && cut.holes).toHaveLength(1);
    const solid = sketchReducer(asked, { type: 'courtyardSolid' });
    expect(solid.kind === 'closed' && !solid.courtyard && !solid.holes).toBe(true);
  });
});
