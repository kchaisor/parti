/**
 * Turns a rough hand-drawn loop into a clean outline. Works in screen pixels, because hand wobble is even on
 * the screen but not on the ground: in a tilted view a few pixels away from you can be metres.
 */
export interface Px {
  x: number;
  y: number;
}

const MIN_LOOP_PX = 12;
const TOLERANCE_FRACTION = 0.03;
const MIN_TOLERANCE_PX = 3;
const MAX_TOLERANCE_PX = 9;
const RESAMPLE_PX = 2;
/** How much of each end of the stroke may be an overshoot or a gap at the closing corner. */
const END_FRACTION = 0.25;
/** An edge shorter than this many tolerances, between two turns the same way, is a rounded corner. */
const ROUNDED_CORNER_TOLERANCES = 4;
const MIN_CORNER_TURN = (35 * Math.PI) / 180;
const MAX_CORNER_TURN = (145 * Math.PI) / 180;
/** A curve is a run of at least this many gentle turns the same way. */
const CURVE_MIN_TURNS = 3;
const CURVE_MAX_TURN = (62 * Math.PI) / 180;
/** Shorter than this many tolerances, the run is a corner the hand rounded off. */
const CURVE_MIN_LENGTH_TOLERANCES = 10;
const CURVE_TOLERANCE_FRACTION = 0.4;
const FIT_TRIM_FRACTION = 0.15;
const MAX_FIT_SHIFT_TOLERANCES = 4;

const dist = (a: Px, b: Px) => Math.hypot(a.x - b.x, a.y - b.y);
const mod = (i: number, n: number) => ((i % n) + n) % n;

function chordDistance(p: Px, a: Px, b: Px): number {
  const len = dist(a, b);
  return len === 0 ? dist(p, a) : Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
}

function resample(stroke: Px[]): Px[] {
  const out = [stroke[0]];
  for (const p of stroke.slice(1)) {
    const from = out[out.length - 1];
    const steps = Math.floor(dist(from, p) / RESAMPLE_PX);
    for (let k = 1; k <= steps; k++) out.push({ x: from.x + ((p.x - from.x) * k) / steps, y: from.y + ((p.y - from.y) * k) / steps });
  }
  return out;
}

function crossing(a: Px, b: Px, c: Px, d: Px): Px | null {
  const det = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (det === 0) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / det;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / det;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) } : null;
}

/** Cuts the tails off a loop whose ends cross, or whose end runs past its start. */
function closeLoop(pts: Px[], tolerance: number): Px[] {
  const n = pts.length;
  const span = Math.floor(n * END_FRACTION);
  for (let i = 0; i < span; i++) {
    for (let j = n - 2; j >= n - 1 - span && j > i + 1; j--) {
      const x = crossing(pts[i], pts[i + 1], pts[j], pts[j + 1]);
      if (x) return [x, ...pts.slice(i + 1, j + 1)];
    }
  }
  // No crossing: cut where the end comes closest to the start, if it then runs on past it.
  let best = { i: 0, j: n - 1, d: dist(pts[0], pts[n - 1]) };
  for (let j = n - 1; j >= n - 1 - span; j--) {
    const d = dist(pts[0], pts[j]);
    if (d < best.d) best = { i: 0, j, d };
  }
  for (let i = 0; i < span; i++) {
    const d = dist(pts[i], pts[n - 1]);
    if (d < best.d) best = { i, j: n - 1, d };
  }
  return best.d <= tolerance * 2 ? pts.slice(best.i, best.j + 1) : pts;
}

/** Douglas-Peucker on a closed loop. Returns indices into the loop, in order. */
function simplifyLoop(pts: Px[], tolerance: number, fixed: number[]): number[] {
  const n = pts.length;
  const keep = new Set(fixed);
  const stack = fixed.map((from, k): [number, number] => [from, k + 1 < fixed.length ? fixed[k + 1] : fixed[0] + n]);
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = -1;
    let worstD = tolerance;
    for (let i = lo + 1; i < hi; i++) {
      const d = chordDistance(pts[i % n], pts[lo % n], pts[hi % n]);
      if (d > worstD) {
        worst = i;
        worstD = d;
      }
    }
    if (worst >= 0) {
      keep.add(worst % n);
      stack.push([lo, worst], [worst, hi]);
    }
  }
  return [...keep].sort((a, b) => a - b);
}

function farthest(pts: Px[], from: Px): number {
  let best = 0;
  pts.forEach((p, i) => {
    if (dist(p, from) > dist(pts[best], from)) best = i;
  });
  return best;
}

function turnAt(a: Px, b: Px, c: Px): number {
  const t = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
  return Math.atan2(Math.sin(t), Math.cos(t));
}

interface Line {
  at: Px;
  dir: Px;
}

/** Least-squares line through the middle of an edge, so rounded corners at its ends do not bend it. */
function fitLine(pts: Px[], from: number, to: number): Line {
  const n = pts.length;
  const end = to > from ? to : to + n;
  const trim = Math.floor((end - from) * FIT_TRIM_FRACTION);
  const run: Px[] = [];
  for (let i = from + trim; i <= end - trim; i++) run.push(pts[i % n]);
  const at = { x: run.reduce((s, p) => s + p.x, 0) / run.length, y: run.reduce((s, p) => s + p.y, 0) / run.length };
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const p of run) {
    xx += (p.x - at.x) ** 2;
    xy += (p.x - at.x) * (p.y - at.y);
    yy += (p.y - at.y) ** 2;
  }
  const a = Math.atan2(2 * xy, xx - yy) / 2;
  return { at, dir: { x: Math.cos(a), y: Math.sin(a) } };
}

