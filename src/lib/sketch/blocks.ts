import type { Position } from '../geo';
import { bendsOf } from './bends';
import { insideRing, signedAreaM } from './clip';
import { localProjector, type Metres } from './projection';
import { topOf, type FloorHeights } from './floors';
import type { ViewCamera } from './viewCamera';

/**
 * A building split into blocks. Each cut divides one block in two, so the blocks form a tree over the outline.
 * Only the cut lines are stored. The block shapes are worked out from the outline each time, so pulling a wall
 * reshapes the blocks beside it and keeps their heights.
 */
export type Split = { storeys: number } | { cut: Cut; left: Split; right: Split };
export type Cut = [Position, Position];

export interface Block {
  /** Which side of each cut, from the first one down: '' for an unsplit building, then 'L', 'RL' and so on. */
  path: string;
  ring: Position[];
  storeys: number;
  /** It stands on a level of its own, so no room or corridor runs on into the next block. */
  apart?: true;
  /** How far its ground floor is above the building's own level, on ground that slopes. Left out, level with it. */
  upM?: number;
}

export interface NewCut {
  path: string;
  cut: Cut;
}

interface Px {
  x: number;
  y: number;
}
export type Line = [Metres, Metres];

const EPS_M = 1e-3;
const MIN_CUT_M = 1;
const MIN_BLOCK_M2 = 4;
export const MAX_BLOCKS = 24;

export const minus = (a: Metres, b: Metres): Metres => [a[0] - b[0], a[1] - b[1]];
export const cross = (a: Metres, b: Metres) => a[0] * b[1] - a[1] * b[0];
export const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
const mid = (a: Metres, b: Metres): Metres => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
export const unit = (v: Metres): Metres | null => {
  const n = Math.hypot(v[0], v[1]);
  return n > EPS_M ? [v[0] / n, v[1] / n] : null;
};

function distToEdge(p: Metres, a: Metres, b: Metres): number {
  const d = minus(b, a);
  const len2 = dot(d, d);
  const t = len2 ? Math.max(0, Math.min(1, dot(minus(p, a), d) / len2)) : 0;
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
}

const strictlyIn = (p: Metres, ring: Metres[]) => insideRing(p, ring) && ring.every((a, i) => distToEdge(p, a, ring[(i + 1) % ring.length]) > EPS_M);

export interface Chord {
  from: number;
  to: number;
  a: Metres;
  b: Metres;
}

/** Every stretch of the line that runs through the inside of the ring, in order along the line. */
export function chordsOf(ring: Metres[], [p, q]: Line): Chord[] {
  const u = unit(minus(q, p));
  if (!u) return [];
  const side = ring.map((v) => cross(u, minus(v, p)));
  const at: number[] = [];
  ring.forEach((v, i) => {
    const j = (i + 1) % ring.length;
    if (Math.abs(side[i]) <= EPS_M) at.push(dot(minus(v, p), u));
    else if (Math.abs(side[j]) > EPS_M && side[i] > 0 !== side[j] > 0) {
      const t = side[i] / (side[i] - side[j]);
      at.push(dot(minus([v[0] + t * (ring[j][0] - v[0]), v[1] + t * (ring[j][1] - v[1])], p), u));
    }
  });
  at.sort((x, y) => x - y);
  const point = (t: number): Metres => [p[0] + u[0] * t, p[1] + u[1] * t];
  return at.flatMap((from, i) => {
    const to = at[i + 1];
    return to - from >= MIN_CUT_M && strictlyIn(point((from + to) / 2), ring) ? [{ from, to, a: point(from), b: point(to) }] : [];
  });
}

/** Drops repeated points and points in the middle of a straight wall. */
function tidy(ring: Metres[]): Metres[] {
  const apart = ring.filter((p, i) => Math.hypot(...minus(p, ring[(i + ring.length - 1) % ring.length])) > EPS_M);
  return apart.filter((p, i) => distToEdge(p, apart[(i + apart.length - 1) % apart.length], apart[(i + 1) % apart.length]) > EPS_M);
}

/** The two sides of a chord. The ring runs counter-clockwise. */
export function cutRing(ring: Metres[], { a, b }: Chord): { left: Metres[]; right: Metres[] } | null {
  const edgeOf = (p: Metres) => ring.findIndex((v, i) => distToEdge(p, v, ring[(i + 1) % ring.length]) <= EPS_M * 2);
  const [i, j] = [edgeOf(a), edgeOf(b)];
  if (i < 0 || j < 0 || i === j) return null;
  const walk = (from: Metres, e: number, to: Metres, f: number) => {
    const out = [from];
    for (let k = e; k !== f; k = (k + 1) % ring.length) out.push(ring[(k + 1) % ring.length]);
    return tidy([...out, to]);
  };
  const right = walk(a, i, b, j);
  const left = walk(b, j, a, i);
  return Math.abs(signedAreaM(left)) >= MIN_BLOCK_M2 && Math.abs(signedAreaM(right)) >= MIN_BLOCK_M2 ? { left, right } : null;
}

