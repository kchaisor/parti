import type { Position } from '../geo';
import type { Ground } from '../ground';
import { EGRESS } from './apartmentRules';
import { planApartments } from './apartments';
import { MAX_BLOCKS, ccw, chordsOf, cornerChords, cross, cutRing, dot, minus, unit, type Chord, type Split } from './blocks';
import { signedAreaM } from './clip';
import { DIG_M, earthwork } from './earthwork';
import { heightsOf, topOf, type FloorHeights, type UseRule } from './floors';
import type { Layout } from './layout';
import type { Suggestions } from './mass';
import { localProjector, type Metres } from './projection';
import { EFFORT } from './stairs';
import { seamGaps, unfold } from './unfold';

/** A shape this close to its bounding rectangle is laid out as one. A small notch is not worth a cut. */
export const NEARLY_RECTANGLE = 0.9;
const MIN_BLOCK_M = 6;
/** Deeper than this, a run is mostly dark however it is cut, so it is left alone. */
const MAX_DEPTH_M = 32;
/** Up to this deep there are few homes to a floor, so one stair reaches further. */
const SHALLOW_M = 15;
/** Blocks in one straight run are sized in these steps, up to the longest its stairs could serve. */
const SIZES = { oneStair: { stepM: 0.5, maxM: 30, shallowMaxM: 40 }, twoStairs: { stepM: 2, maxM: 60, shallowMaxM: 60 }, noStair: { stepM: 1, maxM: Infinity, shallowMaxM: Infinity } };
/** Outlines with more inner corners than this are left for the person to cut. */
const MAX_SHAPES = 400;
/** In square metres of homes on one floor. A block that can't stand alone is a last resort, and a cut has to earn its keep.
 * `tooDeepM` is for each metre past DIG_M: a guess, large enough to cut a shorter block if one can still hold its lift and stair. */
const COST = { misfit: 10_000, block: 5, digM3: 0.25, tooDeepM: 300 };
/** Homes already stop at a bend, so a cut there loses nothing and gives each wing its own block. Also in square metres. */
const AT_BEND = 200;

export type Tree = null | { chord: Chord; left: Tree; right: Tree };
interface Best {
  score: number;
  tree: Tree;
}

/** The rectangle around a ring, square to its longest wall. */
export function frameOf(ring: Metres[]) {
  let u: Metres = [1, 0];
  let longest = 0;
  ring.forEach((a, i) => {
    const d = minus(ring[(i + 1) % ring.length], a);
    if (Math.hypot(...d) > longest) [longest, u] = [Math.hypot(...d), unit(d)!];
  });
  const [along, across] = [ring.map((p) => dot(p, u)), ring.map((p) => cross(u, p))];
  const [a0, c0] = [Math.min(...along), Math.min(...across)];
  const [length, depth] = [Math.max(...along) - a0, Math.max(...across) - c0];
  return length >= depth ? { u, a0, c0, length, depth } : { u: [-u[1], u[0]] as Metres, a0: c0, c0: -(a0 + length), length: depth, depth: length };
}

/** Cuts a run across at each of these places along `u`, given furthest first, so each cut leaves the rest of the run on its other side. */
export function cutAcross(ring: Metres[], u: Metres, [at, ...more]: number[]): Tree {
  if (at === undefined) return null;
  const p: Metres = [u[0] * at, u[1] * at];
  const chord = chordsOf(ring, [p, [p[0] - u[1], p[1] + u[0]]]).sort((x, y) => y.to - y.from - (x.to - x.from))[0];
  const parts = chord && cutRing(ring, chord);
  return parts ? { chord, left: cutAcross(parts.left, u, more), right: null } : null;
}

export const splitFrom = (t: Tree, storeys: number, unproject: (m: Metres) => Position): Split =>
  t ? { cut: [unproject(t.chord.a), unproject(t.chord.b)], left: splitFrom(t.left, storeys, unproject), right: splitFrom(t.right, storeys, unproject) } : { storeys };

export const countBlocks = (t: Tree): number => (t ? countBlocks(t.left) + countBlocks(t.right) : 1);

/**
 * Cuts an apartment building into the blocks that keep the most floor in homes when each stands on its own: a lift, no more
 * stairs than its height calls for, and whole apartments. So any of them can go up or down without upsetting the next.
 * With `ground`, each block also stands on a level of its own, so cuts that keep the blocks close to the ground are worth more.
 * null when it is best left whole, or its walls are not square enough to lay out.
 */
