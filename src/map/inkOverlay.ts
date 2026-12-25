import { LngLat, type Map as MapLibreMap } from 'maplibre-gl';
import type { HeldView, InkPoint } from '../lib/sketch/formInk';
import { SKETCH_COLOURS, SKETCH_STYLE } from '../theme';

export const INK_TESTID = 'ink';
const SVG = 'http://www.w3.org/2000/svg';

const overlays = new WeakMap<MapLibreMap, SVGSVGElement>();

function createOverlay(): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.dataset.testid = INK_TESTID;
  // Zero-sized at the centre of the map: the strokes are measured from there and spill out of it.
  Object.assign(svg.style, { position: 'absolute', left: '50%', top: '50%', width: '1px', height: '1px', overflow: 'visible', pointerEvents: 'none' });
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const [colour, width] of [
    [SKETCH_COLOURS.casing, SKETCH_STYLE.liveCasingWidth],
    [SKETCH_COLOURS.line, SKETCH_STYLE.lineWidth],
  ] as const) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('stroke', colour);
    path.setAttribute('stroke-width', String(width));
    svg.append(path);
  }
  return svg;
}

export function syncInk(map: MapLibreMap, strokes: InkPoint[][]): void {
  let svg = overlays.get(map);
  if (!svg) {
    svg = createOverlay();
    overlays.set(map, svg);
    map.getContainer().querySelector('.maplibregl-canvas-container')?.after(svg);
  }
  const d = strokes.map((s) => `M${s.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}`).join('');
  for (const path of svg.children) path.setAttribute('d', d);
}

export function removeInk(map: MapLibreMap): void {
  overlays.get(map)?.remove();
  overlays.delete(map);
}

/** Keeps the camera where the strokes were drawn, whatever tries to move it. Returns the release. */
export function holdView(map: MapLibreMap, view: HeldView): () => void {
  map.stop();
  map.jumpTo(view);
  const held = { ...view, center: new LngLat(view.center[0], view.center[1]) };
  map.setTransformCameraUpdate(() => held);
  return () => {
    map.setTransformCameraUpdate(null);
  };
}
