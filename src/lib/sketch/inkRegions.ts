/** Finds the areas a set of pen strokes closes off, ignoring small gaps, overshoots and double lines. */
interface Px {
  x: number;
  y: number;
}

const CELL_PX = 3;
const MAX_REGIONS = 9;
const MAX_JOINED = 4;
const MAX_SHAPES = 40;
const MIN_REGION_FRACTION = 0.012;

interface Grid {
  w: number;
  h: number;
  x0: number;
  y0: number;
}

function discOffsets(r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 0.5) out.push([x, y]);
  return out;
}

/** Follows the outside edge of the filled cells, in pixels. */
function contour(mask: Uint8Array, g: Grid): Px[] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < g.w && y < g.h && mask[y * g.w + x] === 1;
  const next = new Map<number, number[]>();
  const id = (x: number, y: number) => y * (g.w + 1) + x;
  const link = (a: number, b: number) => {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) link(id(x, y), id(x + 1, y));
      if (!at(x + 1, y)) link(id(x + 1, y), id(x + 1, y + 1));
      if (!at(x, y + 1)) link(id(x + 1, y + 1), id(x, y + 1));
      if (!at(x - 1, y)) link(id(x, y + 1), id(x, y));
    }
  }
  let best: number[] = [];
  for (const start of next.keys()) {
    const loop: number[] = [];
    let cur: number | undefined = start;
    while (cur !== undefined) {
      const out: number | undefined = next.get(cur)?.pop();
      if (out === undefined) break;
      loop.push(cur);
      cur = out;
    }
    if (loop.length > best.length) best = loop;
  }
  // Corner of cell (x, y) sits half a cell before its centre.
  return best.map((k) => ({ x: g.x0 + ((k % (g.w + 1)) - 0.5) * CELL_PX, y: g.y0 + (Math.floor(k / (g.w + 1)) - 0.5) * CELL_PX }));
}

/** Outlines of every enclosed area, and of neighbouring areas joined together. `gapPx` is the largest gap to bridge. */
export function inkShapes(strokes: Px[][], gapPx: number): Px[][] {
  const r = Math.max(1, Math.round(gapPx / 2 / CELL_PX));
  const all = strokes.flat();
  if (all.length < 3) return [];
  const pad = (r + 2) * CELL_PX;
  const x0 = Math.min(...all.map((p) => p.x)) - pad;
  const y0 = Math.min(...all.map((p) => p.y)) - pad;
  const w = Math.ceil((Math.max(...all.map((p) => p.x)) + pad - x0) / CELL_PX) + 1;
  const h = Math.ceil((Math.max(...all.map((p) => p.y)) + pad - y0) / CELL_PX) + 1;
  const g: Grid = { w, h, x0, y0 };
  const disc = discOffsets(r);

  const label = new Int16Array(w * h);
  const INK = -1;
  const stamp = (x: number, y: number) => {
    const cx = Math.round((x - x0) / CELL_PX);
    const cy = Math.round((y - y0) / CELL_PX);
    for (const [dx, dy] of disc) label[(cy + dy) * w + cx + dx] = INK;
  };
  for (const s of strokes) {
    s.forEach((p, i) => {
      const a = s[Math.max(0, i - 1)];
      const steps = Math.max(1, Math.ceil(Math.hypot(p.x - a.x, p.y - a.y) / CELL_PX));
      for (let k = 1; k <= steps; k++) stamp(a.x + ((p.x - a.x) * k) / steps, a.y + ((p.y - a.y) * k) / steps);
    });
  }

  const cellsOf: number[][] = [[]];
  for (let seed = 0; seed < label.length; seed++) {
    if (label[seed] !== 0) continue;
    const mark = cellsOf.length;
    const cells = [seed];
    label[seed] = mark;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      const x = c % w;
      for (const n of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) {
        if (n >= 0 && n < label.length && label[n] === 0) {
          label[n] = mark;
          cells.push(n);
        }
      }
    }
    cellsOf.push(cells);
  }
  // The first area found starts in the padded corner, so it is the outside.
  const regions = cellsOf
    .slice(2)
    .filter((c) => c.length >= MIN_REGION_FRACTION * w * h)
    .sort((a, b) => b.length - a.length)
    .slice(0, MAX_REGIONS);

  const grown = regions.map((cells) => {
    const mask = new Uint8Array(w * h);
    for (const c of cells) for (const [dx, dy] of disc) mask[c + dy * w + dx] = 1;
    return mask;
  });
  const touching = grown.map((a, i) => grown.map((b, j) => i !== j && a.reduce((n, v, k) => n + (v & b[k]), 0) > 2 * disc.length));

  const joins: number[][] = regions.map((_, i) => [i]);
  const seen = new Set(joins.map((j) => j.join()));
  for (let k = 0; k < joins.length && joins.length < MAX_SHAPES; k++) {
    if (joins[k].length >= MAX_JOINED) continue;
    for (let n = 0; n < regions.length; n++) {
      if (joins[k].includes(n) || !joins[k].some((i) => touching[i][n])) continue;
      const join = [...joins[k], n].sort((a, b) => a - b);
      if (seen.has(join.join())) continue;
      seen.add(join.join());
      joins.push(join);
    }
  }
  return joins.map((join) => {
    const mask = new Uint8Array(w * h);
    for (const i of join) grown[i].forEach((v, k) => (mask[k] |= v));
    return contour(mask, g);
  });
}
