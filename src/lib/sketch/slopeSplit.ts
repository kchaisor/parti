import type { Position } from '../geo';
import type { Ground } from '../ground';
import { premisesSize } from './apartmentRules';
import { planApartments } from './apartments';
import { autoSplitOf, countBlocks, cutAcross, frameOf, splitFrom, type Tree } from './autoSplit';
import { MAX_BLOCKS, blocksOf, ccw, cornerChords, cutRing, type Split } from './blocks';
import { findBuildingType, type BuildingKind } from './buildingTypes';
import { insideRing } from './clip';
import { earthwork, type Frame } from './earthwork';
import { heightsOf } from './floors';
import { footingsOf } from './levels';
import { localProjector, type Metres } from './projection';
import type { Form } from './state';
import type { Layout } from './layout';

/** Guess. What a metre of step costs, in cubic metres dug out or built up: a cut has to save more than this. */
const STEP_M3_PER_M = 2;
/** Guess. If every block ends up within this much of the others, one level does just as well. */
export const LEAST_STEP_M = 0.3;
/** Guess. The shallowest block when a building is cut from front to back. */
const MIN_BLOCK_M = 5;
/** The most the ground floors of two homes side by side should differ. From a NSW pattern design for terraces, read second hand. */
export const HOME_STEP_M = 0.6;
/** The most a floor should step inside a home. NSW's design guide for low-rise housing, read second hand. */
export const INSIDE_STEP_M = 1.5;
/** The deepest a block should dig in or build up. Cardinia's slope guidelines and Camden's controls both use a metre. */
export const DIG_M = 1;
/** What each metre past one of those costs, in cubic metres: they give way only where the ground is too steep to keep them. */
const PAST_LIMIT = 1000;
const CUT_EVERY_M = 0.5;
/** Outlines with more inner corners than this are left for the person to cut. */
const MAX_SHAPES = 400;
/** Guess: a townhouse is about as wide as two bedrooms side by side. */
export const TOWNHOUSE_M = premisesSize('town2').windowWallM;

interface Best {
  cost: number;
  tree: Tree;
}

/** The same rectangle, run along its other side. */
const turned = ({ u, a0, c0, length, depth }: Frame): Frame => ({ u: [-u[1], u[0]], a0: c0, c0: -(a0 + length), length: depth, depth: length });

/**
 * Cuts a building into blocks that each stand on a level of their own, so together they follow the ground. It weighs the
 * earth moved against the length of every step, along the building and across it, and keeps steps and digging within
 * limits where the ground lets it. A row of townhouses is only cut along
 * its length at the walls between homes. null when one level does as well.
 */
