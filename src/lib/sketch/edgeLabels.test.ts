import { describe, expect, it } from 'vitest';
import {
  EDGE_LABEL_CLEARANCE_PX,
  EDGE_LABEL_HALO_PX,
  EDGE_LABEL_INWARD_OFFSET_PX,
  EDGE_LABEL_SELECTED_EXTRA_OFFSET_PX,
  EDGE_LABEL_SCREEN_OFFSET_PX,
  EDGE_LABEL_TEXT_PX,
  edgeLabels,
  fitsOnScreen,
  formatEdgeM,
  labelWidthPx,
  placeEdgeLabels,
  uprightBearingDeg,
  visibleEdgeLabels,
  type ScreenProjector,
  type ScreenUnprojector,
} from './edgeLabels';
import { EDGE_HIGHLIGHT_STYLE } from '../../theme';
import { at, ORIGIN, parcelRect, ringAt } from './testGeo';
import { localProjector, type Metres } from './projection';

const pts = (m: Metres[]) => ringAt(m);

describe('edgeLabels', () => {
  it('open path with no cursor labels each drawn edge, none live', () => {
    const l = edgeLabels(pts([[0, 0], [10, 0], [10, 5]]), null, false);
    expect(l.map((e) => e.text)).toEqual(['10.0 m', '5.0 m']);
    expect(l.every((e) => !e.live)).toBe(true);
  });

  it('includes the rubber-band edge to the cursor, marked live', () => {
    const l = edgeLabels(pts([[0, 0], [10, 0]]), at(10, 7), false);
    expect(l).toHaveLength(2);
    expect(l[1]).toMatchObject({ live: true, text: '7.0 m' });
    expect(l[1].lengthM).toBeCloseTo(7, 3);
  });

  it('a single vertex with a cursor labels only the rubber band; no points gives nothing', () => {
    expect(edgeLabels([at(0, 0)], at(3, 4), false).map((e) => e.text)).toEqual(['5.0 m']);
    expect(edgeLabels([], at(3, 4), false)).toEqual([]);
    expect(edgeLabels([at(0, 0)], null, false)).toEqual([]);
  });

  it('closed adds the closing edge and ignores the cursor', () => {
    const open = edgeLabels(pts([[0, 0], [3, 0], [3, 4]]), null, false);
    const closed = edgeLabels(pts([[0, 0], [3, 0], [3, 4]]), at(50, 50), true);
    expect(open).toHaveLength(2);
    expect(closed).toHaveLength(3);
    expect(closed.some((e) => e.live)).toBe(false);
  });

  it('a 3-4-5 triangle reads 3.0, 4.0 and 5.0 m', () => {
    const l = edgeLabels(pts([[0, 0], [3, 0], [3, 4]]), null, true);
    expect(l.map((e) => e.text)).toEqual(['3.0 m', '4.0 m', '5.0 m']);
    expect(l[2].lengthM).toBeCloseTo(5, 3);
  });

  it('puts the label at the edge midpoint', () => {
    const [a, b] = pts([[0, 0], [10, 0]]);
    const [l] = edgeLabels([a, b], null, false);
    expect(l.position[0]).toBeCloseTo((a[0] + b[0]) / 2, 12);
    expect(l.position[1]).toBeCloseTo((a[1] + b[1]) / 2, 12);
  });

  it('formats to one decimal', () => {
    expect(formatEdgeM(12.349)).toBe('12.3 m');
    expect(formatEdgeM(0.04)).toBe('0.0 m');
    expect(formatEdgeM(1234.56)).toBe('1234.6 m');
  });

  it('skips zero-length and near-duplicate edges', () => {
    const l = edgeLabels(pts([[0, 0], [0, 0], [10, 0], [10.01, 0], [10, 10]]), null, true);
    expect(l.map((e) => e.text)).toEqual(['10.0 m', '10.0 m', '14.1 m']);
    expect(edgeLabels(pts([[0, 0], [0, 0]]), at(0, 0), false)).toEqual([]);
  });

  it('closed with fewer than three points has no closing edge', () => {
    expect(edgeLabels(pts([[0, 0], [5, 0]]), null, true)).toHaveLength(1);
  });

  it('keeps the same labels for clockwise and counter-clockwise rings', () => {
    const ring: Metres[] = [[0, 0], [20, 0], [20, 8], [0, 8]];
    const ccw = edgeLabels(pts(ring), null, true).map((e) => e.text).sort();
    const cw = edgeLabels(pts([...ring].reverse()), null, true).map((e) => e.text).sort();
    expect(cw).toEqual(ccw);
  });

  it('handles very small and very large edges', () => {
    expect(edgeLabels(pts([[0, 0], [0.2, 0]]), null, false)[0].text).toBe('0.2 m');
    expect(edgeLabels(pts([[0, 0], [20000, 0]]), null, false)[0].text).toBe('20000.0 m');
  });
});

