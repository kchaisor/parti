import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import {
  boxDimensions,
  boxRejectNotice,
  boxStoreys,
  boxVerdict,
  formatBoxPrompt,
  formatUprightPill,
  heightFromUpright,
  liveBoxHeight,
  liveBoxMass,
  recogniseBox,
  type BoxCamera,
  type BoxRead,
  type BoxView,
  type PenStroke,
  type ScreenPx,
} from './boxSketch';
import { cameraOf } from './boxCamera';
import { localProjector, type Metres } from './projection';
import { edgeLabels } from './edgeLabels';
import { BUILDING_TYPES } from './buildingTypes';
import { totalHeightM } from './mass';
import { sketchReducer, type SketchState } from './state';
import { ORIGIN, ringAt } from './testGeo';
import { jitter, rng } from './testShapes';
import { BOX_MIN_CONFIDENCE_FRACTION, BOX_AUTO_CONFIDENCE_FRACTION, BOX_MAX_HEIGHT_M, BOX_MIN_HEIGHT_M } from './tolerances';

const FOCAL = 2000;
const SCREEN = { w: 1600, h: 1000 };
const RAD = Math.PI / 180;

interface Scene {
  view: BoxView;
  world: (m: Metres) => Position;
  groundAt: (s: ScreenPx) => Position | null;
  screenOf: (m: Metres, heightM?: number) => ScreenPx;
  lookAtM: Metres;
}

function scene(opts: { camera?: Position; altitudeM?: number; pitchDeg?: number; bearingDeg?: number }): Scene {
  const cg = opts.camera ?? ORIGIN;
  const A = opts.altitudeM ?? 100;
  const pitchDeg = opts.pitchDeg ?? 55;
  const th = pitchDeg * RAD;
  const b = (opts.bearingDeg ?? 0) * RAD;
  const f: Metres = [Math.sin(b), Math.cos(b)];
  const right: Metres = [f[1], -f[0]];
  const fwd = [Math.sin(th) * f[0], Math.sin(th) * f[1], -Math.cos(th)];
  const up = [Math.cos(th) * f[0], Math.cos(th) * f[1], Math.sin(th)];
  const { project, unproject } = localProjector(cg);
  const screenOf = ([x, y]: Metres, h = 0): ScreenPx => {
    const v = [x, y, h - A];
    const zc = v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2];
    const xc = v[0] * right[0] + v[1] * right[1];
    const yc = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
    return { x: SCREEN.w / 2 + (FOCAL * xc) / zc, y: SCREEN.h / 2 - (FOCAL * yc) / zc };
  };
  const groundAt = (s: ScreenPx): Position | null => {
    const a = (s.x - SCREEN.w / 2) / FOCAL;
    const c = -(s.y - SCREEN.h / 2) / FOCAL;
    const dir = [fwd[0] + a * right[0] + c * up[0], fwd[1] + a * right[1] + c * up[1], fwd[2] + c * up[2]];
    if (dir[2] >= 0) return null;
    const t = A / -dir[2];
    return unproject([dir[0] * t, dir[1] * t]);
  };
  const view: BoxView = { camera: { ground: cg, altitudeM: A }, project: (p) => screenOf(project(p)), pitchDeg };
  return { view, world: unproject, groundAt, screenOf: (m, h) => screenOf(m, h), lookAtM: [f[0] * A * Math.tan(th), f[1] * A * Math.tan(th)] };
}

const sample = (sc: Scene, s: ScreenPx) => ({ screen: s, ground: sc.groundAt(s) });

function loopStroke(sc: Scene, corners: Metres[], stepM = 0.5): PenStroke {
  const out: PenStroke = [];
  corners.forEach((a, i) => {
    const c = corners[(i + 1) % corners.length];
    const n = Math.max(1, Math.round(Math.hypot(c[0] - a[0], c[1] - a[1]) / stepM));
    for (let k = 0; k < n; k++) {
      const m: Metres = [a[0] + ((c[0] - a[0]) * k) / n, a[1] + ((c[1] - a[1]) * k) / n];
      out.push({ screen: sc.screenOf(m), ground: sc.world(m) });
    }
  });
  const m = corners[0];
  out.push({ screen: sc.screenOf(m), ground: sc.world(m) });
  return out;
}

