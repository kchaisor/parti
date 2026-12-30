import type { Position } from '../geo';
import { LOBBY_M, TOWNHOUSE_FLOORS, townhouseProblem } from './apartmentRules';
import { numbered, type ApartmentPlan, type FloorPlan, type GroundFloor } from './apartments';
import { EPS, acrossOf, alongOf, pointOf } from './corridors';
import { useAt, type UseRule } from './floors';
import { storeysAt } from './floorPlate';
import { pointSegmentDistance } from './measure';
import { groupsOf } from './network';
import type { Metres } from './projection';
import { coreRect, lineOf, type Core } from './rows';
import { seamGaps } from './unfold';

type Built = Extract<ApartmentPlan, { kind: 'ok' }>;

/** A way in on the ground floor: at the end of a corridor, or through the side of the building by a lobby. */
export interface Entrance {
  kind: 'end' | 'side';
  /** The door, on the outside wall. */
  door: Position;
  /** A little way outside the door. */
  outside: Position;
  facingDeg: number;
  /** 'North end', 'East side'. */
  name: string;
  /** Faces the street, as far as Parti can tell. */
  street: boolean;
}

interface Spot extends Pick<Entrance, 'kind' | 'facingDeg'> {
  corridor: number;
  /** Which end or side: towards higher or lower numbers on the plate. */
  way: 1 | -1;
  /** Along the corridor. */
  a: number;
  door: Metres;
  out: Metres;
  depth: number;
}

const OUTSIDE_M = 3.5;
const PROBE_M = 0.3;
const STREET_WITHIN_DEG = 50;
/** An end costs no homes, so it wins when a side does no better. */
const SIDE_PENALTY_DEG = 10;
const COMPASS = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'];

export const compass = (deg: number) => COMPASS[Math.round(deg / 45) % 8];

const turnBetween = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
};
const least = <T>(list: T[], cost: (t: T) => number): T | undefined => list.reduce<{ t?: T; c: number }>((best, t) => { const c = cost(t); return c < best.c ? { t, c } : best; }, { c: Infinity }).t;

function makeSpot(g: GroundFloor, kind: Spot['kind'], corridor: number, way: 1 | -1, a: number, depth = 0): Spot {
  const k = g.corridors[corridor];
  const dir = kind === 'end' ? pointOf(k.axis, way, 0) : pointOf(k.axis, 0, way);
  const door = kind === 'end' ? pointOf(k.axis, a, (k.c0 + k.c1) / 2) : pointOf(k.axis, a, lineOf(k, way) + way * depth);
  return { kind, corridor, way, a, depth, door, out: dir, facingDeg: g.plate.facingDeg(dir, door) };
}

/** Corridor ends that meet an outside wall. */
const endSpots = (g: GroundFloor): Spot[] =>
  g.corridors.flatMap((k, i) =>
    ([1, -1] as const)
      .map((way) => makeSpot(g, 'end', i, way, way > 0 ? k.a1 : k.a0))
      .filter((s) => storeysAt(g.plate, [s.door[0] + s.out[0] * PROBE_M, s.door[1] + s.out[1] * PROBE_M]) === 0),
  );

interface SideRange {
  corridor: number;
  way: 1 | -1;
  /** Where the middle of a lobby can sit. */
  lo: number;
  hi: number;
  depth: number;
}

/** Stretches of outside wall a lobby can run in from, clear of stairs and lifts. */
function sideRanges(g: GroundFloor): SideRange[] {
  const half = LOBBY_M / 2;
  return g.corridors.flatMap((k, corridor) =>
    ([1, -1] as const).flatMap((way) => {
      const strip = g.strips.find((s) => s.corridor === corridor && s.side === way);
      const bays = strip
        ? strip.bays.filter((b) => b.lit && !b.beyond).map((b) => ({ a0: b.a0, a1: b.a1, depth: b.depth }))
        : [{ a0: k.a0, a1: k.a1, depth: 0 }];
      return bays.flatMap(({ a0, a1, depth }) => {
        const taken = g.cores
          .filter((c) => {
            const [c0, c1] = acrossOf(k.axis, coreRect(c));
            const line = lineOf(k, way);
            return depth > 0 && (way > 0 ? c1 > line + EPS && c0 < line + depth : c0 < line - EPS && c1 > line - depth);
          })
          .map((c) => alongOf(k.axis, coreRect(c)))
          .concat(seamGaps(g.plate.bends, k.axis, Math.min(lineOf(k, way), lineOf(k, way) + way * depth), Math.max(lineOf(k, way), lineOf(k, way) + way * depth)))
          .filter(([, c1]) => c1 > a0)
          .sort((p, q) => p[0] - q[0]);
        const out: SideRange[] = [];
        let from = a0;
        for (const [c0, c1] of [...taken, [a1, a1]]) {
          if (Math.min(c0, a1) - from >= LOBBY_M - EPS) out.push({ corridor, way, lo: from + half, hi: Math.min(c0, a1) - half, depth });
          from = Math.max(from, c1);
        }
        return out.filter((r) => {
          const s = makeSpot(g, 'side', corridor, way, (r.lo + r.hi) / 2, depth);
          return storeysAt(g.plate, [s.door[0] + s.out[0] * PROBE_M, s.door[1] + s.out[1] * PROBE_M]) === 0;
        });
      });
    }),
  );
}

