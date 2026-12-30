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
 * earth moved against the length of every step, along the building and across it. A row of townhouses is only cut along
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
    const best: { cost: number; from: number }[] = [{ cost: 0, from: 0 }];
    for (let j = 1; j <= n; j++) {
      best[j] = { cost: Infinity, from: 0 };
      for (let i = 0; i < j; i++) {
        if (j - i < n && (j - i) * step < least) continue;
        const cost = best[i].cost + dug(i * step, j * step) + (i ? STEP_M3_PER_M * depth : 0);
        if (cost < best[j].cost) best[j] = { cost, from: i };
      }
    }
    const cuts: number[] = [];
    for (let j = best[n].from; j > 0; j = best[j].from) cuts.push(a0 + j * step);
    return { cost: best[n].cost, tree: cutAcross(ring, u, cuts) };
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
      best = { cost: earthwork(at, ring, frame)(0, frame.length), tree: null };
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