function uprightStroke(sc: Scene, from: ScreenPx, to: ScreenPx, bowPx = 0, steps = 20): PenStroke {
  const nx = -(to.y - from.y);
  const ny = to.x - from.x;
  const len = Math.hypot(nx, ny);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const bump = bowPx * Math.sin(Math.PI * t);
    return sample(sc, { x: from.x + (to.x - from.x) * t + (nx / len) * bump, y: from.y + (to.y - from.y) * t + (ny / len) * bump });
  });
}

function rectAt(centre: Metres, w: number, l: number): Metres[] {
  return [
    [centre[0] - w / 2, centre[1] - l / 2],
    [centre[0] + w / 2, centre[1] - l / 2],
    [centre[0] + w / 2, centre[1] + l / 2],
    [centre[0] - w / 2, centre[1] + l / 2],
  ];
}

const rotateScreen = (p: ScreenPx, about: ScreenPx, deg: number): ScreenPx => {
  const r = deg * RAD;
  const dx = p.x - about.x;
  const dy = p.y - about.y;
  return { x: about.x + dx * Math.cos(r) - dy * Math.sin(r), y: about.y + dx * Math.sin(r) + dy * Math.cos(r) };
};

const edgeLens = (ring: Position[]) => {
  const { project } = localProjector(ring[0]);
  const pts = ring.map(project);
  return pts.map((p, i) => Math.hypot(pts[(i + 1) % pts.length][0] - p[0], pts[(i + 1) % pts.length][1] - p[1]));
};

const isRect = (ring: Position[], tolM = 0.05) => {
  const { project } = localProjector(ring[0]);
  const p = ring.map(project);
  const e = p.map((q, i) => [p[(i + 1) % 4][0] - q[0], p[(i + 1) % 4][1] - q[1]]);
  const l = edgeLens(ring);
  return (
    ring.length === 4 &&
    Math.abs(l[0] - l[2]) < tolM &&
    Math.abs(l[1] - l[3]) < tolM &&
    e.every((v, i) => Math.abs(v[0] * e[(i + 1) % 4][0] + v[1] * e[(i + 1) % 4][1]) < tolM * Math.max(...l))
  );
};

describe('heightFromUpright', () => {
  const cameras: BoxCamera[] = [
    { ground: ORIGIN, altitudeM: 120 },
    { ground: [144.9, -37.85], altitudeM: 300 },
    { ground: [-0.1, 51.5], altitudeM: 60 },
  ];

  it('recovers the height of a point whose camera ray hits the ground at G, to 1e-6 m, for several cameras and bearings', () => {
    for (const camera of cameras) {
      const { project, unproject } = localProjector(camera.ground);
      for (const bearing of [0, 37, 90, 181, 270, 333]) {
        for (const h of [3, 12.5, 45]) {
          const dist = 40 + bearing / 3;
          const P: Metres = [Math.sin(bearing * RAD) * dist, Math.cos(bearing * RAD) * dist];
          const k = camera.altitudeM / (camera.altitudeM - h);
          const G = unproject([P[0] * k, P[1] * k]);
          const got = heightFromUpright(unproject(P), G, camera);
          expect(got).not.toBeNull();
          expect(Math.abs(got! - h)).toBeLessThan(1e-6);
          expect(project(unproject(P))[0]).toBeCloseTo(P[0], 6);
        }
      }
    }
  });

  it('ignores a sideways component of the top point', () => {
    const camera = cameras[0];
    const { unproject } = localProjector(camera.ground);
    const P: Metres = [0, 50];
    const k = camera.altitudeM / (camera.altitudeM - 10);
    const side = heightFromUpright(unproject(P), unproject([7, 50 * k]), camera);
    expect(Math.abs(side! - 10)).toBeLessThan(1e-6);
  });

  it('is null when the top is at or nearer than the base, when the base is under the camera, or the result is not finite', () => {
    const camera = cameras[0];
    const { unproject } = localProjector(camera.ground);
    expect(heightFromUpright(unproject([0, 50]), unproject([0, 50]), camera)).toBeNull();
    expect(heightFromUpright(unproject([0, 50]), unproject([0, 40]), camera)).toBeNull();
    expect(heightFromUpright(camera.ground, unproject([0, 10]), camera)).toBeNull();
    expect(heightFromUpright(unproject([0, 50]), [NaN, 0], camera)).toBeNull();
  });
});

