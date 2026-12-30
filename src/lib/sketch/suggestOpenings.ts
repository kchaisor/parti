/** Tries courtyards and notches in many places, lays the apartments out round each one, and keeps those that help most. */
import type { Position } from '../geo';
import { CROSS_VENTILATION, MIN_HOME_DEPTH_M } from './apartmentRules';
import { apartmentStats } from './apartmentStats';
import { planApartments } from './apartments';
import type { Split } from './blocks';
import { openEntrances } from './entrances';
import type { FloorHeights, UseRule } from './floors';
import type { Layout } from './layout';
import { MAX_OPENINGS, cutoutsOf, openingAt, openingFrame, openingSize, pierced, type Box, type Opening } from './openings';
import { EFFORT, type Effort } from './stairs';
import { MID_RISE_BUILDING_GAP_M } from './standards';
import { floorsOf, tiersOf, type StepBack } from './stepBacks';
import { polygonAreaM2 } from './measure';

export interface OpeningQuery {
  ring: Position[];
  split: Split;
  steps?: StepBack[];
  openings?: Opening[];
  heights: FloorHeights;
  layout?: Layout;
  entrances?: Position[];
  uses?: UseRule[];
  streetDeg: number | null;
}
export interface OpeningFigures {
  homes: number;
  netM2: number;
  gfaM2: number;
  /** Share of homes with air from two sides. */
  air: number;
  escapes: boolean;
}
/** floor: the most floor area inside homes. air: 40% of homes with air from two sides, or as near as it gets. */
export type OpeningAim = 'floor' | 'air';
export interface OpeningIdea {
  aims: OpeningAim[];
  opening: Opening;
  after: OpeningFigures;
}
export interface OpeningIdeas {
  now: OpeningFigures;
  ideas: OpeningIdea[];
}

/** Wide enough for windows to look across. Clause 57.02 asks this between buildings, and it is Parti's guess inside one. */
const ACROSS_M = MID_RISE_BUILDING_GAP_M;
const LONGER_M = 12;
/** First looks, spread over the whole building. */
const MOST_TRIES = 48;
const STEP_M = 3;
/** Places looked at again, moved a little and made longer. */
const LOOKED_AT_AGAIN = 2;
const FINALISTS = 3;
/** Less than this is chance, not help. */
const WORTH_FLOOR = 0.01;
const WORTH_AIR = 0.05;
/** The most home floor worth giving up for air. */
const MOST_LOST = 0.12;

/** The same figures the side bar shows. */
export function openingFigures(q: OpeningQuery, openings: Opening[] | undefined, effort: Effort = EFFORT.full): OpeningFigures {
  const tiers = tiersOf(q.ring, q.split, q.steps, openings);
  const gfaM2 = tiers.reduce((sum, t) => sum + polygonAreaM2(t.ring) * floorsOf(t), 0);
  const plan = planApartments(q.ring, tiers, q.heights, q.layout, effort, cutoutsOf(q.ring, openings));
  if (plan.kind === 'none') return { homes: 0, netM2: 0, gfaM2, air: 0, escapes: false };
  const { floors } = openEntrances(plan, q.entrances, q.streetDeg, q.uses);
  const { homes, netM2, crossVentilated } = apartmentStats(floors);
  return { homes, netM2, gfaM2, air: crossVentilated, escapes: floors.every((f) => f.escapes) };
}

const enough = (air: number) => Math.min(air, CROSS_VENTILATION.share);
/** Higher is better, or null when it is no help. */
function worth(aim: OpeningAim, now: OpeningFigures, after: OpeningFigures): number | null {
  if (!after.homes || (now.escapes && !after.escapes)) return null;
  if (aim === 'floor') return after.netM2 >= now.netM2 * (1 + WORTH_FLOOR) && enough(after.air) >= enough(now.air) - 0.03 ? after.netM2 : null;
  if (enough(after.air) < enough(now.air) + WORTH_AIR || after.netM2 < now.netM2 * (1 - MOST_LOST)) return null;
  // Reaching 40% comes first. Past that, home floor counts.
  return enough(after.air) * 1e6 + after.netM2;
}
const AIMS: OpeningAim[] = ['floor', 'air'];

/** Works out the figures with these openings: right away, or on another thread. */
export type Measurer = (openings: Opening[] | undefined, effort: 'full' | 'draft') => OpeningFigures | Promise<OpeningFigures>;

