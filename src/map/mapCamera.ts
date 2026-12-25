import type { Map as MapLibreMap } from 'maplibre-gl';
import { localProjector, type Metres } from '../lib/sketch/projection';
import { viewCamera } from '../lib/sketch/viewCamera';

const REFERENCE_M = 20;
const REFERENCE: Metres[] = [
  [-REFERENCE_M, -REFERENCE_M],
  [REFERENCE_M, -REFERENCE_M],
  [REFERENCE_M, REFERENCE_M],
  [-REFERENCE_M, REFERENCE_M],
];

/** The map's camera in metres around the centre of the view, able to place points above the ground. */
export function mapCamera(map: MapLibreMap) {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const { lng, lat } = map.getCenter();
  const local = localProjector([lng, lat]);
  const screen = REFERENCE.map((m) => map.project(local.unproject(m)));
  const cam = viewCamera(REFERENCE, screen, { width, height }, map.getVerticalFieldOfView());
  return cam && { cam, local, width, height };
}