const inRange = (g: GroundFloor, r: SideRange, a: number) => makeSpot(g, 'side', r.corridor, r.way, Math.max(r.lo, Math.min(r.hi, a)), r.depth);
const apart = (p: Metres, q: Metres) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** The place for an entrance nearest a point. Anywhere on a wing's end wall counts as the end of its corridor. */
function nearest(g: GroundFloor, at: Position): Spot | undefined {
  const p = g.plate.fromMap(at);
  const ends = endSpots(g).map((spot) => {
    const k = g.corridors[spot.corridor];
    const [c0, c1] = acrossOf(k.axis, k.wing);
    return { spot, d: pointSegmentDistance(p, [pointOf(k.axis, spot.a, c0), pointOf(k.axis, spot.a, c1)]) };
  });
  const sides = sideRanges(g).map((r) => {
    const spot = inRange(g, r, p[g.corridors[r.corridor].axis]);
    return { spot, d: apart(p, spot.door) };
  });
  return least([...ends, ...sides], (o) => o.d)?.spot;
}

const liftSpots = (g: GroundFloor) => g.cores.filter((c) => c.lifts > 0).map((c): Metres => { const r = coreRect(c); return [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]; });

/** One way in to each separate part of the building, facing the street and close to a lift. */
function usual(g: GroundFloor, streetDeg: number | null): Spot[] {
  const lifts = liftSpots(g);
  const toLift = (s: Spot) => (lifts.length ? Math.min(...lifts.map((l) => apart(l, s.door))) : 0);
  const sides = sideRanges(g).map((r) => {
    const { axis } = g.corridors[r.corridor];
    const lift = least(lifts, (l) => Math.abs(l[axis] - (r.lo + r.hi) / 2));
    return inRange(g, r, lift ? lift[axis] : (r.lo + r.hi) / 2);
  });
  const all = [...endSpots(g), ...sides];
  const group = groupsOf(g.corridors);
  return [...new Set(group)].flatMap((id) => {
    const mine = all.filter((s) => group[s.corridor] === id);
    return least(mine, (s) => (streetDeg === null ? 0 : turnBetween(s.facingDeg, streetDeg)) + (s.kind === 'side' ? SIDE_PENALTY_DEG : 0) + toLift(s) / 10) ?? [];
  });
}

const sameSpot = (p: Spot, q: Spot) => p.kind === q.kind && p.corridor === q.corridor && p.way === q.way && Math.abs(p.a - q.a) < LOBBY_M;
const distinct = (spots: Spot[]) => spots.filter((s, i) => !spots.slice(0, i).some((o) => sameSpot(o, s)));

export const facesStreet = (facingDeg: number, streetDeg: number | null) => streetDeg !== null && turnBetween(facingDeg, streetDeg) <= STREET_WITHIN_DEG;

function describe(g: GroundFloor, s: Spot, streetDeg: number | null): Entrance {
  return {
    kind: s.kind,
    door: g.plate.outsideWall(s.door, s.out, 0),
    outside: g.plate.outsideWall(s.door, s.out, OUTSIDE_M),
    facingDeg: s.facingDeg,
    name: `${compass(s.facingDeg)} ${s.kind}`,
    street: facesStreet(s.facingDeg, streetDeg),
  };
}

const lobbyOf = (g: GroundFloor, s: Spot): Core => {
  const k = g.corridors[s.corridor];
  return { strip: { axis: k.axis, side: s.way, line: lineOf(k, s.way) }, a0: s.a - LOBBY_M / 2, a1: s.a + LOBBY_M / 2, depth: s.depth, lifts: 0 };
};

export interface OpenedPlan {
  floors: FloorPlan[];
  entrances: Entrance[];
  /** Part of the building has no way in. */
  shut: boolean;
  /** Why the bottom floors are still apartments when townhouses were asked for. */
  useProblem: string | null;
}

/** Puts the entrances and the uses into the plan. `chosen` left out means Parti picks. */
const STAIR_TOWNHOUSES = 'Townhouses need the corridor layout for now, so the bottom floors stay as apartments.';

