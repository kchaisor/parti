import { insideRing, selfIntersects, signedAreaM } from './clip';
import { inkShapes } from './inkRegions';
import type { Metres } from './projection';
import { RIGID_FORM, RIGID_FREEHAND, rigidRing, rigidShape, type RigidShape } from './rigid';
import { strokeLoops } from './strokeLoops';
import { outlineFromStroke } from './strokeOutline';
import type { Point3, ViewCamera } from './viewCamera';

/**
 * Reads a building drawn as a 3D sketch in the tilted view. The camera is known, so the reader tries each closed
 * shape in the ink as a roof and as a base, at a range of heights, draws the building that would give, and keeps
 * the one whose edges best match the strokes.
 */
interface Px {
  x: number;
  y: number;
}

export interface FormReading {
  /** Footprint on the ground, in the camera's local metres. */
  footprint: Metres[];
  curved: boolean;
  /** The outline before its walls were made square, when that changed it. */
  loose?: Metres[];
  /** Metres, or null when only a flat outline has been drawn so far. */
  heightM: number | null;
  /** 0 to 1: how well the building's edges and the strokes match. */
  match: number;
}

const GAPS_PX = [10, 22];
const INK_STEP_PX = 5;
/** The first pass looks at every third ink point, and drops a building as soon as too few of its edges were drawn. */
const ROUGH_INK_SKIP = 3;
const ROUGH_MIN_DRAWN = 0.3;
const SAME_OUTLINE_PX = 4;
const EDGE_STEP_PX = 7;
const ROUGH_EDGE_STEP_PX = 16;
const MIN_HEIGHT_M = 2.5;
const MAX_HEIGHT_M = 150;
const HEIGHT_STEPS = 34;
const REFINE_STEPS = 9;
const SHORTLIST = 24;
const MIN_AREA_M2 = 4;
const MIN_EXPLAINED = 0.8;
/** Wavier strokes are still accepted when they come out as a square-cornered building. */
const MIN_EXPLAINED_RIGID = 0.68;
const MIN_DRAWN = 0.4;
const FLAT_EXPLAINED = 0.9;
/** A simpler building wins when two match about as well. */
const CORNER_COST = 0.012;
/** Curved shapes have a corner at every facet; only the outer uprights are drawn by hand. */
const SILHOUETTE_ONLY_TURN = Math.PI / 5;

interface Edge {
  a: Point3;
  b: Point3;
  /** False for an edge on the far side: fine if it was drawn, not missed if it was not. */
  expected: boolean;
}

const lerp3 = (a: Point3, b: Point3, t: number): Point3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function sampleInk(strokes: Px[][]): Px[] {
  return strokes.flatMap((s) => {
    const out: Px[] = s.length ? [s[0]] : [];
    for (const p of s) if (Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) >= INK_STEP_PX) out.push(p);
    return out;
  });
}

function distToSegment(p: Px, a: Px, b: Px): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Distance from any pixel to the nearest ink, looked up from a grid. */
function inkDistance(ink: Px[], reach: number) {
  const buckets = new Map<string, Px[]>();
  const key = (x: number, y: number) => `${x},${y}`;
  for (const p of ink) {
    const k = key(Math.floor(p.x / reach), Math.floor(p.y / reach));
    const list = buckets.get(k);
    if (list) list.push(p);
    else buckets.set(k, [p]);
  }
  return (p: Px): number => {
    const cx = Math.floor(p.x / reach);
    const cy = Math.floor(p.y / reach);
    let best = Infinity;
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const q of buckets.get(key(x, y)) ?? []) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
      }
    }
    return best;
  };
}