/** Finds the best place for one more opening. `onProgress` runs from 0 to 1. */
export async function suggestOpenings(q: OpeningQuery, measure: Measurer = (o, effort) => openingFigures(q, o, EFFORT[effort]), onProgress: (share: number) => void = () => {}): Promise<OpeningIdeas> {
  const now = await measure(q.openings, 'full');
  const none = { now, ideas: [] };
  const have = q.openings ?? [];
  if (have.length >= MAX_OPENINGS) return none;
  const { ring } = openingFrame(q.ring);
  const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
  const all: Box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const taken = have.map((o) => openingSize(q.ring, o).box);
  const pieces = pierced(q.ring, cutoutsOf(q.ring, have)).length;
  const looked = new Set<string>();
  /** An opening here, if it leaves room for homes all round and keeps the building in one piece. */
  const fits = (box: Box): Opening | null => {
    const opening = openingAt(q.ring, box);
    if (!opening) return null;
    const { box: b, alongM, acrossM } = openingSize(q.ring, opening);
    if (Math.min(alongM, acrossM) < ACROSS_M / 2) return null;
    // A shallow notch can be narrower the way it opens, but not between its two sides.
    const facing = (opening.open ?? []).length !== 1 ? Math.min(alongM, acrossM) : opening.open![0] % 2 ? acrossM : alongM;
    if (facing < ACROSS_M - 0.7) return null;
    if (taken.some((t) => b.x0 < t.x1 + MIN_HOME_DEPTH_M && t.x0 < b.x1 + MIN_HOME_DEPTH_M && b.y0 < t.y1 + MIN_HOME_DEPTH_M && t.y0 < b.y1 + MIN_HOME_DEPTH_M)) return null;
    // Grown by a home's depth, the closed sides must still be inside: a thinner strip would be no use.
    const open = new Set(opening.open);
    const grown = [b.y0, b.x1, b.y1, b.x0].map((v, i) => (open.has(i) ? v : v + (i === 1 || i === 2 ? 1 : -1) * (MIN_HOME_DEPTH_M - 0.05)));
    for (const i of [0, 1, 2, 3]) {
      if (open.has(i)) continue;
      const strip: Box = [{ ...b, y0: grown[0], y1: b.y0 }, { ...b, x0: b.x1, x1: grown[1] }, { ...b, y0: b.y1, y1: grown[2] }, { ...b, x0: grown[3], x1: b.x0 }][i];
      const { back } = openingFrame(q.ring);
      const corners = ([[strip.x0, strip.y0], [strip.x1, strip.y0], [strip.x1, strip.y1], [strip.x0, strip.y1]] as [number, number][]).map(back);
      const outside = pierced(corners, [q.ring]).reduce((sum, r) => sum + polygonAreaM2(r), 0);
      if (outside > 0.5) return null;
    }
    const key = [b.x0, b.x1, b.y0, b.y1].map((v) => v.toFixed(1)).join();
    if (looked.has(key) || pierced(q.ring, cutoutsOf(q.ring, [...have, opening])).length > pieces) return null;
    looked.add(key);
    return opening;
  };
  const places: Opening[] = [];
  for (let x = all.x0; x <= all.x1 - ACROSS_M + STEP_M; x += STEP_M) for (let y = all.y0; y <= all.y1 - ACROSS_M + STEP_M; y += STEP_M) {
    const place = fits({ x0: x, x1: x + ACROSS_M, y0: y, y1: y + ACROSS_M });
    if (place) places.push(place);
  }
  const first = places.length <= MOST_TRIES ? places : Array.from({ length: MOST_TRIES }, (_, i) => places[Math.floor((i * places.length) / MOST_TRIES)]);
  if (!first.length) return none;
  interface Tried {
    opening: Opening;
    after: OpeningFigures;
  }
  const tried: Tried[] = [];
  const total = first.length + LOOKED_AT_AGAIN * AIMS.length * 6 + AIMS.length * FINALISTS * 2;
  let done = 0;
  const best = (aim: OpeningAim, from: Tried[], n: number) =>
    from
      .flatMap((t) => { const value = worth(aim, now, t.after); return value === null ? [] : [{ ...t, value }]; })
      .sort((a, b) => b.value - a.value)
      .slice(0, n);
  const look = async (openings: Opening[], effort: 'full' | 'draft') =>
    Promise.all(openings.map(async (opening): Promise<Tried> => {
      const after = await measure([...have, opening], effort);
      done += effort === 'full' ? 2 : 1;
      onProgress(Math.min(1, done / total));
      return { opening, after };
    }));
  tried.push(...(await look(first, 'draft')));
  const again = new Set(AIMS.flatMap((aim) => best(aim, tried, LOOKED_AT_AGAIN).map((t) => t.opening)));
  const near: Opening[] = [];
  for (const opening of again) {
    const { x0, x1, y0, y1 } = openingSize(q.ring, opening).box;
    const [w, d] = [x1 - x0, y1 - y0];
    const half = STEP_M / 2;
    const grow = (LONGER_M - ACROSS_M) / 2;
    const boxes: Box[] = [
      ...[[half, 0], [-half, 0], [0, half], [0, -half]].map(([dx, dy]) => ({ x0: x0 + dx, x1: x0 + dx + w, y0: y0 + dy, y1: y0 + dy + d })),
      { x0: x0 - grow, x1: x1 + grow, y0, y1 },
      { x0, x1, y0: y0 - grow, y1: y1 + grow },
    ];
    near.push(...boxes.flatMap((box) => fits(box) ?? []));
  }
  tried.push(...(await look(near, 'draft')));
  // Laid out in full, so the figures are the ones the building will show.
  const finals = await look([...new Set(AIMS.flatMap((aim) => best(aim, tried, FINALISTS).map((t) => t.opening)))], 'full');
  const ideas: OpeningIdea[] = [];
  for (const aim of AIMS) {
    const [top] = best(aim, finals, 1);
    if (!top) continue;
    const already = ideas.find((i) => i.opening === top.opening);
    if (already) already.aims.push(aim);
    else ideas.push({ aims: [aim], opening: top.opening, after: top.after });
  }
  return { now, ideas };
}
