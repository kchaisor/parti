import { HOME_SIZES, type HomeKind, type Program } from './apartmentRules';
import type { Filled, Slice } from './apartments';
import type { Targets } from './layout';

export interface Way {
  filled: Filled;
  program: Program;
}
/** One row of homes, and how to fill it again. */
export interface MixStrip {
  /** Floors that share it. */
  floors: number;
  from: number;
  to: number;
  first: Way;
  fill: (program: Program) => Filled;
  areaOf: (s: Slice) => number;
  /** More front doors too far from a stair than the first way has. */
  fails: (f: Filled) => number;
}

/** Strong enough to win over a better fitting size, in the packer's square metres. */
const FAVOUR = 220;
/** Shares of a row given to one kind when it is split between two. */
const CUTS = [1 / 6, 1 / 3, 1 / 2, 2 / 3, 5 / 6];
/** Leaving 1% more floor unused is as bad as missing the mix by this many per cent. */
const SPARE_WEIGHT = 3;
/** One door too far from a stair is as bad as missing the mix by half. */
const FAIL_WEIGHT = 0.5;
const PASSES = 4;

interface Option extends Way {
  /** Homes of each kind on all its floors. */
  counts: number[];
  /** Floor left unused, with a stiff price for doors too far from a stair. */
  waste: number;
}

/**
 * Picks a way to fill each row so the whole building comes as close as it can to the wanted shares.
 * Each row is tried full of one kind, or split between two; then pairs of rows are swapped until nothing gets closer.
 */
export function fitMix(strips: MixStrip[], targets: Targets, homes: Program, cost: (kind: string) => number): Way[] {
  const kinds = HOME_SIZES.map((h) => h.kind);
  const wanted = kinds.filter((k) => targets[k] !== 0);
  const unwanted = (kind: string) => (targets[kind as HomeKind] === 0 ? FAVOUR : 0);
  const gross = strips.reduce((sum, s) => sum + s.floors * [...s.first.filled.units.map((u) => u.slices), ...s.first.filled.spare].reduce((n, part) => n + part.reduce((m, x) => m + s.areaOf(x), 0), 0), 0) || 1;
  const optionsOf = (s: MixStrip): Option[] => {
    const found = new Map<string, Option>();
    const add = (way: Way) => {
      const counts = kinds.map((k) => s.floors * way.filled.units.filter((u) => u.kind === k).length);
      const spare = s.floors * way.filled.spare.reduce((sum, part) => sum + part.reduce((n, x) => n + s.areaOf(x), 0), 0);
      const waste = spare + Math.max(0, s.fails(way.filled)) * FAIL_WEIGHT * (gross / SPARE_WEIGHT);
      const key = counts.join();
      const had = found.get(key);
      if (!had || waste < had.waste - 0.5) found.set(key, { ...way, counts, waste });
    };
    const favour = (at: (a: number) => HomeKind | null) => {
      const program: Program = { ...homes, kindCost: (kind, a) => cost(kind) + unwanted(kind) - (at(a) === kind ? FAVOUR : 0) };
      add({ program, filled: s.fill(program) });
    };
    add(s.first);
    favour(() => null);
    for (const k of wanted) {
      favour(() => k);
      for (const o of wanted) if (o !== k) for (const cut of CUTS) favour((a) => (a < s.from + cut * (s.to - s.from) ? k : o));
    }
    return [...found.values()];
  };
  const options = strips.map(optionsOf);
  const picked = options.map((o) => o[0]);
  const total = kinds.map((_, k) => picked.reduce((sum, o) => sum + o.counts[k], 0));
  let waste = picked.reduce((sum, o) => sum + o.waste, 0);
  const miss = (counts: number[], left: number) => {
    const all = counts.reduce((sum, n) => sum + n, 0);
    if (!all) return Infinity;
    return kinds.reduce((sum, k, i) => sum + (targets[k] === undefined ? 0 : Math.abs(counts[i] / all - targets[k]!)), (SPARE_WEIGHT * left) / gross);
  };
  let best = miss(total, waste);
  const swap = (i: number, a: Option, j: number, b: Option | null) => {
    const counts = total.map((n, k) => n - picked[i].counts[k] + a.counts[k] + (b ? b.counts[k] - picked[j].counts[k] : 0));
    const left = waste - picked[i].waste + a.waste + (b ? b.waste - picked[j].waste : 0);
    const next = miss(counts, left);
    if (next >= best - 1e-6) return false;
    best = next;
    waste = left;
    counts.forEach((n, k) => (total[k] = n));
    picked[i] = a;
    if (b) picked[j] = b;
    return true;
  };
  for (let pass = 0; pass < PASSES; pass++) {
    let better = false;
    for (let i = 0; i < strips.length; i++) {
      for (const a of options[i]) better = swap(i, a, i, null) || better;
      for (let j = 0; j < i; j++) for (const a of options[i]) for (const b of options[j]) better = swap(i, a, j, b) || better;
    }
    if (!better) break;
  }
  return picked;
}