function buildingEdges(ring: Metres[], h: number, cam: ViewCamera): Edge[] {
  const n = ring.length;
  const ccw = signedAreaM(ring) > 0 ? 1 : -1;
  const facing = ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    const nx = (b[1] - a[1]) * ccw;
    const ny = -(b[0] - a[0]) * ccw;
    return nx * (cam.centre[0] - a[0]) + ny * (cam.centre[1] - a[1]) > 0;
  });
  const edges: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % n];
    const [px, py] = ring[(i + n - 1) % n];
    const turn = Math.abs(Math.atan2((ax - px) * (by - ay) - (ay - py) * (bx - ax), (ax - px) * (bx - ax) + (ay - py) * (by - ay)));
    const before = facing[(i + n - 1) % n];
    const silhouette = before !== facing[i];
    edges.push({ a: [ax, ay, h], b: [bx, by, h], expected: true });
    edges.push({ a: [ax, ay, 0], b: [bx, by, 0], expected: facing[i] });
    edges.push({ a: [ax, ay, 0], b: [ax, ay, h], expected: silhouette || (turn > SILHOUETTE_ONLY_TURN && (before || facing[i])) });
  }
  return edges;
}

/** Whether the building itself hides this point from the camera. */
function hidden(p: Point3, ring: Metres[], h: number, cam: ViewCamera): boolean {
  const [cx, cy, cz] = cam.centre;
  const top = cz > h ? (h - p[2]) / (cz - p[2]) : 1;
  for (const t of [0.04, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 0.97]) {
    const s = t * top;
    if (insideRing([p[0] + (cx - p[0]) * s, p[1] + (cy - p[1]) * s], ring)) return true;
  }
  return false;
}

interface Scored {
  reading: FormReading;
  explained: number;
  drawn: number;
}

/** The ring with one corner removed, or with one wall removed and its neighbours run on until they meet. */
function simplerRings(ring: Metres[]): Metres[][] {
  const n = ring.length;
  if (n <= 3) return [];
  const out: Metres[][] = [];
  for (let i = 0; i < n; i++) {
    out.push(ring.filter((_, k) => k !== i));
    const [a, b, c, d] = [ring[(i + n - 1) % n], ring[i], ring[(i + 1) % n], ring[(i + 2) % n]];
    const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
    const cross = ux * vy - uy * vx;
    if (Math.abs(cross) < 0.2 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) continue;
    const t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / cross;
    const meet: Metres = [a[0] + ux * t, a[1] + uy * t];
    out.push(ring.flatMap((p, k) => (k === i ? [meet] : k === (i + 1) % n ? [] : [p])));
  }
  return out.filter((r) => Math.abs(signedAreaM(r)) >= MIN_AREA_M2 && !selfIntersects(r));
}

const FIT_STEPS_M = [0.6, 0.3, 0.15, 0.07];
const FIT_PASSES = 4;
const FIT_SAMPLES = 12;

interface Fit {
  ring: Metres[];
  h: number | null;
}

