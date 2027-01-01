import { useId, useMemo } from 'react';
import type { Position } from './lib/geo';
import { TREE_SIZES, type Grounds } from './lib/sketch/grounds';
import type { OpenLot } from './lib/sketch/landscape';
import { parcelCentre } from './lib/sketch/measure';
import { localProjector } from './lib/sketch/projection';
import type { Tree } from './lib/site';
import { GARDEN_PLAN, GROUND_COLOURS, ROOF_COLOUR, TREE_COLOURS } from './theme';

/** A small plan of the lot with its landscaping, the street at the bottom. */
export function GardenPlan({ grounds, lot, streetDeg }: { grounds: Grounds; lot: OpenLot & { standing: Tree[] }; streetDeg: number | null }) {
  const clip = useId();
  const drawn = useMemo(() => {
    const { project } = localProjector(parcelCentre(lot.parcel));
    const turn = (((streetDeg ?? 180) - 180) * Math.PI) / 180;
    const at = (p: Position): [number, number] => {
      const [x, y] = project([p[0], p[1]]);
      return [x * Math.cos(turn) - y * Math.sin(turn), -(x * Math.sin(turn) + y * Math.cos(turn))];
    };
    const path = (rings: Position[][]) => rings.map((r) => `M${r.map((p) => at(p).map((v) => v.toFixed(2)).join(' ')).join('L')}Z`).join('');
    const { type, coordinates } = lot.parcel;
    const rings = (type === 'Polygon' ? coordinates : (coordinates as Position[][][]).flat()) as Position[][];
    const corners = rings.flat().map(at);
    const [x0, y0, x1, y1] = [Math.min(...corners.map((p) => p[0])), Math.min(...corners.map((p) => p[1])), Math.max(...corners.map((p) => p[0])), Math.max(...corners.map((p) => p[1]))];
    const crown = (p: Position, r: number) => ({ cx: at(p)[0], cy: at(p)[1], r });
    return {
      box: `${x0 - 1} ${y0 - 1} ${x1 - x0 + 2} ${y1 - y0 + 2}`,
      lot: path(rings),
      built: path(lot.built),
      areas: (grounds.areas ?? []).map((a) => ({ fill: GROUND_COLOURS[a.kind], d: path([a.ring]) })),
      kept: lot.standing.map((t) => crown(t.at, t.canopyRadiusM)),
      planted: (grounds.trees ?? []).map((t) => crown(t.at, TREE_SIZES[t.size].canopyM / 2)),
    };
  }, [grounds, lot, streetDeg]);
  const edge = { stroke: GARDEN_PLAN.crownEdge, strokeWidth: 1, vectorEffect: 'non-scaling-stroke' as const };
  return (
    <svg viewBox={drawn.box} aria-hidden="true">
      <clipPath id={clip}>
        <path d={drawn.lot} clipRule="evenodd" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        {drawn.areas.map((a, i) => (
          <path key={i} {...a} />
        ))}
        {drawn.built && <path d={drawn.built} fill={ROOF_COLOUR} stroke={GARDEN_PLAN.line} vectorEffect="non-scaling-stroke" />}
        {drawn.kept.map((c, i) => (
          <circle key={i} {...c} {...edge} fill={TREE_COLOURS.existing} />
        ))}
        {drawn.planted.map((c, i) => (
          <circle key={i} {...c} {...edge} fill={TREE_COLOURS.crown} />
        ))}
      </g>
      <path d={drawn.lot} fill="none" stroke={GARDEN_PLAN.line} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