function meet(a: Line, b: Line): Px | null {
  const det = a.dir.x * b.dir.y - a.dir.y * b.dir.x;
  if (Math.abs(det) < 0.2) return null;
  const t = ((b.at.x - a.at.x) * b.dir.y - (b.at.y - a.at.y) * b.dir.x) / det;
  return { x: a.at.x + t * a.dir.x, y: a.at.y + t * a.dir.y };
}

/** Marks the vertices that sit on a drawn curve, as opposed to a corner between straight walls. */
function curveVertices(pts: Px[], idx: number[], tolerance: number): boolean[] {
  const n = idx.length;
  const at = (k: number) => pts[idx[mod(k, n)]];
  const turns = idx.map((_, k) => turnAt(at(k - 1), at(k), at(k + 1)));
  const len = idx.map((_, k) => dist(at(k), at(k + 1)));
  const gentle = turns.map((t) => Math.abs(t) <= CURVE_MAX_TURN);
  /** Neighbouring edges on a curve are of similar length; a rounded corner has a short edge between long walls. */
  const joined = (k: number) => {
    const j = mod(k + 1, n);
    const [before, here, after] = [len[mod(k - 1, n)], len[k], len[j]];
    return gentle[k] && gentle[j] && Math.sign(turns[k]) === Math.sign(turns[j]) && here * 3 > Math.min(before, after);
  };
  const curved = new Array<boolean>(n).fill(false);
  for (let start = 0; start < n; start++) {
    const run = [start];
    while (run.length < n && joined(run[run.length - 1])) run.push(mod(run[run.length - 1] + 1, n));
    const runLength = run.slice(0, -1).reduce((sum, k) => sum + len[k], 0);
    if (run.length >= CURVE_MIN_TURNS && runLength >= CURVE_MIN_LENGTH_TOLERANCES * tolerance) for (const k of run) curved[k] = true;
  }
  return curved;
}

export interface StrokeOutline {
  points: Px[];
  /** True when part of the loop was drawn as a curve, so it must not be squared up. */
  curved: boolean;
}

export function outlineFromStroke(stroke: Px[]): StrokeOutline | null {
  if (stroke.length < 3) return null;
  const xs = stroke.map((p) => p.x);
  const ys = stroke.map((p) => p.y);
  const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (size < MIN_LOOP_PX) return null;
  const tolerance = Math.min(MAX_TOLERANCE_PX, Math.max(MIN_TOLERANCE_PX, size * TOLERANCE_FRACTION));

  const loop = closeLoop(resample(stroke), tolerance);
  const n = loop.length;
  if (n < 6) return null;
  const centre = { x: loop.reduce((s, p) => s + p.x, 0) / n, y: loop.reduce((s, p) => s + p.y, 0) / n };
  // Start from two real corners, not from wherever the pen happened to land.
  const a = farthest(loop, centre);
  const b = farthest(loop, loop[a]);
  if (a === b) return null;
  let idx = simplifyLoop(loop, tolerance, [a, b].sort((p, q) => p - q));
  if (idx.length < 3) return null;

  const curved = curveVertices(loop, idx, tolerance);
  if (curved.some(Boolean)) {
    const fine = simplifyLoop(loop, tolerance * CURVE_TOLERANCE_FRACTION, idx);
    const isCurved = new Set(idx.filter((_, k) => curved[k]));
    const corners = idx;
    const curvedEdge = (i: number) => {
      const k = corners.filter((v) => v <= i).length - 1;
      const from = corners[mod(k, corners.length)];
      const to = corners[mod(k + 1, corners.length)];
      return isCurved.has(from) && isCurved.has(to);
    };
    idx = fine.filter((i) => corners.includes(i) || curvedEdge(i));
    const points = idx.map((i) => loop[i]);
    return { points, curved: true };
  }

  // Two close turns the same way are one corner the hand rounded off: drop the short edge between them.
  interface Edge {
    from: number;
    to: number;
  }
  let edges: Edge[] = idx.map((from, k) => ({ from, to: idx[mod(k + 1, idx.length)] }));
  for (let merged = true; merged && edges.length > 3; ) {
    merged = false;
    const m = edges.length;
    const short = edges
      .map((e, k) => ({ k, len: dist(loop[e.from], loop[e.to]) }))
      .filter((e) => e.len < tolerance * ROUNDED_CORNER_TOLERANCES)
      .sort((p, q) => p.len - q.len);
    for (const { k } of short) {
      const prev = edges[mod(k - 1, m)];
      const e = edges[k];
      const next = edges[mod(k + 1, m)];
      const t1 = turnAt(loop[prev.from], loop[prev.to], loop[e.to]);
      const t2 = turnAt(loop[e.from], loop[e.to], loop[next.to]);
      const total = Math.abs(t1 + t2);
      if (Math.sign(t1) !== Math.sign(t2) || total < MIN_CORNER_TURN || total > MAX_CORNER_TURN) continue;
      edges = edges.filter((_, i) => i !== k);
      merged = true;
      break;
    }
  }

  const lines = edges.map((e) => fitLine(loop, e.from, e.to));
  const m = edges.length;
  const points = edges.flatMap((e, k): Px[] => {
    const prev = edges[mod(k - 1, m)];
    const x = meet(lines[mod(k - 1, m)], lines[k]);
    const gap = dist(loop[prev.to], loop[e.from]);
    const near = x && Math.min(dist(x, loop[prev.to]), dist(x, loop[e.from])) <= tolerance * MAX_FIT_SHIFT_TOLERANCES + gap;
    if (x && near) return [x];
    return gap > 0 ? [loop[prev.to], loop[e.from]] : [loop[e.from]];
  });
  return points.length >= 3 ? { points, curved: false } : null;
}