/** How far a building's drawn edges are from the strokes, both ways. Edges nobody drew must not pull on the fit. */
function inkCost(start: Fit, ink: Px[], cam: ViewCamera, reach: number, near: (p: Px) => number) {
  const linesOf = ({ ring, h }: Fit): [Px, Px][] => {
    const base = ring.map((p) => cam.project([...p, 0]));
    const next = (i: number) => (i + 1) % ring.length;
    const lines = base.map((p, i): [Px, Px] => [p, base[next(i)]]);
    if (h === null) return lines;
    const top = ring.map((p) => cam.project([...p, h]));
    return [...lines, ...top.map((p, i): [Px, Px] => [p, top[next(i)]]), ...top.map((p, i): [Px, Px] => [p, base[i]])];
  };
  /** Mean squared miss from points along an edge to the ink. */
  const miss = ([a, b]: [Px, Px]): number => {
    let sum = 0;
    for (let k = 0; k <= FIT_SAMPLES; k++) {
      const t = k / FIT_SAMPLES;
      sum += Math.min(reach, near({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) ** 2;
    }
    return sum / (FIT_SAMPLES + 1);
  };
  const drawn = linesOf(start).map((l) => miss(l) < (reach * reach) / 2);
  return (fit: Fit): number => {
    const lines = linesOf(fit).filter((_, i) => drawn[i]);
    let sum = 0;
    for (const p of ink) {
      let d = reach;
      for (const [a, b] of lines) d = Math.min(d, distToSegment(p, a, b));
      sum += d * d;
    }
    return sum / ink.length + lines.reduce((n, l) => n + miss(l), 0) / Math.max(1, lines.length);
  };
}

/** The same roof on screen, at another height. */
function slideRoof(ring: Metres[], from: number, to: number, cam: ViewCamera): Metres[] | null {
  const slid = ring.map((p) => cam.atHeight(cam.project([...p, from]), to));
  return slid.every((p) => p !== null) ? (slid as Metres[]) : null;
}

/** Nudges corners and height until the building's edges run through the middle of the strokes. */
function fitToInk(reading: FormReading, ink: Px[], cam: ViewCamera, reach: number, near: (p: Px) => number): FormReading {
  if (reading.curved) return reading;
  let best: Fit = { ring: reading.footprint, h: reading.heightM };
  const cost = inkCost(best, ink, cam, reach, near);
  let least = cost(best);
  const attempt = (fit: Fit | null) => {
    if (!fit || (fit.h !== null && fit.h < MIN_HEIGHT_M) || selfIntersects(fit.ring)) return;
    const c = cost(fit);
    if (c < least) [best, least] = [fit, c];
  };
  for (const step of FIT_STEPS_M) {
    for (let pass = 0; pass < FIT_PASSES; pass++) {
      const before = least;
      for (let i = 0; i < best.ring.length; i++) {
        for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
          attempt({ ...best, ring: best.ring.map((p, k): Metres => (k === i ? [p[0] + dx, p[1] + dy] : p)) });
        }
      }
      for (const dh of [step, -step]) {
        if (best.h === null) break;
        const [from, h] = [best.h, best.h + dh];
        attempt({ ring: best.ring, h });
        const slid = slideRoof(best.ring, from, h, cam);
        attempt(slid && { ring: slid, h });
      }
      if (least === before) break;
    }
  }
  return { ...reading, footprint: best.ring, heightM: best.h };
}

/** Makes the walls square when the footprint is close to that, then slides and turns the whole shape onto the strokes. */
function makeRigid(reading: FormReading, ink: Px[], cam: ViewCamera, reach: number, near: (p: Px) => number): FormReading {
  const { footprint: loose, heightM } = reading;
  const centre: Metres = [loose.reduce((n, p) => n + p[0], 0) / loose.length, loose.reduce((n, p) => n + p[1], 0) / loose.length];
  const seen = (p: Metres): Metres => {
    const px = cam.project([p[0] + centre[0], p[1] + centre[1], heightM ?? 0]);
    return [px.x, px.y];
  };
  const local = loose.map((p): Metres => [p[0] - centre[0], p[1] - centre[1]]);
  const place = (s: RigidShape) => rigidRing(s).map((p): Metres => [p[0] + centre[0], p[1] + centre[1]]);
  const wide = reach * 1.5;
  // A curve must stay close to square to be squared, but the tilt makes the wobble of straight walls look larger than it was.
  const shape = rigidShape(local, reading.curved ? RIGID_FREEHAND : RIGID_FORM, seen);
  if (!shape) return reading;
  let best = { shape, h: heightM };
  const cost = inkCost({ ring: place(shape), h: heightM }, ink, cam, wide, (p) => Math.min(wide, near(p)));
  let least = cost({ ring: place(shape), h: heightM });
  const corners = shape.offsets.length;
  const area = Math.abs(signedAreaM(place(shape)));
  const attempt = (next: typeof best) => {
    if (next.h !== null && next.h < MIN_HEIGHT_M) return;
    const ring = place(next.shape);
    // The drawing decides where the walls go, but not which walls there are.
    if (selfIntersects(ring) || Math.abs(Math.abs(signedAreaM(ring)) / area - 1) > 0.35) return;
    const c = cost({ ring, h: next.h });
    if (c < least) [best, least] = [next, c];
  };
  const shifted = (s: RigidShape, i: number, by: number): RigidShape => ({ ...s, offsets: s.offsets.map((o, k) => (k === i ? o + by : o)) });
  for (const step of FIT_STEPS_M) {
    for (let pass = 0; pass < FIT_PASSES; pass++) {
      const before = least;
      for (const by of [step, -step]) {
        attempt({ ...best, shape: { ...best.shape, angle: best.shape.angle + by * 0.1 } });
        for (let i = 0; i < corners; i++) attempt({ ...best, shape: shifted(best.shape, i, by) });
        for (const odd of [0, 1]) attempt({ ...best, shape: { ...best.shape, offsets: best.shape.offsets.map((o, k) => (k % 2 === odd ? o + by : o)) } });
        if (best.h === null) continue;
        const h = best.h + by;
        attempt({ ...best, h });
        const slid = slideRoof(place(best.shape), best.h, h, cam);
        // A roof seen at another height is the same shape, moved and scaled, so its walls keep their direction.
        if (slid) {
          const [c, s] = [Math.cos(best.shape.angle), Math.sin(best.shape.angle)];
          const offsets = best.shape.offsets.map((_, i) => {
            const [x, y] = [slid[i][0] - centre[0], slid[i][1] - centre[1]];
            return i % 2 === 0 ? y * c - x * s : x * c + y * s;
          });
          attempt({ shape: { ...best.shape, offsets }, h });
        }
      }
      if (least === before) break;
    }
  }
  return { ...reading, footprint: place(best.shape), heightM: best.h, curved: false, loose };
}

export function readFormSketch(strokes: Px[][], cam: ViewCamera): FormReading | null {
  const reader = formReader(strokes, cam);
  for (;;) {
    const step = reader.next();
    if (step.done) return step.value;
  }
}

/** The same reading in short steps, so it can run between frames without holding up the pen. */
export function* formReader(strokes: Px[][], cam: ViewCamera): Generator<void, FormReading | null> {
  const ink = sampleInk(strokes);
  if (ink.length < 6) return null;
  const xs = ink.map((p) => p.x);
  const ys = ink.map((p) => p.y);
  const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const reach = Math.min(16, Math.max(8, size * 0.035));
  const near = inkDistance(ink, reach);
  const credit = (d: number) => (d >= reach ? 0 : d <= reach / 2 ? 1 : 2 - (2 * d) / reach);

  const roughInk = ink.filter((_, i) => i % ROUGH_INK_SKIP === 0);

  const outlines: { points: Px[]; curved: boolean }[] = [];
  for (const c of [...strokeLoops(strokes, cam, size), ...GAPS_PX.flatMap((gap) => inkShapes(strokes, gap))]) {
    yield;
    const o = outlineFromStroke(c);
    const same = (q: Px[]) => q.length === o?.points.length && q.every((a) => o.points.some((b) => Math.hypot(a.x - b.x, a.y - b.y) < SAME_OUTLINE_PX));
    if (o && !outlines.some((q) => same(q.points))) outlines.push(o);
  }

  const score = (ring: Metres[], curved: boolean, h: number | null, fine: boolean): Scored | null => {
    const edges = h === null ? ring.map((a, i): Edge => ({ a: [...a, 0], b: [...ring[(i + 1) % ring.length], 0], expected: true })) : buildingEdges(ring, h, cam);
    let want = 0;
    let got = 0;
    const lines: [Px, Px][] = [];
    for (const e of edges) {
      const a = cam.project(e.a);
      const b = cam.project(e.b);
      lines.push([a, b]);
      if (!e.expected) continue;
      const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / (fine ? EDGE_STEP_PX : ROUGH_EDGE_STEP_PX)));
      for (let k = 0; k < steps; k++) {
        const p = lerp3(e.a, e.b, (k + 0.5) / steps);
        if (fine && h !== null && p[2] < h && hidden(p, ring, h, cam)) continue;
        want++;
        got += credit(near(cam.project(p)));
      }
    }
    if (want === 0 || (!fine && got / want < ROUGH_MIN_DRAWN)) return null;
    const points = fine ? ink : roughInk;
    let used = 0;
    for (const p of points) {
      let d = Infinity;
      for (const [a, b] of lines) {
        d = Math.min(d, distToSegment(p, a, b));
        if (d <= reach / 2) break;
      }
      used += credit(d);
    }
    const explained = used / points.length;
    const drawn = got / want;
    const corners = curved ? 4 : ring.length;
    const match = explained + drawn === 0 ? 0 : (2 * explained * drawn) / (explained + drawn) - CORNER_COST * corners;
    return { reading: { footprint: ring, curved, heightM: h, match }, explained, drawn };
  };

  const ringAt = (pts: Px[], h: number): Metres[] | null => {
    const ring = pts.map((p) => cam.atHeight(p, h));
    if (ring.some((p) => p === null)) return null;
    const ok = ring as Metres[];
    return Math.abs(signedAreaM(ok)) >= MIN_AREA_M2 && !selfIntersects(ok) ? ok : null;
  };

  let flat: Scored | null = null;
  const rough: { s: Scored; pts: Px[]; roof: boolean; h: number }[] = [];
  const ratio = (MAX_HEIGHT_M / MIN_HEIGHT_M) ** (1 / (HEIGHT_STEPS - 1));
  for (const { points, curved } of outlines) {
    yield;
    const base = ringAt(points, 0);
    if (base) {
      const s = score(base, curved, null, true);
      if (s && (!flat || s.reading.match > flat.reading.match)) flat = s;
    }
    for (const roof of [true, false]) {
      let best: (typeof rough)[number] | null = null;
      for (let k = 0; k < HEIGHT_STEPS; k++) {
        const h = MIN_HEIGHT_M * ratio ** k;
        const ring = roof ? ringAt(points, h) : base;
        const s = ring && score(ring, curved, h, false);
        if (s && (!best || s.reading.match > best.s.reading.match)) best = { s, pts: points, roof, h };
      }
      if (best) rough.push(best);
    }
  }
  const simplify = (from: Scored): Scored => {
    let best = from;
    for (let improved = !from.reading.curved; improved; ) {
      improved = false;
      for (const ring of simplerRings(best.reading.footprint)) {
        const s = score(ring, false, best.reading.heightM, true);
        if (s && s.reading.match > best.reading.match) {
          best = s;
          improved = true;
        }
      }
    }
    return best;
  };
  const finish = (s: Scored) => makeRigid(fitToInk(simplify(s).reading, ink, cam, reach, near), ink, cam, reach, near);
  if (flat && flat.explained >= FLAT_EXPLAINED) return finish(flat);

  rough.sort((a, b) => b.s.reading.match - a.s.reading.match);
  let winner: Scored | null = null;
  for (const { s, pts, roof, h } of rough.slice(0, SHORTLIST)) {
    yield;
    for (let k = -REFINE_STEPS; k <= REFINE_STEPS; k++) {
      const height = h * ratio ** (k / REFINE_STEPS);
      const ring = roof ? ringAt(pts, height) : s.reading.footprint;
      const fine = ring && score(ring, s.reading.curved, height, true);
      if (fine && (!winner || fine.reading.match > winner.reading.match)) winner = fine;
    }
  }
  if (!winner || winner.explained < MIN_EXPLAINED_RIGID || winner.drawn < MIN_DRAWN) return null;
  const read = finish(winner);
  return winner.explained >= MIN_EXPLAINED || read.loose ? read : null;
}
