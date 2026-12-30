import type { Position } from '../geo';
import { insideRing } from './clip';
import type { ApartmentPlan, CorridorGrip, FloorPlan, Home } from './apartments';
import type { KeptHome, Layout } from './layout';
import type { Core } from './rows';
import { coreMiddle, turnOf } from './stairs';

type Built = Extract<ApartmentPlan, { kind: 'ok' }>;
type Places = Pick<Layout, 'cores' | 'corridors' | 'kept'>;

/** Corridors already moved, with this one moved too. */
const corridorsWith = (plan: Built, index: number, to: Position) => plan.corridors.flatMap((c, i) => (i === index ? [to] : c.chosen ? [c.at] : []));

/** A corridor dragged to a new line. The stairs and lifts are held, so only the homes rearrange. */
export const movedCorridor = (plan: Built, layout: Layout | undefined, index: number, to: Position): Places => ({ kept: layout?.kept, cores: plan.cores, corridors: corridorsWith(plan, index, to) });

/** A stair or lift core dragged somewhere else. The others are held where they are. */
export const movedCore = (plan: Built, layout: Layout | undefined, index: number, to: Position): Places => ({
  cores: plan.cores.map((c, i) => (i === index ? { ...c, at: to } : c)),
  corridors: layout?.corridors,
  kept: layout?.kept,
});

/** Other ways round for a core, in the order a tap goes through them: lifts at the other end, then the stair along the corridor. */
function waysRound({ lifts, turn }: Core): { flip: boolean; along: boolean }[] {
  const { flip, along } = turn ?? { flip: false, along: false };
  if (!lifts) return [{ flip, along: !along }];
  const all = [{ flip: false, along: false }, { flip: true, along: false }, { flip: true, along: true }, { flip: false, along: true }];
  const now = all.findIndex((w) => w.flip === flip && w.along === along);
  return [1, 2, 3].map((n) => all[(now + n) % all.length]);
}
/** How far a core's middle may move as it turns, so it never jumps to another part of the building. */
const MAX_TURN_SHIFT_M = 4.5;

/** The next way round a core fits where it stands, or null when there is none. Nothing else moves, and no locked home is lost. */
export function turnedCore(plan: Built, layout: Layout | undefined, index: number, planWith: (layout: Layout) => ApartmentPlan): Places | null {
  const { plate, cores } = plan.ground;
  const core = cores[index];
  const gap = (p: Core, q: Core) => { const [a, b] = [coreMiddle(p), coreMiddle(q)]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  for (const way of waysRound(core)) {
    const places: Places = { cores: plan.cores.map((c, i) => (i === index ? { ...c, turn: turnOf(plate, { ...core, turn: way }) } : c)), corridors: layout?.corridors, kept: layout?.kept };
    const after = planWith({ ...layout, ...places });
    if (after.kind !== 'ok' || after.dropped > plan.dropped || after.cores.length !== cores.length) continue;
    const now = after.ground.cores;
    const same = (c: Core) => c.strip.axis === core.strip.axis && c.lifts === core.lifts && !!c.turn && c.turn.along === way.along && (!c.lifts || c.turn.flip === way.flip) && gap(c, core) <= MAX_TURN_SHIFT_M;
    if (now.some(same) && cores.every((c) => c === core || now.some((o) => o.lifts === c.lifts && gap(o, c) < 0.1))) return { ...places, cores: after.cores };
  }
  return null;
}

/** 'both', or the side (0 or 1) that keeps its homes. */
export type Side = 'both' | 0 | 1;
export const sideOf = (c: CorridorGrip): Side | null => (c.loading === 'double' ? 'both' : c.homesOn);

export function loadedOn(plan: Built, layout: Layout | undefined, index: number, side: Side): Places | null {
  const c = plan.corridors[index];
  const to = side === 'both' ? c.middle : c.oneSide[side];
  return to && { cores: layout?.cores, corridors: corridorsWith(plan, index, to), kept: layout?.kept };
}

/** One more fire stair where the walk to one is longest. */
export const withStair = (plan: Built, layout: Layout | undefined): Places | null =>
  plan.nextStair && plan.cores.length ? { cores: [...plan.cores, { at: plan.nextStair, lift: false }], corridors: layout?.corridors, kept: layout?.kept } : null;

/** The last lift can't go. */
export function withoutCore(plan: Built, layout: Layout | undefined, index: number): Places | null {
  const cores = plan.cores.filter((_, i) => i !== index);
  return cores.some((c) => c.lift) ? { cores, corridors: layout?.corridors, kept: layout?.kept } : null;
}

const TOUCHING_M = 0.05;
const WALL_STEP_M = 0.25;

/** The home at a point on the plan, on one range of floors. */
export function homeAt(floor: FloorPlan, p: Position): Home | null {
  return floor.homes.find((h) => insideRing(p, h.ring)) ?? null;
}

/** The home that shares this home's wall towards the start or the end of the row. */
export function besideHome(floor: FloorPlan, home: Home, way: 'start' | 'end'): Home | null {
  return floor.homes.find((h) => h.row === home.row && Math.abs(way === 'end' ? h.a0 - home.a1 : h.a1 - home.a0) < TOUCHING_M) ?? null;
}

/** Holds these stretches of a row as homes, in place of any kept home they touch. The stairs are held too, so nothing else jumps. */
function holding(plan: Built, layout: Layout | undefined, floor: FloorPlan, row: number, from: number, to: number, stretches: [number, number][]): Places {
  const { at } = floor.rows[row];
  const touched = ([p, q]: KeptHome) => {
    const h = homeAt(floor, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    return h?.kept && h.row === row && h.a0 < to - TOUCHING_M && h.a1 > from + TOUCHING_M;
  };
  return {
    cores: layout?.cores ?? plan.cores,
    corridors: layout?.corridors,
    kept: [...(layout?.kept ?? []).filter((k) => !touched(k)), ...stretches.map(([a0, a1]): KeptHome => [at(a0), at(a1)])],
  };
}
export const locked = (plan: Built, layout: Layout | undefined, floor: FloorPlan, home: Home): Places => holding(plan, layout, floor, home.row, home.a0, home.a1, [[home.a0, home.a1]]);
export const unlocked = (plan: Built, layout: Layout | undefined, floor: FloorPlan, home: Home): Places => holding(plan, layout, floor, home.row, home.a0, home.a1, []);

/** Two neighbours as one home, or null when they can't be. */
export function merged(plan: Built, layout: Layout | undefined, floor: FloorPlan, home: Home, other: Home): Places | null {
  const [a0, a1] = [Math.min(home.a0, other.a0), Math.max(home.a1, other.a1)];
  return floor.rows[home.row].fits(a0, a1) ? holding(plan, layout, floor, home.row, a0, a1, [[a0, a1]]) : null;
}

/** Moves the wall between two neighbours to the nearest place that leaves both a proper home. */
export function wallMover(plan: Built, layout: Layout | undefined, floor: FloorPlan, home: Home, other: Home): (to: Position) => Places {
  const { fits, along } = floor.rows[home.row];
  const [first, second] = home.a0 < other.a0 ? [home, other] : [other, home];
  const spots = [first.a1];
  for (let a = first.a0 + WALL_STEP_M; a < second.a1; a += WALL_STEP_M) if (fits(first.a0, a) && fits(a, second.a1)) spots.push(a);
  return (to) => {
    const wanted = along(to);
    const a = spots.reduce((best, s) => (Math.abs(s - wanted) < Math.abs(best - wanted) ? s : best));
    return holding(plan, layout, floor, home.row, first.a0, second.a1, [[first.a0, a], [a, second.a1]]);
  };
}
