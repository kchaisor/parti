import type { ViewCamera } from './viewCamera';

/** Finds closed loops made of whole strokes, so a roof still reads when hidden lines cross it. */
interface Px {
  x: number;
  y: number;
}

const MAX_LOOPS = 40;
const MAX_LOOP_STROKES = 12;
const MAX_STEPS = 20000;
const UPRIGHT_TOLERANCE_COS = Math.cos((9 * Math.PI) / 180);
const MIN_JOIN_PX = 14;
const MAX_JOIN_PX = 30;

const dist = (a: Px, b: Px) => Math.hypot(a.x - b.x, a.y - b.y);

/** Whether a stroke runs the way a vertical edge would at that spot in this view. */
export function isUpright(stroke: Px[], cam: ViewCamera): boolean {
  const a = stroke[0];
  const b = stroke[stroke.length - 1];
  const len = dist(a, b);
  const travelled = stroke.reduce((n, p, i) => n + (i ? dist(stroke[i - 1], p) : 0), 0);
  if (len < 4 || travelled > len * 1.3) return false;
  const foot = cam.atHeight(a.y > b.y ? a : b, 0);
  if (!foot) return false;
  const p = cam.project([...foot, 0]);
  const q = cam.project([...foot, 1]);
  const cos = ((b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y)) / (len * dist(p, q));
  return Math.abs(cos) >= UPRIGHT_TOLERANCE_COS;
}

export function strokeLoops(strokes: Px[][], cam: ViewCamera, size: number): Px[][] {
  const join = Math.min(MAX_JOIN_PX, Math.max(MIN_JOIN_PX, size * 0.06));
  const lines = strokes.filter((s) => s.length > 1 && !isUpright(s, cam));
  const loops: Px[][] = [];
  const open: Px[][] = [];
  for (const s of lines) {
    if (s.length > 8 && dist(s[0], s[s.length - 1]) <= join * 1.5) loops.push(s);
    else open.push(s);
  }
  const reversed = open.map((s) => [...s].reverse());
  let steps = 0;
  // Each loop is found from its lowest-numbered stroke only.
  const walk = (first: number, path: Px[][], used: Set<number>) => {
    if (++steps > MAX_STEPS || loops.length >= MAX_LOOPS) return;
    const tail = path[path.length - 1];
    const end = tail[tail.length - 1];
    if (path.length >= 2 && dist(end, path[0][0]) <= join) {
      loops.push(path.flat());
      return;
    }
    if (path.length >= MAX_LOOP_STROKES) return;
    for (let i = first + 1; i < open.length; i++) {
      if (used.has(i)) continue;
      for (const s of [open[i], reversed[i]]) {
        if (dist(end, s[0]) > join) continue;
        used.add(i);
        walk(first, [...path, s], used);
        used.delete(i);
      }
    }
  };
  for (let i = 0; i < open.length; i++) walk(i, [open[i]], new Set([i]));
  return loops;
}