describe('the camera from the map view', () => {
  it('looks at the map centre from the derived position, altitude, pitch and bearing', () => {
    for (const bearingDeg of [0, 70, 250]) {
      const centre: Position = [144.98, -37.8];
      const camera = cameraOf({ center: centre, zoom: 18, pitchDeg: 58, bearingDeg, fovDeg: 36.87, heightPx: 900 })!;
      const sc = scene({ camera: camera.ground, altitudeM: camera.altitudeM, pitchDeg: 58, bearingDeg });
      const hit = sc.groundAt({ x: SCREEN.w / 2, y: SCREEN.h / 2 })!;
      const { project } = localProjector(centre);
      const [x, y] = project(hit);
      expect(Math.hypot(x, y)).toBeLessThan(0.01);
    }
  });
});

describe('recogniseBox', () => {
  const sc = scene({});
  const centre: Metres = [sc.lookAtM[0], sc.lookAtM[1]];
  const rect = rectAt(centre, 8, 12);
  const HEIGHT = 12;
  const baseCorner = sc.screenOf(rect[0]);
  const topOf = (corner: Metres, h: number) => sc.screenOf(corner, h);

  it('accepts a clean box: exact rectangle loop, exact vertical upright', () => {
    const r = recogniseBox(loopStroke(sc, rect), uprightStroke(sc, baseCorner, topOf(rect[0], HEIGHT)), sc.view);
    expect(r.kind).toBe('box');
    const box = r as BoxRead;
    expect(boxVerdict(box)).toBe('accept');
    expect(Math.abs(box.heightM - HEIGHT)).toBeLessThan(0.05);
    expect(isRect(box.ring)).toBe(true);
    expect([box.widthM, box.lengthM].sort((a, b) => a - b).map((v) => Math.round(v * 10))).toEqual([80, 120]);
    expect(Math.abs(box.widthM - 8) < 0.1 || Math.abs(box.widthM - 12) < 0.1).toBe(true);
    expect(box.confidence).toBeGreaterThan(0.95);
    expect(box.cues.footprint).toBe(1);
  });

  it('reads the upright from either end', () => {
    const down = uprightStroke(sc, topOf(rect[2], HEIGHT), sc.screenOf(rect[2]));
    const r = recogniseBox(loopStroke(sc, rect), down, sc.view) as BoxRead;
    expect(r.kind).toBe('box');
    expect(r.corner).toBeGreaterThanOrEqual(0);
    expect(Math.abs(r.heightM - HEIGHT)).toBeLessThan(0.05);
  });

  it('recognises a sloppy box: jittered loop, upright started off the corner, off vertical, slightly bowed', () => {
    const rand = rng(7);
    const loose = jitter(rect, rand, 0.3);
    const start = { x: baseCorner.x + 6, y: baseCorner.y + 6 };
    const top = rotateScreen(topOf(rect[0], HEIGHT), baseCorner, 5);
    const r = recogniseBox(loopStroke(sc, loose), uprightStroke(sc, start, top, 3), sc.view);
    expect(r.kind).toBe('box');
    const box = r as BoxRead;
    expect(Math.abs(box.heightM - HEIGHT) / HEIGHT).toBeLessThan(0.1);
    expect(['ask', 'accept']).toContain(boxVerdict(box));
    expect(isRect(box.ring)).toBe(true);
  });

  it('rejects a box that is sloppy in every cue at once', () => {
    const start = { x: baseCorner.x + 15, y: baseCorner.y + 5 };
    const top = rotateScreen(topOf(rect[0], HEIGHT), start, 12);
    const r = recogniseBox(loopStroke(sc, jitter(rect, rng(3), 0.3)), uprightStroke(sc, start, top, 8), sc.view);
    expect(boxVerdict(r)).toBe('reject');
  });

  it('asks when the confidence sits between the thresholds', () => {
    const start = { x: baseCorner.x + 12, y: baseCorner.y };
    const r = recogniseBox(loopStroke(sc, rect), uprightStroke(sc, start, topOf(rect[0], HEIGHT)), sc.view) as BoxRead;
    expect(r.kind).toBe('box');
    expect(r.confidence).toBeGreaterThan(BOX_MIN_CONFIDENCE_FRACTION);
    expect(r.confidence).toBeLessThan(BOX_AUTO_CONFIDENCE_FRACTION);
    expect(boxVerdict(r)).toBe('ask');
  });

  it('gives a footprint that is not a rectangle the lowest footprint cue, so the box is asked about', () => {
    const trap: Metres[] = [[-4, -6], [4, -6], [4, 6], [-1, 6]].map(([x, y]) => [centre[0] + x, centre[1] + y]);
    const r = recogniseBox(loopStroke(sc, trap), uprightStroke(sc, sc.screenOf(trap[0]), sc.screenOf(trap[0], HEIGHT)), sc.view) as BoxRead;
    expect(r.kind).toBe('box');
    expect(r.cues.footprint).toBe(0.6);
    expect(boxVerdict(r)).toBe('ask');
  });

  describe('non-boxes', () => {
    const goodUpright = () => uprightStroke(sc, baseCorner, topOf(rect[0], HEIGHT));
    const reason = (r: ReturnType<typeof recogniseBox>) => (r.kind === 'notBox' ? r.reason : 'box');

    it('a triangle footprint is footprint-not-four-corners', () => {
      const tri: Metres[] = [rect[0], rect[1], rect[2]];
      expect(reason(recogniseBox(loopStroke(sc, tri), goodUpright(), sc.view))).toBe('footprint-not-four-corners');
    });

    it('a ground stroke with no ground points is footprint-not-four-corners', () => {
      const air = loopStroke(sc, rect).map((s) => ({ ...s, ground: null }));
      expect(reason(recogniseBox(air, goodUpright(), sc.view))).toBe('footprint-not-four-corners');
    });

    it('an upright drawn sideways is upright-not-vertical', () => {
      const top = rotateScreen(topOf(rect[0], HEIGHT), baseCorner, 60);
      expect(reason(recogniseBox(loopStroke(sc, rect), uprightStroke(sc, baseCorner, top), sc.view))).toBe('upright-not-vertical');
    });

    it('an upright drawn downward from a corner is upright-not-vertical', () => {
      const below = { x: baseCorner.x, y: baseCorner.y + 100 };
      expect(reason(recogniseBox(loopStroke(sc, rect), uprightStroke(sc, baseCorner, below), sc.view))).toBe('upright-not-vertical');
    });

    it('an upright far from any corner is upright-far-from-corner', () => {
      const away = { x: baseCorner.x + 300, y: baseCorner.y - 200 };
      const r = recogniseBox(loopStroke(sc, rect), uprightStroke(sc, away, { x: away.x, y: away.y - 90 }), sc.view);
      expect(reason(r)).toBe('upright-far-from-corner');
    });

    it('a tiny upright is upright-too-short, and a lone sample too', () => {
      const r = recogniseBox(loopStroke(sc, rect), uprightStroke(sc, baseCorner, { x: baseCorner.x, y: baseCorner.y - 10 }), sc.view);
      expect(reason(r)).toBe('upright-too-short');
      expect(reason(recogniseBox(loopStroke(sc, rect), [sample(sc, baseCorner)], sc.view))).toBe('upright-too-short');
    });

    it('a heavily bowed upright is upright-not-straight', () => {
      const r = recogniseBox(loopStroke(sc, rect), uprightStroke(sc, baseCorner, topOf(rect[0], HEIGHT), 60), sc.view);
      expect(reason(r)).toBe('upright-not-straight');
    });

    it('a top above the horizon is above-horizon', () => {
      const up = uprightStroke(sc, baseCorner, topOf(rect[0], HEIGHT)).map((s, i, all) => (i === all.length - 1 ? { ...s, ground: null } : s));
      expect(reason(recogniseBox(loopStroke(sc, rect), up, sc.view))).toBe('above-horizon');
    });

    it('heights outside the allowed range are height-out-of-range', () => {
      const read = (altitudeM: number, h: number) => {
        const s = scene({ altitudeM });
        const r = rectAt(s.lookAtM, 8, 12);
        return reason(recogniseBox(loopStroke(s, r), uprightStroke(s, s.screenOf(r[0]), s.screenOf(r[0], h)), s.view));
      };
      expect(read(400, BOX_MAX_HEIGHT_M * 1.25)).toBe('height-out-of-range');
      expect(read(30, BOX_MIN_HEIGHT_M * 0.75)).toBe('height-out-of-range');
      expect(read(30, BOX_MIN_HEIGHT_M * 1.5)).toBe('box');
    });

    it('a pitch-0 view is not-tilted', () => {
      const flat = { ...sc.view, pitchDeg: 0 };
      expect(reason(recogniseBox(loopStroke(sc, rect), goodUpright(), flat))).toBe('not-tilted');
    });
  });

  it('property: exact strokes recover heights of 3 to 60 m within 1% for random rectangles and cameras', () => {
    const rand = rng(2024);
    const between = (a: number, b: number) => a + (b - a) * rand();
    let boxes = 0;
    for (let i = 0; i < 300; i++) {
      const s = scene({
        camera: [144.9 + between(-0.05, 0.05), -37.8 + between(-0.05, 0.05)],
        altitudeM: between(60, 150),
        pitchDeg: between(40, 62),
        bearingDeg: between(0, 360),
      });
      const c: Metres = [s.lookAtM[0] + between(-15, 15), s.lookAtM[1] + between(-15, 15)];
      const ring = rotateRing(rectAt(c, between(6, 40), between(6, 40)), c, between(0, 90));
      const h = between(3, 60);
      const k = Math.floor(between(0, 4));
      const top = s.screenOf(ring[k], h);
      if (!s.groundAt(top)) continue;
      const r = recogniseBox(loopStroke(s, ring), uprightStroke(s, s.screenOf(ring[k]), top), s.view);
      expect(r.kind, `case ${i}`).toBe('box');
      expect(Math.abs((r as BoxRead).heightM - h) / h, `case ${i}`).toBeLessThan(0.01);
      boxes++;
    }
    expect(boxes).toBeGreaterThan(250);
  });
});

