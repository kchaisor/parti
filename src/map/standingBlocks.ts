import type { Position } from '../lib/geo';
import type { FloorPlan } from '../lib/sketch/apartments';
import type { Block } from '../lib/sketch/blocks';
import { insideRing, triangulate } from '../lib/sketch/clip';
import { localProjector, type Metres } from '../lib/sketch/projection';
import type { MassBuilding } from './mass';

/** A spot inside a room of any shape. */
function spotIn(ring: Metres[]): Metres {
  const [a, b, c] = triangulate(ring)?.[0] ?? ring;
  return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
}

/** The part of a floor plan inside one block. */
function planIn(plan: FloorPlan, has: (ring: Position[]) => boolean): FloorPlan {
  const own = <T extends { ring: Position[] }>(list: T[]) => list.filter((r) => has(r.ring));
  return { ...plan, homes: own(plan.homes), premises: own(plan.premises), stores: own(plan.stores), spare: own(plan.spare), cores: own(plan.cores), corridors: plan.corridors.filter(has), lobbies: plan.lobbies.filter(has) };
}

/** A building that steps down a slope, taken apart into its blocks, each with its own footing. The map then draws them as it draws any building. */
export function standingBlocks(building: MassBuilding, blocks: Pick<Block, 'path' | 'ring'>[], footing: (path: string) => MassBuilding['footing']): MassBuilding[] {
  if (!blocks.length) return [];
  const { project } = localProjector(blocks[0].ring[0]);
  return blocks.map(({ path, ring }) => {
    const outline = ring.map(project);
    const has = (room: Position[]) => insideRing(spotIn(room.map(project)), outline);
    return {
      ...building,
      footing: footing(path),
      parts: building.parts.filter((p) => p.path === path),
      heads: building.heads?.filter((h) => h.path === path),
      homes: building.homes?.map((f) => planIn(f, has)),
    };
  });
}
