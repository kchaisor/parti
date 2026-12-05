import type { Position } from '../geo';
import type { BoxCamera } from './boxSketch';
import { localProjector } from './projection';

const EQUATOR_CIRCUMFERENCE_M = 40075016.686;
const TILE_SIZE_PX = 512;
const RAD = Math.PI / 180;

export interface MapView {
  center: Position;
  zoom: number;
  pitchDeg: number;
  bearingDeg: number;
  fovDeg: number;
  heightPx: number;
}

export function cameraOf(v: MapView): BoxCamera | null {
  const centreToCameraPx = (0.5 / Math.tan((v.fovDeg * RAD) / 2)) * v.heightPx;
  const metresPerPx = (EQUATOR_CIRCUMFERENCE_M * Math.cos(v.center[1] * RAD)) / (TILE_SIZE_PX * 2 ** v.zoom);
  const distanceM = centreToCameraPx * metresPerPx;
  const altitudeM = distanceM * Math.cos(v.pitchDeg * RAD);
  const backM = distanceM * Math.sin(v.pitchDeg * RAD);
  const ground = localProjector(v.center).unproject([-backM * Math.sin(v.bearingDeg * RAD), -backM * Math.cos(v.bearingDeg * RAD)]);
  return [altitudeM, ground[0], ground[1]].every(Number.isFinite) && altitudeM > 0 ? { ground, altitudeM } : null;
}