describe('upright top precision', () => {
  it('a top floored to whole pixels, as Chrome mouse events give it, reads high; the sub-pixel top does not', () => {
    const rand = rng(77);
    const between = (a: number, b: number) => a + (b - a) * rand();
    const floored: number[] = [];
    const exact: number[] = [];
    for (let i = 0; i < 60; i++) {
      const s = scene({ altitudeM: between(150, 250), pitchDeg: between(45, 62), bearingDeg: between(0, 360) });
      const ring = rectAt(s.lookAtM, 10, 14);
      const top = s.screenOf(ring[0], 10);
      const base = s.screenOf(ring[0]);
      const read = (t: ScreenPx) => (recogniseBox(loopStroke(s, ring), uprightStroke(s, base, t), s.view) as BoxRead).heightM;
      floored.push(read({ x: Math.floor(top.x), y: Math.floor(top.y) }) / 10 - 1);
      exact.push(read(top) / 10 - 1);
    }
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(floored)).toBeGreaterThan(0.002);
    expect(Math.max(...exact.map(Math.abs))).toBeLessThan(0.001);
  });
});

function rotateRing(pts: Metres[], about: Metres, deg: number): Metres[] {
  const r = deg * RAD;
  return pts.map(([x, y]) => [about[0] + (x - about[0]) * Math.cos(r) - (y - about[1]) * Math.sin(r), about[1] + (x - about[0]) * Math.sin(r) + (y - about[1]) * Math.cos(r)]);
}

