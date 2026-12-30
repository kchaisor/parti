import type { Position } from '../geo';
import { footingOf, type Footing, type Ground } from '../ground';
import { blocksOf, type Split } from './blocks';

/** What decides which ground a building's floors are set from. */
export interface Standing {
  ring: Position[];
  split?: Split;
  /** Each block has a ground floor of its own, set by the ground at its own walls. */
  stepped?: true;
}

/** The map asks for the same blocks on every frame, and outlines never change in place. */
const known = new WeakMap<Position[], { split: Split; rings: Map<string, Position[]> }>();

/** The outline whose ground sets the floor of this block: its own where the building steps, or else the whole building's. */
export function levelRing({ ring, split, stepped }: Standing, path = ''): Position[] {
  if (!stepped || !split) return ring;
  let kept = known.get(ring);
  if (kept?.split !== split) known.set(ring, (kept = { split, rings: new Map(blocksOf(ring, split).map((b) => [b.path, b.ring])) }));
  return kept.rings.get(path) ?? ring;
}

export const blockFooting = (ground: Ground, s: Standing, path?: string): Footing => footingOf(ground, levelRing(s, path));

/** How every part of a building that has a level of its own meets the ground. One for a building that doesn't step. */
export const footingsOf = (ground: Ground, s: Standing): Footing[] => (s.stepped && s.split ? blocksOf(s.ring, s.split).map((b) => blockFooting(ground, s, b.path)) : [footingOf(ground, s.ring)]);

/** How far the ground at the walls of one block, or a tier of it, falls below that block's ground floor. Heights are measured from there. */
export type DropUnder = (building: Standing, block: { path?: string; ring: Position[] }) => number;
export const dropUnder = (ground: Ground | null): DropUnder => (building, block) => (ground ? Math.max(0, blockFooting(ground, building, block.path).floorM - footingOf(ground, block.ring).lowM) : 0);