export const ccw = (ring: Metres[]) => (signedAreaM(ring) < 0 ? [...ring].reverse() : ring);

interface LocalBlock {
  path: string;
  ring: Metres[];
  storeys: number;
}
interface LocalCut {
  a: Metres;
  b: Metres;
}

function resolve(ring: Metres[], split: Split, project: (p: Position) => Metres, path: string, cuts: LocalCut[]): LocalBlock[] {
  if (!('cut' in split)) return [{ path, ring, storeys: split.storeys }];
  const line: Line = [project(split.cut[0]), project(split.cut[1])];
  const middle = mid(...line);
  const away = (c: Chord) => distToEdge(middle, c.a, c.b);
  const chord = chordsOf(ring, line).sort((x, y) => away(x) - away(y))[0];
  const parts = chord && cutRing(ring, chord);
  if (parts) {
    cuts.push({ a: chord.a, b: chord.b });
    return [...resolve(parts.left, split.left, project, `${path}L`, cuts), ...resolve(parts.right, split.right, project, `${path}R`, cuts)];
  }
  // A wall was pulled past this cut: the block still there takes the lot, and pulling back restores the other.
  const d = minus(line[1], line[0]);
  const lean = ring.reduce((n, v) => n + cross(d, minus(v, line[0])), 0);
  return lean >= 0 ? resolve(ring, split.left, project, `${path}L`, cuts) : resolve(ring, split.right, project, `${path}R`, cuts);
}

function localBlocks(ring: Position[], split: Split) {
  const local = localProjector(ring[0]);
  const cuts: LocalCut[] = [];
  return { local, cuts, blocks: resolve(ccw(ring.map(local.project)), split, local.project, '', cuts) };
}

export function blocksOf(ring: Position[], split: Split): Block[] {
  if (!('cut' in split)) return [{ path: '', ring, storeys: split.storeys }];
  const { local, blocks } = localBlocks(ring, split);
  return blocks.map((b) => ({ ...b, ring: b.ring.map(local.unproject) }));
}

export const isSplit = (split: Split | undefined): split is Extract<Split, { cut: Cut }> => !!split && 'cut' in split;

/** Changes the storeys of the blocks whose path starts with `path`; '' is the whole building. */
export function mapStoreys(split: Split, change: (storeys: number) => number, path = ''): Split {
  if (!('cut' in split)) return { storeys: change(split.storeys) };
  return {
    ...split,
    left: path[0] === 'R' ? split.left : mapStoreys(split.left, change, path.slice(1)),
    right: path[0] === 'L' ? split.right : mapStoreys(split.right, change, path.slice(1)),
  };
}

export function maxStoreys(blocks: Pick<Block, 'storeys'>[]): number {
  return Math.max(1, ...blocks.map((b) => b.storeys));
}

export function addCut(split: Split, { path, cut }: NewCut): Split {
  if (!('cut' in split)) return { cut, left: split, right: split };
  if (path[0] === 'L') return { ...split, left: addCut(split.left, { path: path.slice(1), cut }) };
  if (path[0] === 'R') return { ...split, right: addCut(split.right, { path: path.slice(1), cut }) };
  return split;
}

interface CornerLine {
  corner: Metres;
  line: Line;
}
/** The seams where wings meet at an angle: from each inner corner to the outer wall. */
const seamsOf = (outline: Metres[]) => bendsOf(outline).map((b): Line => [b.inner, b.outer]);
/** The two walls at each inner corner, carried on into the building, or the seam where the wings meet at an angle. The ring runs counter-clockwise. */
function cornerLines(outline: Metres[]): CornerLine[] {
  const n = outline.length;
  const seams = seamsOf(outline);
  return outline.flatMap((v, i): CornerLine[] => {
    const seam = seams.find(([corner]) => corner === v);
    if (seam) return [{ corner: v, line: seam }];
    const [before, after] = [outline[(i + n - 1) % n], outline[(i + 1) % n]];
    const [u, w] = [unit(minus(v, before)), unit(minus(after, v))];
    if (!u || !w || cross(u, w) > -0.5) return [];
    return [
      { corner: v, line: [v, [v[0] + u[0], v[1] + u[1]]] },
      { corner: v, line: [v, [v[0] - w[0], v[1] - w[1]]] },
    ];
  });
}
const chordAt = (ring: Metres[], { corner, line }: CornerLine) => chordsOf(ring, line).find((c) => Math.min(Math.hypot(...minus(c.a, corner)), Math.hypot(...minus(c.b, corner))) <= 2 * EPS_M);
/** Every single cut that carries a wall on from an inner corner. */
export const cornerChords = (ring: Metres[]): Chord[] => cornerLines(ring).flatMap((l) => chordAt(ring, l) ?? []);

