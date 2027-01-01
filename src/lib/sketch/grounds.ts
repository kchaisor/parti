import type { Position } from '../geo';
import { insideRing } from './clip';
import { localProjector } from './projection';

/** Sizes when grown. Small, medium and large are tree types A, B and C in the Victorian apartment standards. */
export const TREE_SIZES = {
  small: { label: 'Small', canopyM: 4, heightM: 6 },
  medium: { label: 'Medium', canopyM: 8, heightM: 8 },
  large: { label: 'Large', canopyM: 12, heightM: 12 },
} as const;
export type TreeSize = keyof typeof TREE_SIZES;

export const GROUND_KINDS = { lawn: { label: 'Lawn' }, planting: { label: 'Planting' }, paving: { label: 'Paving' } } as const;
export type GroundKind = keyof typeof GROUND_KINDS;

export interface PlantedTree {
  /** The trunk. */
  at: Position;
  size: TreeSize;
}
export interface GroundArea {
  kind: GroundKind;
  /** As drawn. What runs past the lot or under a building is left out when it is shown and measured. */
  ring: Position[];
}
/** The open ground of a lot. Belongs to the lot, not to one building. */
export interface Grounds {
  trees?: PlantedTree[];
  /** Later ones lie on top. */
  areas?: GroundArea[];
}

/** What a tap or a drawn loop adds. */
export type GroundTool = { tree: TreeSize } | { area: GroundKind };
/** Something on the ground, by its place in its list. */
export type Picked = { tree: number } | { area: number };

/** Null when there is nothing left on the ground. */
export function tidyGrounds({ trees, areas }: Grounds): Grounds | null {
  return trees?.length || areas?.length ? { ...(trees?.length ? { trees } : {}), ...(areas?.length ? { areas } : {}) } : null;
}

export const withTree = (g: Grounds, tree: PlantedTree, index = g.trees?.length ?? 0): Grounds => ({ ...g, trees: Object.assign([...(g.trees ?? [])], { [index]: tree }) });
export const withArea = (g: Grounds, area: GroundArea): Grounds => ({ ...g, areas: [...(g.areas ?? []), area] });
export const without = (g: Grounds, picked: Picked): Grounds =>
  'tree' in picked ? { ...g, trees: g.trees?.filter((_, i) => i !== picked.tree) } : { ...g, areas: g.areas?.filter((_, i) => i !== picked.area) };

/** The top piece of ground at a spot, or null. */
export function areaAt({ areas = [] }: Grounds, at: Position): number | null {
  const { project } = localProjector(at);
  for (let i = areas.length - 1; i >= 0; i--) if (insideRing([0, 0], areas[i].ring.map(project))) return i;
  return null;
}