describe('liveBoxHeight', () => {
  const sc = scene({});
  const rect = rectAt(sc.lookAtM, 8, 12);
  const ring = rect.map(sc.world);

  it('matches the final read while the upright is being drawn', () => {
    const up = uprightStroke(sc, sc.screenOf(rect[1]), sc.screenOf(rect[1], 9));
    expect(Math.abs(liveBoxHeight(ring, up, sc.view)! - 9)).toBeLessThan(0.01);
  });

  it('is null away from a corner, above the horizon, or before there is a stroke', () => {
    const away = uprightStroke(sc, { x: 10, y: 10 }, { x: 10, y: 5 });
    expect(liveBoxHeight(ring, away, sc.view)).toBeNull();
    const up = uprightStroke(sc, sc.screenOf(rect[1]), sc.screenOf(rect[1], 9));
    expect(liveBoxHeight(ring, up.map((s, i) => (i === up.length - 1 ? { ...s, ground: null } : s)), sc.view)).toBeNull();
    expect(liveBoxHeight(ring, up.slice(0, 1), sc.view)).toBeNull();
  });
});

describe('boxVerdict', () => {
  const box = (confidence: number): BoxRead => ({ kind: 'box', ring: [], snap: 'rectangle', corner: 0, widthM: 1, lengthM: 1, heightM: 5, confidence, cues: { footprint: 1, corner: 1, vertical: 1, straight: 1 } });

  it('rejects not-a-box and low confidence, asks in the middle, accepts above the auto threshold', () => {
    expect(boxVerdict({ kind: 'notBox', reason: 'not-tilted' })).toBe('reject');
    expect(boxVerdict(box(BOX_MIN_CONFIDENCE_FRACTION - 0.01))).toBe('reject');
    expect(boxVerdict(box(BOX_MIN_CONFIDENCE_FRACTION))).toBe('ask');
    expect(boxVerdict(box(BOX_AUTO_CONFIDENCE_FRACTION - 0.01))).toBe('ask');
    expect(boxVerdict(box(BOX_AUTO_CONFIDENCE_FRACTION))).toBe('accept');
  });
});

