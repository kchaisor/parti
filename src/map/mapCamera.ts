import type { Map as MapLibreMap } from 'maplibre-gl';
import { localProjector, type Metres } from '../lib/sketch/projection';
import { viewCamera, type ViewCamera } from '../lib/sketch/viewCamera';
import { groundOn } from './groundLayer';

const REFERENCE_M = 20;
const REFERENCE: Metres[] = [
  [-REFERENCE_M, -REFERENCE_M],
  [REFERENCE_M, -REFERENCE_M],
  [REFERENCE_M, REFERENCE_M],
  [-REFERENCE_M, REFERENCE_M],
];

const EARTH_ROUND_M = 2 * Math.PI * 6371008.8;
const WORLD_PX = 512;

/** Where points level with the middle of the view are drawn. On shaped ground map.project would put each at its own height. */
function onLevel(map: MapLibreMap, width: number, height: number): (m: Metres) => { x: number; y: number } {
  const rad = Math.PI / 180;
  const pxPerM = (WORLD_PX * 2 ** map.getZoom()) / (EARTH_ROUND_M * Math.cos(map.getCenter().lat * rad));
  const [bearing, pitch] = [map.getBearing() * rad, map.getPitch() * rad];
  const eyePx = height / 2 / Math.tan((map.getVerticalFieldOfView() * rad) / 2);
  return ([x, y]) => {
    const right = (x * Math.cos(bearing) - y * Math.sin(bearing)) * pxPerM;
    const ahead = (x * Math.sin(bearing) + y * Math.cos(bearing)) * pxPerM;
    const nearer = eyePx / (eyePx + ahead * Math.sin(pitch));
    return { x: width / 2 + right * nearer, y: height / 2 - ahead * Math.cos(pitch) * nearer };
  };
}

/** The same camera with its heights measured from `upM` above where it measured them before. */
const raised = (cam: ViewCamera, upM: number): ViewCamera => ({
  centre: [cam.centre[0], cam.centre[1], cam.centre[2] - upM],
  project: ([x, y, z]) => cam.project([x, y, z + upM]),
  atHeight: (px, z) => cam.atHeight(px, z + upM),
});

/** The map's camera in metres around the centre of the view, able to place points above the ground. `baseM` is the level its heights are measured from, on the map's own scale. */
export function mapCamera(map: MapLibreMap, baseM = 0) {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const { lng, lat } = map.getCenter();
  const local = localProjector([lng, lat]);
  const shaped = groundOn(map) !== null;
  const screen = REFERENCE.map(shaped ? onLevel(map, width, height) : (m) => map.project(local.unproject(m)));
  const cam = viewCamera(REFERENCE, screen, { width, height }, map.getVerticalFieldOfView());
  return cam && { cam: shaped ? raised(cam, baseM - map.getCameraTargetElevation()) : cam, local, width, height };
}