function followSlope(outline: Position[], storeys: number, kind: BuildingKind, ground: Ground): Split | null {
  const local = localProjector(outline[0]);
  const at = (m: Metres) => ground.at(local.unproject(m));

  const cutRun = (ring: Metres[], frame: Frame, homes: boolean): Best => {
    const { u, a0, length, depth } = frame;
    const dug = earthwork(at, ring, frame);
    const n = Math.max(1, homes ? Math.round(length / TOWNHOUSE_M) : Math.round(length / CUT_EVERY_M));
    const step = length / n;
    const least = homes ? 0 : MIN_BLOCK_M;
    const over = (m: number, limit: number) => PAST_LIMIT * Math.max(0, m - limit);
    const stepLimit = homes ? HOME_STEP_M : INSIDE_STEP_M;
    // ends[k][j] holds, for each start i, the cheapest k + 1 blocks up to j whose last block runs from i to j.
    type End = { i: number; cost: number; floorM: number; before?: End };
    const stands = Array.from({ length: n + 1 }, (_, j) => Array.from({ length: j }, (__, i) => (j - i < n && (j - i) * step < least ? null : dug(i * step, j * step))));
    const alone = (j: number, i: number) => { const s = stands[j][i]; return s && { cost: s.m3 + over(s.digM, DIG_M), floorM: s.floorM }; };
    let ends: End[][] = stands.map((_, j) => { const s = j ? alone(j, 0) : null; return s ? [{ i: 0, ...s }] : []; });
    let best = ends[n][0];
    for (let k = 1; k < Math.min(MAX_BLOCKS, n); k++) {
      ends = stands.map((_, j) => {
        const next: End[] = [];
        for (let i = 1; i < j; i++) {
          const s = ends[i].length ? alone(j, i) : null;
          if (!s) continue;
          let least: End | undefined;
          for (const before of ends[i]) {
            const cost = before.cost + s.cost + STEP_M3_PER_M * depth + over(Math.abs(s.floorM - before.floorM), stepLimit);
            if (!least || cost < least.cost) least = { i, cost, floorM: s.floorM, before };
          }
          next.push(least!);
        }
        return next;
      });
      for (const end of ends[n]) if (end.cost < best.cost) best = end;
    }
    const cuts: number[] = [];
    for (let end = best; end.before; end = end.before) cuts.push(a0 + end.i * step);
    return { cost: best.cost, tree: cutAcross(ring, u, cuts) };
  };

  const shapes = new Map<string, Best>();
  const solve = (ring: Metres[]): Best => {
    const key = ring.map((p) => p.map((v) => v.toFixed(1)).join()).sort().join(' ');
    const known = shapes.get(key);
    if (known) return known;
    const frame = frameOf(ring);
    const corners = cornerChords(ring);
    let best: Best;
    if (!corners.length) {
      const [along, across] = [cutRun(ring, frame, kind === 'townhouses'), cutRun(ring, turned(frame), false)];
      best = across.cost < along.cost ? across : along;
    } else {
      const whole = earthwork(at, ring, frame)(0, frame.length);
      best = { cost: whole.m3 + PAST_LIMIT * Math.max(0, whole.digM - DIG_M), tree: null };
      for (const chord of corners) {
        const parts = shapes.size < MAX_SHAPES && cutRing(ring, chord);
        if (!parts) continue;
        const [left, right] = [solve(parts.left), solve(parts.right)];
        const cost = left.cost + right.cost + STEP_M3_PER_M * (chord.to - chord.from);
        if (cost < best.cost) best = { cost, tree: { chord, left: left.tree, right: right.tree } };
      }
    }
    shapes.set(key, best);
    return best;
  };

  const { tree } = solve(ccw(outline.map(local.project)));
  return tree && countBlocks(tree) <= MAX_BLOCKS ? splitFrom(tree, storeys, local.unproject) : null;
}

type Slopes = Form & { buildingType: string; layout?: Layout };

/** Whether every block can be lived in on its own, because no corridor joins it to the next. */
function standAlone(s: Slopes, split: Split): boolean {
  const blocks = blocksOf(s.ring, split);
  const plan = planApartments(s.ring, blocks.map((b) => ({ ...b, apart: true })), heightsOf(s), { access: s.layout?.access });
  if (plan.kind !== 'ok' || !plan.floors.every((f) => f.escapes)) return false;
  const { project } = localProjector(s.ring[0]);
  const middle = (ring: Position[]) => project([0, 1].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / ring.length) as Position);
  const [cores, homes] = [plan.floors[0].cores.filter((c) => c.lifts.length).map((c) => middle(c.ring)), plan.floors[0].homes.map((h) => project(h.label))];
  return blocks.every((b) => {
    const ring = b.ring.map(project);
    return homes.some((p) => insideRing(p, ring)) && (s.suggestions.storeys === 1 || cores.some((p) => insideRing(p, ring)));
  });
}

/** The cuts that let a building step down the ground it stands on, or null when one level suits it better. */
export function slopeSplit(s: Slopes, ground: Ground): Split | null {
  const kind = findBuildingType(s.buildingType)?.kind ?? 'house';
  const split = kind === 'apartments' ? autoSplitOf(s, ground) : followSlope(s.ring, s.suggestions.storeys, kind, ground);
  if (!split) return null;
  const floors = footingsOf(ground, { ring: s.ring, split, stepped: true }).map((f) => f.floorM);
  if (Math.max(...floors) - Math.min(...floors) < LEAST_STEP_M) return null;
  return kind !== 'apartments' || standAlone(s, split) ? split : null;
}