/** Extends the walls at every inner corner, so an L becomes three blocks and a U five. */
export function cornerCuts(ring: Position[], split: Split): NewCut[] {
  const { local, blocks } = localBlocks(ring, split);
  const lines = cornerLines(ccw(ring.map(local.project)));
  const out: NewCut[] = [];
  let leaves = blocks;
  for (const line of lines) {
    if (leaves.length >= MAX_BLOCKS) break;
    leaves = leaves.flatMap((leaf) => {
      const chord = chordAt(leaf.ring, line);
      const parts = chord && cutRing(leaf.ring, chord);
      if (!parts) return [leaf];
      out.push({ path: leaf.path, cut: [local.unproject(chord.a), local.unproject(chord.b)] });
      return [
        { ...leaf, path: `${leaf.path}L`, ring: parts.left },
        { ...leaf, path: `${leaf.path}R`, ring: parts.right },
      ];
    });
  }
  return out;
}

/** Everything needed to match the screen to the blocks. In plan view the blocks are drawn flat, so `flat` is true. */
export interface BlockView {
  cam: ViewCamera;
  project: (p: Position) => Metres;
  unproject: (m: Metres) => Position;
  heights: FloorHeights;
  flat: boolean;
}

/** How high the top of a block is above the building's own level. */
export const topOfBlock = (heights: FloorHeights, b: Pick<Block, 'storeys' | 'upM'>) => (b.upM ?? 0) + topOf(heights, b.storeys);
/** The same as it is drawn. */
export const roofOf = (view: Pick<BlockView, 'heights' | 'flat'>, b: Pick<Block, 'storeys' | 'upM'>) => (view.flat ? 0 : topOfBlock(view.heights, b));

/** The block seen at this pixel, roof or wall. Like the functions below, it takes tiers too, where the building steps back. */
export const blockAt = (blocks: Block[], px: Px, view: BlockView): string | null => frontAt(blocks, px, view)?.path ?? null;

/** The same, but the very block or tier. */
export const frontAt = <B extends Block>(blocks: B[], px: Px, view: BlockView): B | null => hitAt(blocks, px, view)?.block ?? null;

/** The same, with how high above the ground the sight line meets it. */
export function hitAt<B extends Block>(blocks: B[], px: Px, view: BlockView): { block: B; height: number } | null {
  let best: { block: B; height: number } | null = null;
  for (const b of blocks) {
    const roof = roofOf(view, b);
    const floor = view.flat ? 0 : (b.upM ?? 0);
    const [top, foot] = [view.cam.atHeight(px, roof), view.cam.atHeight(px, floor)];
    if (!top || !foot) continue;
    const ring = b.ring.map(view.project);
    let height = insideRing(top, ring) ? roof : -Infinity;
    if (height === -Infinity) {
      // The sight line comes down through the air from `top` to `foot`; find where it first meets a wall.
      const d = minus(foot, top);
      ring.forEach((a, i) => {
        const e = minus(ring[(i + 1) % ring.length], a);
        const den = cross(d, e);
        if (den === 0) return;
        const t = cross(minus(a, top), e) / den;
        const s = cross(minus(a, top), d) / den;
        if (t >= 0 && t <= 1 && s >= 0 && s <= 1) height = Math.max(height, floor + (roof - floor) * (1 - t));
      });
    }
    // On one sight line, the higher point is the nearer one.
    // Looking straight down everything is at 0, and the taller tier is the one on top.
    if (height > -Infinity && (!best || height > best.height || (height === best.height && b.storeys > best.block.storeys))) best = { block: b, height };
  }
  return best;
}

const SNAP_ANGLE = Math.sin((12 * Math.PI) / 180);
const SEAM_ANGLE = Math.sin((25 * Math.PI) / 180);
const SNAP_CORNER_PX = 16;
const MIN_COVER = 0.5;

