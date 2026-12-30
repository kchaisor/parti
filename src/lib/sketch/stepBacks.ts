import type { Position } from '../geo';
import { blocksOf, type Block, type Split } from './blocks';
import { insideRing, selfIntersects, signedAreaM } from './clip';
import { pointSegmentDistance } from './measure';
import { cutoutsOf, pierced, type Opening } from './openings';
import { localProjector, type Metres } from './projection';

/** Floors from `from` up stand further in than the floor below. */
export interface StepBack {
  from: number;
  depthM: number;
  /** Only walls facing about this way, in degrees from north. Left out, every outside wall. */
  facingDeg?: number;
}

/** A block between two step-backs. It counts as standing on the ground up to `storeys`: what it covers below `from` is inside the tier under it. */
export interface Tier extends Block {
  /** The lowest floor with this outline. */
  from: number;
}

export const MIN_STEP_M = 0.5;
export const MAX_STEP_M = 20;
export const validStep = (m: number) => Number.isFinite(m) && m >= MIN_STEP_M && m <= MAX_STEP_M;

const FACING_WITHIN_DEG = 45;
const MIN_FLOOR_M2 = 20;
/** Walls that turn less than this run on from each other, as in a curve. Where only one of them moves in, the outline jogs across. */
const RUNS_ON = Math.sin((40 * Math.PI) / 180);
const STRAIGHT = 0.01;
const ON_LINE_M = 0.01;

interface Edge {
  a: Metres;
  b: Metres;
  /** Unit, along the wall. The ring runs counter-clockwise, so the inside is to its left. */
  along: Metres;
  inM: number;
}

const inward = ([x, y]: Metres): Metres => [-y, x];
const cross = (p: Metres, q: Metres) => p[0] * q[1] - p[1] * q[0];
const dot = (p: Metres, q: Metres) => p[0] * q[0] + p[1] * q[1];

function facing([x, y]: Metres, deg: number | undefined): boolean {
  if (deg === undefined) return true;
  const outDeg = (Math.atan2(y, -x) * 180) / Math.PI;
  const off = Math.abs(outDeg - deg) % 360;
  return Math.min(off, 360 - off) <= FACING_WITHIN_DEG + 1e-6;
}

const depthOf = (along: Metres, steps: readonly StepBack[]) => steps.reduce((sum, s) => sum + (facing(along, s.facingDeg) ? s.depthM : 0), 0);

/** The outline with each wall moved in. null when a floor this narrow can't take it. */
function movedIn(ring: Metres[], steps: readonly StepBack[]): Metres[] | null {
  let edges = ring.flatMap((a, i): Edge[] => {
    const b = ring[(i + 1) % ring.length];
    const n = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (n < 1e-6) return [];
    const along: Metres = [(b[0] - a[0]) / n, (b[1] - a[1]) / n];
    return [{ a, b, along, inM: depthOf(along, steps) }];
  });
  const shifted = (p: Metres, { along, inM }: Edge): Metres => {
    const n = inward(along);
    return [p[0] + n[0] * inM, p[1] + n[1] * inM];
  };
  while (edges.length >= 3) {
    /** Corner i is where edge i starts: one point, or two where a wall steps along a straight run. */
    const corners = edges.map((e, i): Metres[] | null => {
      const before = edges[(i + edges.length - 1) % edges.length];
      const turn = cross(before.along, e.along);
      const jogs = before.inM !== e.inM && Math.abs(turn) < RUNS_ON;
      if (jogs || Math.abs(turn) < STRAIGHT) {
        if (dot(before.along, e.along) < 0) return null;
        const [p, q] = [shifted(before.b, before), shifted(e.a, e)];
        return jogs ? [p, q] : [p];
      }
      const [p, q] = [shifted(before.a, before), shifted(e.a, e)];
      const t = cross([q[0] - p[0], q[1] - p[1]], e.along) / turn;
      return [[p[0] + before.along[0] * t, p[1] + before.along[1] * t]];
    });
    if (corners.some((c) => !c)) return null;
    const at = corners as Metres[][];
    // A short wall can close up before the ones beside it. They then meet each other.
    const left = edges.filter((e, i) => {
      const [from, to] = [at[i][at[i].length - 1], at[(i + 1) % edges.length][0]];
      return dot([to[0] - from[0], to[1] - from[1]], e.along) > ON_LINE_M;
    });
    if (left.length === edges.length) return at.flat();
    edges = left;
  }
  return null;
}

function stepIn(ring: Position[], steps: readonly StepBack[]): Position[] | null {
  const { project, unproject } = localProjector(ring[0]);
  const drawn = ring.map(project);
  const outer = signedAreaM(drawn) < 0 ? [...drawn].reverse() : drawn;
  const inner = movedIn(outer, steps);
  if (!inner || signedAreaM(inner) < MIN_FLOOR_M2 || selfIntersects(inner)) return null;
  const within = (p: Metres) => insideRing(p, outer) || outer.some((a, i) => pointSegmentDistance(p, [a, outer[(i + 1) % outer.length]]) < ON_LINE_M);
  return inner.every(within) ? inner.map(unproject) : null;
}

interface Level {
  from: number;
  ring: Position[];
  /** Every step taken by this level. */
  steps: StepBack[];
}

/** The outline at the ground and at each step-back up to `storeys`. Steps the building is too narrow for are left out and reported. */
export function levelsOf(ring: Position[], steps: readonly StepBack[] | undefined, storeys: number): { levels: Level[]; tooDeep: StepBack[] } {
  const levels: Level[] = [{ from: 1, ring, steps: [] }];
  const tooDeep: StepBack[] = [];
  for (const step of [...(steps ?? [])].sort((a, b) => a.from - b.from)) {
    if (step.from < 2 || step.from > storeys) continue;
    const taken = [...levels[levels.length - 1].steps, step];
    const inner = stepIn(ring, taken);
    if (!inner) tooDeep.push(step);
    else {
      if (levels[levels.length - 1].from === step.from) levels.pop();
      levels.push({ from: step.from, ring: inner, steps: taken });
    }
  }
  return { levels, tooDeep };
}

/** The building as drawn, with its step-backs. Lower tiers come first. A courtyard or notch that cuts a block in two leaves it two tiers. */
export function tiersOf(ring: Position[], split: Split, steps?: readonly StepBack[], openings?: readonly Opening[]): Tier[] {
  const blocks = blocksOf(ring, split);
  const { levels } = levelsOf(ring, steps, Math.max(...blocks.map((b) => b.storeys)));
  const cutouts = cutoutsOf(ring, openings);
  return levels.flatMap((level, i) => {
    const next = levels[i + 1]?.from ?? Infinity;
    return (i === 0 ? blocks : blocksOf(level.ring, split)).flatMap((b): Tier[] => (b.storeys >= level.from ? pierced(b.ring, cutouts).map((r) => ({ ...b, ring: r, from: level.from, storeys: Math.min(b.storeys, next - 1) })) : []));
  });
}

/** Floors that have a tier's outline. */
export const floorsOf = (t: Tier) => t.storeys - t.from + 1;

/** How far this wall of a tier stands in from the drawn wall below it. */
export function steppedInM(steps: readonly StepBack[] | undefined, from: number, along: Metres): number {
  return depthOf(along, (steps ?? []).filter((s) => s.from <= from));
}