export function openEntrances({ access, ground, floors, ranges }: Built, chosen: Position[] | undefined, streetDeg: number | null, uses?: readonly UseRule[]): OpenedPlan {
  const spots = distinct(chosen ? chosen.flatMap((p) => nearest(ground, p) ?? []) : usual(ground, streetDeg));
  const lobbies = spots.filter((s) => s.kind === 'side' && s.depth > 0).map((s) => lobbyOf(ground, s));
  const wantsTownhouses = useAt(uses, 1) === 'townhouses';
  const useProblem = wantsTownhouses ? (access === 'stairs' ? STAIR_TOWNHOUSES : null) ?? townhouseProblem(ground.lowestStoreys, ranges[ranges.length - 1].to) : null;
  const townhouses = wantsTownhouses && !useProblem;
  const useOn = (floor: number) => (block: string) => {
    if (townhouses && floor <= TOWNHOUSE_FLOORS) return 'townhouses';
    const use = useAt(uses, floor, block);
    return use === 'townhouses' ? 'apartments' : use;
  };
  const blocks = [...new Set(ground.strips.flatMap((s) => s.bays.map((b) => b.block)))];
  const opened = ranges.flatMap((range, i): FloorPlan[] => {
    const plans: FloorPlan[] = [];
    let like = '';
    for (let n = range.from; n <= range.to; n++) {
      const useOf = useOn(n);
      const cut = n === 1 || (townhouses && n <= TOWNHOUSE_FLOORS) ? lobbies : [];
      const key = `${cut.length > 0}|${blocks.map(useOf).join()}`;
      const last = plans[plans.length - 1];
      // Floors that come out the same share a plan.
      if (last && key === like) last.to = n;
      else if (!cut.length && blocks.every((b) => useOf(b) === 'apartments')) plans.push({ ...floors[i], from: n, to: n });
      else plans.push(range.redraw(n, n, useOf, cut));
      like = key;
    }
    return plans;
  });
  const group = groupsOf(ground.corridors);
  return { floors: numbered(opened), entrances: spots.map((s) => describe(ground, s, streetDeg)), shut: group.some((id) => !spots.some((s) => group[s.corridor] === id)), useProblem };
}

/** Where an entrance dropped here would go. */
export function entranceAt({ ground }: Built, at: Position, streetDeg: number | null): Entrance | null {
  const s = nearest(ground, at);
  return s ? describe(ground, s, streetDeg) : null;
}

/** The entrance moved to face the other way: the far end, or straight across to the other side. */
export function flipped({ ground }: Built, entrances: Entrance[], index: number): Position[] | null {
  const from = nearest(ground, entrances[index].door);
  if (!from) return null;
  const { axis } = ground.corridors[from.corridor];
  const others = entrances.filter((_, i) => i !== index).flatMap((e) => nearest(ground, e.door) ?? []);
  const options = [...endSpots(ground), ...sideRanges(ground).map((r) => inRange(ground, r, from.door[ground.corridors[r.corridor].axis]))].filter((s) => ![from, ...others].some((o) => sameSpot(o, s)));
  const to = least(options, (s) => 180 - turnBetween(s.facingDeg, from.facingDeg) + (s.kind === from.kind ? 0 : 20) + (s.corridor === from.corridor ? 0 : 10) + Math.abs(s.door[axis] - from.door[axis]) / 1000);
  return to ? entrances.map((e, i) => (i === index ? ground.plate.toMap(to.door) : e.door)) : null;
}

/** The entrances with every corridor end open. Null when they already are, or there is only one end. */
export function withEndsOpen(plan: Built, entrances: Entrance[], picked: boolean): Position[] | null {
  const { ground } = plan;
  const ends = endSpots(ground);
  const open = entrances.flatMap((e) => nearest(ground, e.door) ?? []);
  if (ends.length < 2 || ends.every((s) => open.some((o) => sameSpot(o, s)))) return null;
  // Parti's own pick gives way; one the person placed stays.
  return distinct([...(picked ? open : []), ...ends]).map((s) => ground.plate.toMap(s.door));
}

/** One more entrance, as far from the others as it can be. */
export function withOneMore({ ground }: Built, entrances: Entrance[]): Position[] | null {
  const open = entrances.flatMap((e) => nearest(ground, e.door) ?? []);
  const options = [...endSpots(ground), ...sideRanges(ground).map((r) => inRange(ground, r, (r.lo + r.hi) / 2))].filter((s) => !open.some((o) => sameSpot(o, s)));
  const best = least(options, (s) => -Math.min(Infinity, ...open.map((o) => apart(o.door, s.door))));
  return best ? [...entrances.map((e) => e.door), ground.plate.toMap(best.door)] : null;
}