describe('boxStoreys', () => {
  it('rounds to whole storeys and keeps storeys × floor within 0.05 m per storey of the drawn height', () => {
    for (const h of [2, 3, 4.4, 9, 10.7, 14.2, 31.9, 60, 199]) {
      for (const floor of [2.7, 3, 3.3, 4]) {
        const r = boxStoreys(h, floor);
        expect(Number.isInteger(r.storeys)).toBe(true);
        expect(r.storeys).toBeGreaterThanOrEqual(1);
        expect(Math.abs(r.storeys * r.floorHeightM - h)).toBeLessThanOrEqual(0.05 * r.storeys + 1e-9);
        expect(Math.round(r.floorHeightM * 10) / 10).toBe(r.floorHeightM);
      }
    }
  });

  it('picks the nearest whole storey count and never fewer than one', () => {
    expect(boxStoreys(9, 3)).toEqual({ storeys: 3, floorHeightM: 3 });
    expect(boxStoreys(10.7, 3)).toEqual({ storeys: 4, floorHeightM: 2.7 });
    expect(boxStoreys(2, 3)).toEqual({ storeys: 1, floorHeightM: 2 });
  });
});

describe('copy', () => {
  it('formats the prompt with one decimal, the multiplication sign and the unit once', () => {
    expect(formatBoxPrompt({ widthM: 8, lengthM: 12, heightM: 9 })).toBe('Box, 8.0 × 12.0 × 9.0 m?');
    expect(formatBoxPrompt({ widthM: 8.04, lengthM: 11.96, heightM: 9.25 })).toBe('Box, 8.0 × 12.0 × 9.3 m?');
  });

  it('explains every reject reason in plain words', () => {
    expect(boxRejectNotice('upright-far-from-corner')).toBe('Not read as a box: the upright stroke must start at a corner.');
    expect(boxRejectNotice('not-tilted')).toBe('Tilt the map to draw a box.');
    for (const reason of ['footprint-not-four-corners', 'upright-too-short', 'upright-not-vertical', 'upright-not-straight', 'above-horizon', 'height-out-of-range', 'no-camera'] as const) {
      expect(boxRejectNotice(reason).length).toBeGreaterThan(10);
    }
  });
});