describe('label bearing is never upside down', () => {
  it('stays in (-90, 90] for every direction', () => {
    for (let deg = 0; deg < 360; deg += 5) {
      const b = uprightBearingDeg(Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180));
      expect(b).toBeGreaterThan(-90);
      expect(b).toBeLessThanOrEqual(90);
    }
  });

  it('east is 0, north-east tilts up (negative clockwise), and west flips to read left to right', () => {
    expect(uprightBearingDeg(1, 0)).toBe(0);
    expect(uprightBearingDeg(-1, 0)).toBe(0);
    expect(uprightBearingDeg(1, 1)).toBeCloseTo(-45, 9);
    expect(uprightBearingDeg(-1, -1)).toBeCloseTo(-45, 9);
    expect(uprightBearingDeg(1, -1)).toBeCloseTo(45, 9);
  });

  it('a vertical edge reads upward at 90, not -90', () => {
    expect(uprightBearingDeg(0, 1)).toBe(90);
    expect(uprightBearingDeg(0, -1)).toBe(90);
  });

  it('applies to labels from real edges in every direction', () => {
    const origin = pts([[0, 0]])[0];
    for (let deg = 0; deg < 360; deg += 15) {
      const r = (deg * Math.PI) / 180;
      const [l] = edgeLabels([origin], at(10 * Math.cos(r), 10 * Math.sin(r)), false);
      expect(l.bearingDeg).toBeGreaterThan(-90);
      expect(l.bearingDeg).toBeLessThanOrEqual(90);
    }
  });
});

describe('edgeLabels cost', () => {
  const path = (n: number) => ringAt(Array.from({ length: n }, (_, i): Metres => [Math.cos((i / n) * 2 * Math.PI) * 50, Math.sin((i / n) * 2 * Math.PI) * 50]));

  it('a 200-vertex path with a cursor runs well under 5 ms', () => {
    const p = path(200);
    edgeLabels(p, at(1, 1), false);
    const start = performance.now();
    for (let i = 0; i < 20; i++) edgeLabels(p, at(i, i), false);
    expect((performance.now() - start) / 20).toBeLessThan(5);
  });

  it('is linear: 8x the vertices costs far less than 64x', () => {
    const time = (n: number) => {
      const p = path(n);
      const start = performance.now();
      for (let i = 0; i < 50; i++) edgeLabels(p, at(1, 1), true);
      return performance.now() - start;
    };
    time(200);
    expect(time(1600)).toBeLessThan(Math.max(time(200), 1) * 40);
  });
});

