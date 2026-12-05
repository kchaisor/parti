import { describe, expect, it } from 'vitest';
import { cameraOf, type MapView } from './boxCamera';
import { localProjector } from './projection';

const view = (over: Partial<MapView> = {}): MapView => ({ center: [0, 0], zoom: 18, pitchDeg: 60, bearingDeg: 0, fovDeg: 36.87, heightPx: 800, ...over });

describe('cameraOf', () => {
  it('puts the camera at the maplibre distance from the centre: cos(pitch) up, sin(pitch) back', () => {
    const c = cameraOf(view())!;
    const distanceM = (0.5 / Math.tan((36.87 * Math.PI) / 360)) * 800 * (40075016.686 / (512 * 2 ** 18));
    expect(distanceM).toBeCloseTo(358.3, 0);
    expect(c.altitudeM).toBeCloseTo(distanceM / 2, 6);
    const [x, y] = localProjector([0, 0]).project(c.ground);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(-distanceM * Math.sin(Math.PI / 3), 4);
  });

  it('puts the camera behind the look direction for any bearing, so it looks back at the centre', () => {
    const centre: [number, number] = [144.98, -37.8];
    for (const bearingDeg of [0, 45, 90, 200, 315]) {
      const c = cameraOf(view({ center: centre, bearingDeg, pitchDeg: 50, zoom: 17.2 }))!;
      const { project } = localProjector(centre);
      const [x, y] = project(c.ground);
      const back = Math.hypot(x, y);
      const heading = (Math.atan2(-x, -y) * 180) / Math.PI;
      expect(((heading - bearingDeg + 540) % 360) - 180).toBeCloseTo(0, 6);
      expect(back / c.altitudeM).toBeCloseTo(Math.tan((50 * Math.PI) / 180), 6);
    }
  });

  it('is higher when zoomed out, lower when zoomed in, and scales with the viewport height', () => {
    expect(cameraOf(view({ zoom: 17 }))!.altitudeM).toBeCloseTo(2 * cameraOf(view({ zoom: 18 }))!.altitudeM, 6);
    expect(cameraOf(view({ heightPx: 400 }))!.altitudeM).toBeCloseTo(cameraOf(view())!.altitudeM / 2, 6);
  });

  it('is null when the viewport has no size or the view is not finite', () => {
    expect(cameraOf(view({ heightPx: 0 }))).toBeNull();
    expect(cameraOf(view({ zoom: NaN }))).toBeNull();
  });
});