describe('one number per dimension', () => {
  const sc = scene({});
  const centre: Metres = [sc.lookAtM[0], sc.lookAtM[1]];
  const TYPE = BUILDING_TYPES[0].id;
  const cases: { w: number; l: number; h: number }[] = [
    { w: 8, l: 12, h: 12 },
    { w: 9.84, l: 9.85, h: 9.6 },
    { w: 9.85, l: 9.84, h: 10.4 },
    { w: 14.26, l: 7.05, h: 5.2 },
    { w: 20, l: 31.45, h: 5.9 },
  ];

  it('the ask text, the built box panel values and the edge labels agree exactly', () => {
    for (const c of cases) {
      const rect = rectAt(centre, c.w, c.l);
      const r = recogniseBox(loopStroke(sc, rect), uprightStroke(sc, sc.screenOf(rect[0]), sc.screenOf(rect[0], c.h)), sc.view);
      expect(r).toMatchObject({ kind: 'box' });
      const drawing: SketchState = { kind: 'drawing', buildingType: TYPE, mode: 'box', points: [], box: { footprint: (r as BoxRead).ring } };
      const s = sketchReducer(drawing, { type: 'boxRead', recognition: r, fallback: [] });
      if (s.kind !== 'closed' || !s.box) throw new Error('not a box');
      const dims = boxDimensions(s.ring, s.box.heightM, 3);
      const texts = edgeLabels(s.ring, null, true).map((l) => l.text);
      expect(formatBoxPrompt(dims)).toBe(`Box, ${texts[0].replace(' m', '')} \u00d7 ${texts[1].replace(' m', '')} \u00d7 ${totalHeightM(s.suggestions.storeys, s.suggestions.floorHeightM).toFixed(1)} m?`);
      expect(s.box.widthM.toFixed(1) + ' m').toBe(texts[0]);
      expect(s.box.lengthM.toFixed(1) + ' m').toBe(texts[1]);
      expect(dims.storeys).toBe(s.suggestions.storeys);
      expect(dims.floorHeightM).toBe(s.suggestions.floorHeightM);
      expect(dims.heightM.toFixed(1)).toBe(totalHeightM(s.suggestions.storeys, s.suggestions.floorHeightM).toFixed(1));
    }
  });

  it('the live upright pill equals the built total height and storeys for the same stroke', () => {
    for (const c of cases) {
      const rect = rectAt(centre, c.w, c.l);
      const upright = uprightStroke(sc, sc.screenOf(rect[0]), sc.screenOf(rect[0], c.h));
      const r = recogniseBox(loopStroke(sc, rect), upright, sc.view) as BoxRead;
      const live = liveBoxHeight(r.ring, upright, sc.view)!;
      const dims = boxDimensions(r.ring, r.heightM, 3);
      expect(formatUprightPill(live)).toBe(`${dims.heightM.toFixed(1)} m \u00b7 ${dims.storeys} ${dims.storeys === 1 ? 'storey' : 'storeys'}`);
    }
  });

  it('snaps the height like boxStoreys and says 1 storey in the singular', () => {
    expect(formatUprightPill(9.7)).toBe('9.6 m \u00b7 3 storeys');
    expect(formatUprightPill(9.55)).toBe('9.6 m \u00b7 3 storeys');
    expect(formatUprightPill(2.4)).toBe('2.4 m \u00b7 1 storey');
    expect(formatUprightPill(1.2)).toBe('1.2 m \u00b7 1 storey');
  });

  it('rounds edge lengths with the edge-label rounding', () => {
    const ring = ringAt([[0, 0], [9.85, 0], [9.85, 9.84], [0, 9.84]]);
    const dims = boxDimensions(ring, 9, 3);
    const texts = edgeLabels(ring, null, true).map((l) => l.text);
    expect(`${dims.widthM.toFixed(1)} m`).toBe(texts[0]);
    expect(`${dims.lengthM.toFixed(1)} m`).toBe(texts[1]);
  });
});

describe('liveBoxMass', () => {
  const ring: Position[] = [[144.9, -37.8], [144.9001, -37.8], [144.9001, -37.8001], [144.9, -37.8001]];

  it('predicts the box the upright is drawing: the footprint at the read height, in the same storeys as the height pill', () => {
    expect(liveBoxMass(ring, 10)).toEqual({ rings: [ring], storeys: 3, floorHeightM: 3.3 });
    expect(formatUprightPill(10)).toBe('9.9 m \u00b7 3 storeys');
  });

  it('shows nothing while the height is unread or out of range', () => {
    expect(liveBoxMass(ring, null)).toBeNull();
    expect(liveBoxMass(ring, BOX_MIN_HEIGHT_M * 0.5)).toBeNull();
    expect(liveBoxMass(ring, BOX_MAX_HEIGHT_M * 1.5)).toBeNull();
    expect(liveBoxMass(ring.slice(0, 2), 10)).toBeNull();
  });
});