describe('edge label placement in screen space', () => {
  const { project: toM, unproject: fromM } = localProjector(ORIGIN);
  const K = 8;
  const project: ScreenProjector = (p) => {
    const [x, y] = toM(p);
    return { x: x * K, y: -y * K };
  };
  const unproject: ScreenUnprojector = (p) => fromM([p.x / K, -p.y / K]);
  const dot = (a: Metres, b: Metres) => a[0] * b[0] + a[1] * b[1];
  const square: Metres[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const offsetOf = (placed: ReturnType<typeof placeEdgeLabels>[number], original: ReturnType<typeof edgeLabels>[number]): Metres => {
    const anchor = project(placed.position);
    const a = project(original.from);
    const b = project(original.to);
    return [anchor.x - (a.x + b.x) / 2, anchor.y - (a.y + b.y) / 2];
  };

  it('builds the 15.5px offset from stroke, gap, halo and text parts', () => {
    expect(EDGE_LABEL_SCREEN_OFFSET_PX).toBe(1.5 + 6 + 2 + 6);
    expect(EDGE_LABEL_SCREEN_OFFSET_PX).toBe(15.5);
  });

  it('puts the selected edge label a further 0.9em out along the same outward normal and marks it selected', () => {
    expect(EDGE_LABEL_SELECTED_EXTRA_OFFSET_PX).toBeCloseTo(0.9 * EDGE_LABEL_TEXT_PX, 10);
    for (const m of [square, [...square].reverse()]) {
      const ring = pts(m);
      const labels = edgeLabels(ring, null, true);
      expect(labels.map((l) => l.edge)).toEqual([0, 1, 2, 3]);
      const plain = placeEdgeLabels(labels, ring, project, unproject);
      const chosen = placeEdgeLabels(labels, ring, project, unproject, null, 2);
      expect(chosen.map((l) => !!l.selected)).toEqual([false, false, true, false]);
      chosen.forEach((p, i) => {
        const base = offsetOf(plain[i], labels[i]);
        const off = offsetOf(p, labels[i]);
        const grown = i === 2 ? EDGE_LABEL_SCREEN_OFFSET_PX + EDGE_LABEL_SELECTED_EXTRA_OFFSET_PX : EDGE_LABEL_SCREEN_OFFSET_PX;
        expect(Math.hypot(...off)).toBeCloseTo(grown, 6);
        expect(dot(off, base) / Math.hypot(...base)).toBeCloseTo(grown, 6);
      });
    }
  });

  it('puts every closed-ring anchor 15.5px out, away from the interior, either winding', () => {
    for (const m of [square, [...square].reverse()]) {
      const ring = pts(m);
      const labels = edgeLabels(ring, null, true);
      const placed = placeEdgeLabels(labels, ring, project, unproject);
      expect(placed).toHaveLength(4);
      const c = project(at(5, 5));
      placed.forEach((p, i) => {
        const off = offsetOf(p, labels[i]);
        const a = project(labels[i].from);
        const b = project(labels[i].to);
        const mid: Metres = [(a.x + b.x) / 2 - c.x, (a.y + b.y) / 2 - c.y];
        expect(Math.hypot(off[0], off[1])).toBeCloseTo(EDGE_LABEL_SCREEN_OFFSET_PX, 4);
        expect(dot(off, mid)).toBeGreaterThan(0);
        expect(dot(off, [b.x - a.x, b.y - a.y])).toBeCloseTo(0, 4);
      });
    }
  });

  it('points outward for edges in every direction of a rotated ring', () => {
    for (let deg = 0; deg < 360; deg += 7) {
      const r = (deg * Math.PI) / 180;
      const m = square.map(([x, y]): Metres => [(x - 5) * Math.cos(r) - (y - 5) * Math.sin(r), (x - 5) * Math.sin(r) + (y - 5) * Math.cos(r)]);
      for (const ring of [pts(m), pts([...m].reverse())]) {
        const labels = edgeLabels(ring, null, true);
        const c = project(at(0, 0));
        placeEdgeLabels(labels, ring, project, unproject).forEach((p, i) => {
          const off = offsetOf(p, labels[i]);
          const a = project(labels[i].from);
          const b = project(labels[i].to);
          expect(dot(off, [(a.x + b.x) / 2 - c.x, (a.y + b.y) / 2 - c.y])).toBeGreaterThan(0);
        });
      }
    }
  });

  it('puts open-polyline anchors, including the live segment, to the left of travel on screen', () => {
    const ring = pts([[0, 0], [10, 0], [10, -10]]);
    const labels = edgeLabels(ring, at(0, -10), false);
    const placed = placeEdgeLabels(labels, null, project, unproject);
    const leftOnScreen: Metres[] = [[0, -1], [1, 0], [0, 1]];
    expect(placed).toHaveLength(3);
    expect(placed[2].live).toBe(true);
    placed.forEach((p, i) => {
      const off = offsetOf(p, labels[i]);
      expect(off[0]).toBeCloseTo(leftOnScreen[i][0] * EDGE_LABEL_SCREEN_OFFSET_PX, 4);
      expect(off[1]).toBeCloseTo(leftOnScreen[i][1] * EDGE_LABEL_SCREEN_OFFSET_PX, 4);
    });
  });

  it('judges the winding on screen, so a mirrored projection still goes outward', () => {
    const mirrored: ScreenProjector = (p) => ({ x: -project(p).x, y: project(p).y });
    const mirroredBack: ScreenUnprojector = (p) => unproject({ x: -p.x, y: p.y });
    const ring = pts(square);
    const labels = edgeLabels(ring, null, true);
    const c = mirrored(at(5, 5));
    placeEdgeLabels(labels, ring, mirrored, mirroredBack).forEach((p, i) => {
      const anchor = mirrored(p.position);
      const a = mirrored(labels[i].from);
      const b = mirrored(labels[i].to);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      expect((anchor.x - mid.x) * (mid.x - c.x) + (anchor.y - mid.y) * (mid.y - c.y)).toBeGreaterThan(0);
    });
  });

  it('hides by the edge length, not the offset anchor, and skips zero-length edges', () => {
    const ring = pts([[0, 0], [30, 0]]);
    const labels = edgeLabels(ring, null, false);
    expect(placeEdgeLabels(labels, null, project, unproject)).toHaveLength(1);
    const tiny: ScreenProjector = (p) => ({ x: project(p).x / 20, y: project(p).y / 20 });
    expect(placeEdgeLabels(labels, null, tiny, unproject)).toEqual([]);
    expect(edgeLabels(pts([[0, 0], [0, 0]]), at(0, 0), false)).toEqual([]);
  });

  it('places 200 labels well under 5 ms', () => {
    const ring = ringAt(Array.from({ length: 200 }, (_, i): Metres => [Math.cos((i / 200) * 2 * Math.PI) * 50, Math.sin((i / 200) * 2 * Math.PI) * 50]));
    const labels = edgeLabels(ring, null, true);
    placeEdgeLabels(labels, ring, project, unproject);
    const start = performance.now();
    for (let i = 0; i < 20; i++) placeEdgeLabels(labels, ring, project, unproject);
    expect((performance.now() - start) / 20).toBeLessThan(5);
  });
});

describe('hiding labels on short screen edges', () => {
  const at20 = (k: number) => (p: [number, number]) => ({ x: (p[0] - at(0, 0)[0]) * 111320 * Math.cos((37.8 * Math.PI) / 180) * k, y: 0 });
  const [long] = edgeLabels(pts([[0, 0], [30, 0]]), null, false);
  const [short] = edgeLabels(pts([[0, 0], [3, 0]]), null, false);

  it('estimates the width from the text at 12px', () => {
    expect(labelWidthPx('3.0 m')).toBeCloseTo(36, 6);
  });

  it('keeps a label when the edge is at least label width + 16px and drops it otherwise', () => {
    expect(fitsOnScreen(long, at20(5))).toBe(true);
    expect(fitsOnScreen(short, at20(5))).toBe(false);
    expect(fitsOnScreen(short, at20(17.4))).toBe(true);
    expect(visibleEdgeLabels([long, short], at20(5))).toEqual([long]);
  });

  it('drops everything when the edge collapses on screen (pitch)', () => {
    expect(visibleEdgeLabels([long], () => ({ x: 0, y: 0 }))).toEqual([]);
  });
});

describe('edge label flip near the parcel boundary', () => {
  const { project: toM, unproject: fromM } = localProjector(ORIGIN);
  const K = 8;
  const project: ScreenProjector = (p) => {
    const [x, y] = toM(p);
    return { x: x * K, y: -y * K };
  };
  const unproject: ScreenUnprojector = (p) => fromM([p.x / K, -p.y / K]);
  const parcel = parcelRect(0, 0, 40, 30);
  const inside = (p: [number, number]) => {
    const [x, y] = toM(p);
    return x > 0 && x < 40 && y > 0 && y < 30;
  };
  const place = (m: Metres[], g = parcel) => {
    const ring = pts(m);
    return { ring, labels: edgeLabels(ring, null, true), placed: placeEdgeLabels(edgeLabels(ring, null, true), ring, project, unproject, g) };
  };

  it('the inward offset is 0.9em', () => {
    expect(EDGE_LABEL_INWARD_OFFSET_PX).toBeCloseTo(0.9 * EDGE_LABEL_TEXT_PX, 9);
  });

  it('flips the label of an edge 0.5 m from the boundary inside the ring and leaves the far ones outside', () => {
    const { ring, placed } = place([[0.5, 10], [20, 10], [20, 20], [0.5, 20]]);
    const text = edgeLabels(ring, null, true);
    const left = text.findIndex((l) => l.from[0] === ring[3][0] && l.to[0] === ring[0][0]);
    expect(placed).toHaveLength(4);
    placed.forEach((p, i) => {
      const [x, y] = toM(p.position);
      const insideRing = x > 0.5 && x < 20 && y > 10 && y < 20;
      expect(insideRing).toBe(i === left);
      expect(!!p.flipped).toBe(i === left);
    });
  });

  it('the flipped label sits 0.9em inside the edge, perpendicular to it', () => {
    const { ring, placed } = place([[0.5, 10], [20, 10], [20, 20], [0.5, 20]]);
    const leftIdx = placed.findIndex((p) => p.flipped);
    const mid = project(at(0.5, 15));
    const got = project(placed[leftIdx].position);
    expect(got.x - mid.x).toBeCloseTo(EDGE_LABEL_INWARD_OFFSET_PX, 3);
    expect(got.y - mid.y).toBeCloseTo(0, 3);
    expect(ring).toHaveLength(4);
  });

  it('a ring well inside the parcel never flips', () => {
    const { placed } = place([[10, 10], [30, 10], [30, 20], [10, 20]]);
    expect(placed).toHaveLength(4);
    expect(placed.some((p) => p.flipped)).toBe(false);
    placed.forEach((p) => expect(inside(p.position)).toBe(true));
  });

  it('does not flip without a parcel, and an edge just over a metre from the boundary keeps its outward label', () => {
    const ring = pts([[0.5, 10], [20, 10], [20, 20], [0.5, 20]]);
    const labels = edgeLabels(ring, null, true);
    expect(placeEdgeLabels(labels, ring, project, unproject).some((p) => p.flipped)).toBe(false);
    const wide = place([[4, 10], [20, 10], [20, 20], [4, 20]]).placed;
    expect(wide.some((p) => p.flipped)).toBe(false);
  });

  it('a label whose outward position would be beyond the boundary flips too', () => {
    const { placed } = place([[0.05, 10], [20, 10], [20, 20], [0.05, 20]]);
    expect(placed.filter((p) => p.flipped)).toHaveLength(1);
  });

  it('flipped labels use the 1.5px halo, others 2px, through the sketch features', async () => {
    const { sketchCollection } = await import('../../map/sketch');
    const { SKETCH_STYLE } = await import('../../theme');
    const { defaultSuggestions } = await import('./mass');
    const ring = pts([[0.5, 10], [20, 10], [20, 20], [0.5, 20]]);
    const state = { kind: 'closed' as const, buildingType: 'x', mode: 'polyline' as const, ring, suggestions: defaultSuggestions(), confirmed: true };
    const labels = sketchCollection(state, null, project, unproject, null, parcel).features.filter((f) => f.properties.role === 'edgelabel');
    expect(labels.filter((f) => f.properties.flipped)).toHaveLength(1);
    expect(SKETCH_STYLE.flippedLabelHaloWidth).toBe(1.5);
    expect(SKETCH_STYLE.labelHaloWidth).toBe(2);
  });
});

describe('rest-state selected label clearance', () => {
  it('sits 0.9em further out and clears the edge casing and the mid handle by at least 4px, text and halo included', () => {
    expect(EDGE_LABEL_SELECTED_EXTRA_OFFSET_PX).toBeCloseTo(0.9 * EDGE_LABEL_TEXT_PX, 9);
    expect(EDGE_LABEL_CLEARANCE_PX).toBe(4);
    const centre = EDGE_LABEL_SCREEN_OFFSET_PX + EDGE_LABEL_SELECTED_EXTRA_OFFSET_PX;
    const innerFace = centre - EDGE_LABEL_TEXT_PX / 2 - EDGE_LABEL_HALO_PX;
    expect(innerFace - EDGE_HIGHLIGHT_STYLE.casingWidth / 2).toBeGreaterThanOrEqual(EDGE_LABEL_CLEARANCE_PX);
    expect(innerFace - EDGE_HIGHLIGHT_STYLE.handleDiameterPx / 2).toBeGreaterThanOrEqual(EDGE_LABEL_CLEARANCE_PX);
  });

  it('places the selected label of a placed ring at that distance from the edge in screen space', () => {
    const ring = pts([[0, 0], [20, 0], [20, 10], [0, 10]]);
    const { project, unproject } = localProjector(ORIGIN);
    const toScreen: ScreenProjector = (p) => ({ x: project(p)[0] * 10, y: -project(p)[1] * 10 });
    const fromScreen: ScreenUnprojector = (p) => unproject([p.x / 10, -p.y / 10]);
    const placed = placeEdgeLabels(edgeLabels(ring, null, true), ring, toScreen, fromScreen, null, 0).find((l) => l.selected)!;
    const px = toScreen(placed.position);
    const dist = Math.abs(px.y - toScreen(ring[0]).y);
    expect(dist - EDGE_LABEL_TEXT_PX / 2 - EDGE_LABEL_HALO_PX - EDGE_HIGHLIGHT_STYLE.casingWidth / 2).toBeGreaterThanOrEqual(EDGE_LABEL_CLEARANCE_PX);
  });
});
