import type { Position } from '../geo';
import type { ApartmentPlan, CorridorGrip } from './apartments';
import type { Layout } from './layout';

type Built = Extract<ApartmentPlan, { kind: 'ok' }>;
type Places = Pick<Layout, 'cores' | 'corridors'>;

/** Corridors already moved, with this one moved too. */
const corridorsWith = (plan: Built, index: number, to: Position) => plan.corridors.flatMap((c, i) => (i === index ? [to] : c.chosen ? [c.at] : []));

/** A corridor dragged to a new line. The stairs and lifts are held, so only the homes rearrange. */
export const movedCorridor = (plan: Built, index: number, to: Position): Places => ({ cores: plan.cores, corridors: corridorsWith(plan, index, to) });

/** A stair or lift core dragged somewhere else. The others are held where they are. */
export const movedCore = (plan: Built, layout: Layout | undefined, index: number, to: Position): Places => ({
  cores: plan.cores.map((c, i) => (i === index ? { ...c, at: to } : c)),
  corridors: layout?.corridors,
});

/** 'both', or the side (0 or 1) that keeps its homes. */
export type Side = 'both' | 0 | 1;
export const sideOf = (c: CorridorGrip): Side | null => (c.loading === 'double' ? 'both' : c.homesOn);

export function loadedOn(plan: Built, layout: Layout | undefined, index: number, side: Side): Places | null {
  const c = plan.corridors[index];
  const to = side === 'both' ? c.middle : c.oneSide[side];
  return to && { cores: layout?.cores, corridors: corridorsWith(plan, index, to) };
}

/** One more fire stair where the walk to one is longest. */
export const withStair = (plan: Built, layout: Layout | undefined): Places | null =>
  plan.nextStair && plan.cores.length ? { cores: [...plan.cores, { at: plan.nextStair, lift: false }], corridors: layout?.corridors } : null;

/** The last lift can't go. */
export function withoutCore(plan: Built, layout: Layout | undefined, index: number): Places | null {
  const cores = plan.cores.filter((_, i) => i !== index);
  return cores.some((c) => c.lift) ? { cores, corridors: layout?.corridors } : null;
}