export function autoSplit(outline: Position[], storeys: number, heights: FloorHeights, layout: Pick<Layout, 'minM2' | 'access'> = {}, ground: Ground | null = null): Split | null {
  const local = localProjector(outline[0]);
  if (planApartments(outline, [{ path: '', ring: outline, storeys }], heights, { access: layout.access }, EFFORT.draft).kind === 'none') return null;
  const stairs = storeys === 1 ? 0 : topOf(heights, storeys - 1) > EGRESS.twoStairsAboveM ? 2 : 1;

  const sizes = [SIZES.noStair, SIZES.oneStair, SIZES.twoStairs][stairs];

  /** A block that needs more stairs than its height calls for is a misfit, so there is no point finding out how many. */
  const effort = { ...EFFORT.draft, mostStairs: Math.max(1, stairs) };
  const drawn = ccw(outline.map(local.project));
  // Wings that meet at an angle are swung out straight, cut there, and the cuts put back.
  const straight = unfold(drawn);
  const bends = straight?.bends ?? [];
  const onGround = (p: Metres) => local.unproject(straight?.fold(p) ?? p);

  const boxes = new Map<string, number>();
  /** How good a plain rectangle is as a block. */
  const boxScore = (length: number, depth: number): number => {
    const [w, d] = [Math.round(length * 10) / 10, Math.round(depth * 10) / 10];
    const key = `${w}|${d}`;
    let score = boxes.get(key);
    if (score === undefined) {
      const ring = ([[0, 0], [w, 0], [w, d], [0, d]] as Metres[]).map(local.unproject);
      const plan = planApartments(ring, [{ path: '', ring, storeys }], heights, { minM2: layout.minM2, access: layout.access }, effort);
      const homes = plan.kind === 'ok' ? plan.floors[0].homes.reduce((sum, h) => sum + h.areaM2, 0) : 0;
      score = homes - COST.block - (plan.kind === 'ok' && plan.stairs <= stairs && plan.floors.every((f) => f.escapes) ? 0 : COST.misfit);
      boxes.set(key, score);
    }
    return score;
  };

  /** The best places to cut one straight run. */
  const cutRun = (ring: Metres[]): Best => {
    const frame = frameOf(ring);
    const { u, a0, length, depth } = frame;
    if (depth > MAX_DEPTH_M) return { score: -COST.misfit, tree: null };
    const dug = ground && earthwork((m) => ground.at(onGround(m)), ring, frame);
    const maxM = depth <= SHALLOW_M ? sizes.shallowMaxM : sizes.maxM;
    const steps = Math.max(1, Math.round(length / sizes.stepM));
    const step = length / steps;
    const axis = Math.abs(u[0]) > Math.abs(u[1]) ? 0 : 1;
    const across = ring.map((p) => p[1 - axis]);
    const seams = bends.filter((b) => b.axis === axis).map((b) => b.at * Math.sign(u[axis]) - a0).filter((s) => s > MIN_BLOCK_M && s < length - MIN_BLOCK_M);
    const shut = seamGaps(bends, axis, Math.min(...across), Math.max(...across)).map((g) => g.map((v) => v * Math.sign(u[axis]) - a0).sort((p, q) => p - q));
    // Beside a bend the only place to cut is along its seam.
    const spots = [...Array.from({ length: steps + 1 }, (_, i) => i * step).filter((s, i) => i === 0 || i === steps || !shut.some(([lo, hi]) => s > lo && s < hi)), ...seams].sort((p, q) => p - q);
    const n = spots.length - 1;
    const best: { score: number; from: number }[] = [{ score: 0, from: 0 }];
    for (let j = 1; j <= n; j++) {
      best[j] = { score: -Infinity, from: 0 };
      for (let i = j - 1; i >= 0; i--) {
        const size = spots[j] - spots[i];
        const whole = j - i === n;
        if (!whole && (size < MIN_BLOCK_M || size > maxM)) continue;
        // A run longer than its stairs can serve is a misfit, with no need to lay it out.
        const stand = dug?.(spots[i], spots[j]);
        const earth = stand ? COST.digM3 * stand.m3 + COST.tooDeepM * Math.max(0, stand.digM - DIG_M) : 0;
        const score = best[i].score - earth + (size > maxM ? -COST.misfit : boxScore(size, depth)) + (seams.includes(spots[j]) ? AT_BEND : 0);
        if (score > best[j].score) best[j] = { score, from: i };
      }
    }
    const cuts: number[] = [];
    for (let j = best[n].from; j > 0; j = best[j].from) cuts.push(a0 + spots[j]);
    return { score: best[n].score, tree: cutAcross(ring, u, cuts) };
  };

  const shapes = new Map<string, Best>();
  const solve = (ring: Metres[]): Best => {
    const key = ring.map((p) => p.map((v) => v.toFixed(1)).join()).sort().join(' ');
    const known = shapes.get(key);
    if (known) return known;
    const { length, depth } = frameOf(ring);
    let best: Best = { score: -Infinity, tree: null };
    if (Math.abs(signedAreaM(ring)) >= NEARLY_RECTANGLE * length * depth) best = cutRun(ring);
    else {
      for (const chord of cornerChords(ring)) {
        const parts = shapes.size < MAX_SHAPES && cutRing(ring, chord);
        if (!parts) continue;
        const [left, right] = [solve(parts.left), solve(parts.right)];
        if (left.score + right.score > best.score) best = { score: left.score + right.score, tree: { chord, left: left.tree, right: right.tree } };
      }
    }
    shapes.set(key, best);
    return best;
  };

  const { score, tree } = solve(straight?.ring ?? drawn);
  if (!tree || score === -Infinity || countBlocks(tree) > MAX_BLOCKS) return null;
  return splitFrom(tree, storeys, onGround);
}

/** The same for a building as it stands, at its tallest. */
export const autoSplitOf = (s: { ring: Position[]; suggestions: Suggestions; uses?: UseRule[]; layout?: Layout }, ground: Ground | null = null) => autoSplit(s.ring, s.suggestions.storeys, heightsOf(s), s.layout, ground);
