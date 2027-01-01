import type { Axo, Box } from './lib/sketch/axo';
import { PARCEL_COLOURS, SITE_COLOURS } from './theme';

const line = (points: [number, number][]) => `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}`;
const path = (points: [number, number][]) => `${line(points)}Z`;

function shade(hex: string, light: number): string {
  const part = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * light).toString(16).padStart(2, '0');
  return `#${part(1)}${part(3)}${part(5)}`;
}

/** A still drawing of the building on its lot. Drawings given the same box are at the same scale. */
export function AxoView({ axo, box: [x0, y0, x1, y1], label }: { axo: Axo; box: Box; label: string }) {
  const pad = (x1 - x0) * 0.04;
  return (
    <svg className="axo" role="img" aria-label={label} viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`}>
      {axo.lot.map((ring, i) => (
        <path key={i} d={path(ring)} fill={PARCEL_COLOURS.selectedFill} fillOpacity={0.12} stroke={PARCEL_COLOURS.selectedLine} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      ))}
      {axo.contours.map((c, i) => (
        <path key={i} d={line(c)} fill="none" stroke={SITE_COLOURS.contour} strokeWidth={1} strokeOpacity={0.7} vectorEffect="non-scaling-stroke" />
      ))}
      {axo.faces.map((f, i) => {
        const colour = shade(f.colour, f.light);
        // The hairline in the same colour closes the gaps between faces.
        return <path key={i} d={path(f.points)} fill={colour} stroke={colour} strokeWidth={0.5} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  );
}