/** Turns a rough line to run along or square to the nearest wall, then slides it onto an inner corner if one is close. */
function snapLine(line: Line, ring: Metres[], roof: number, view: BlockView): Line {
  let u = unit(minus(line[1], line[0]));
  if (!u) return line;
  const centre = mid(...line);
  // Drawn across a bend, near enough along its seam.
  const seam = seamsOf(ring).find(([p, q]) => {
    const [a, b, c] = [p, q, centre].map((m) => view.cam.project([...m, roof]));
    return Math.abs(cross(u!, unit(minus(q, p))!)) < SEAM_ANGLE && distToEdge([c.x, c.y], [a.x, a.y], [b.x, b.y]) < 2 * SNAP_CORNER_PX;
  });
  if (seam) return seam;
  const n = ring.length;
  let off = SNAP_ANGLE;
  const drawn = u;
  ring.forEach((a, i) => {
    const w = unit(minus(ring[(i + 1) % n], a));
    if (!w) return;
    for (const dir of [w, [-w[1], w[0]] as Metres]) {
      const miss = Math.abs(cross(drawn, dir));
      if (miss >= off) continue;
      off = miss;
      u = dot(drawn, dir) < 0 ? [-dir[0], -dir[1]] : dir;
    }
  });
  let through = centre;
  let near = SNAP_CORNER_PX;
  ring.forEach((v, i) => {
    if (cross(minus(v, ring[(i + n - 1) % n]), minus(ring[(i + 1) % n], v)) >= 0) return;
    const along = dot(minus(v, centre), u!);
    const foot: Metres = [centre[0] + u![0] * along, centre[1] + u![1] * along];
    const [p, q] = [view.cam.project([...v, roof]), view.cam.project([...foot, roof])];
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < near) [near, through] = [d, v];
  });
  return [through, [through[0] + u[0], through[1] + u[1]]];
}

/** The cuts a line drawn over the building makes: one for each block it crosses at least half way. */
export function cutsFromLine(blocks: Block[], from: Px, to: Px, view: BlockView): NewCut[] {
  const roofs = blocks.filter((b) => !blocks.some((o) => o.path === b.path && o.storeys > b.storeys));
  return roofs.flatMap((b): NewCut[] => {
    const roof = roofOf(view, b);
    const [p, q] = [view.cam.atHeight(from, roof), view.cam.atHeight(to, roof)];
    if (!p || !q) return [];
    const ring = ccw(b.ring.map(view.project));
    const line = snapLine([p, q], ring, roof, view);
    const u = unit(minus(line[1], line[0]));
    if (!u) return [];
    const ends = [dot(minus(p, line[0]), u), dot(minus(q, line[0]), u)];
    const [lo, hi] = [Math.min(...ends), Math.max(...ends)];
    const crossed = chordsOf(ring, line)
      .map((c) => ({ c, cover: (Math.min(hi, c.to) - Math.max(lo, c.from)) / (c.to - c.from) }))
      .filter(({ c, cover }) => cover >= MIN_COVER && cutRing(ring, c) && blockAt(blocks, view.cam.project([...mid(c.a, c.b), roof]), view) === b.path)
      .sort((x, y) => y.cover - x.cover)[0];
    return crossed ? [{ path: b.path, cut: [view.unproject(crossed.c.a), view.unproject(crossed.c.b)] }] : [];
  });
}

/** Where the cuts show on the roofs, leaving out stretches behind a taller block or anything else that hides that spot. */
export function visibleCuts(ring: Position[], split: Split, view: BlockView, blocks: Block[] = blocksOf(ring, split), hides: (px: Px, heightM: number) => boolean = () => false): Px[][] {
  const { local, cuts } = localBlocks(ring, split);
  const rings = blocks.map((b) => b.ring.map(view.project));
  const SAMPLES = 24;
  return cuts.flatMap(({ a, b }) => {
    const [p, q] = [a, b].map((m) => view.project(local.unproject(m)));
    const u = unit(minus(q, p));
    if (!u) return [];
    const lines: Px[][] = [];
    let run: Px[] = [];
    let level = -Infinity;
    for (let k = 0; k <= SAMPLES; k++) {
      const t = Math.min(0.999, Math.max(0.001, k / SAMPLES));
      const m: Metres = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const beside = [1, -1].flatMap((s) => rings.flatMap((r, i) => (insideRing([m[0] - u[1] * s * 0.05, m[1] + u[0] * s * 0.05], r) ? [i] : [])));
      const roof = Math.max(...beside.map((i) => topOfBlock(view.heights, blocks[i])));
      const heightM = view.flat || !beside.length ? 0 : roof;
      const px = view.cam.project([...m, heightM]);
      const seen = frontAt(blocks, px, view);
      const shown = beside.length > 0 && (seen === null || beside.some((i) => blocks[i] === seen)) && !hides(px, heightM);
      if (!shown || roof !== level) {
        if (run.length > 1) lines.push(run);
        run = [];
      }
      level = roof;
      if (shown) run.push(px);
    }
    if (run.length > 1) lines.push(run);
    return lines;
  });
}
