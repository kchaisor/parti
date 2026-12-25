import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import type { DrawnForm, InkPoint } from '../lib/sketch/formInk';
import { formReader } from '../lib/sketch/formSketch';
import { localProjector, type Metres } from '../lib/sketch/projection';
import { squareUp } from '../lib/sketch/state';
import { viewCamera } from '../lib/sketch/viewCamera';

/** Long enough that a run of quick strokes is read once, at the end. */
const PAUSE_MS = 250;
const SLICE_MS = 8;
const REFERENCE_M = 20;
const REFERENCE: Metres[] = [
  [-REFERENCE_M, -REFERENCE_M],
  [REFERENCE_M, -REFERENCE_M],
  [REFERENCE_M, REFERENCE_M],
  [-REFERENCE_M, REFERENCE_M],
];

/** Reads the strokes in short slices once the pen rests. Returns a cancel for when another stroke arrives. */
export function readFormWhenIdle(map: MapLibreMap, strokes: InkPoint[][], onRead: (form: DrawnForm | null) => void): () => void {
  let timer = setTimeout(start, PAUSE_MS);

  function start() {
    const { clientWidth: width, clientHeight: height } = map.getContainer();
    const { lng, lat } = map.getCenter();
    const local = localProjector([lng, lat] as Position);
    const screen = REFERENCE.map((m) => map.project(local.unproject(m)));
    const cam = viewCamera(REFERENCE, screen, { width, height }, map.getVerticalFieldOfView());
    if (!cam) {
      onRead(null);
      return;
    }
    const reader = formReader(
      strokes.map((s) => s.map((p) => ({ x: p.x + width / 2, y: p.y + height / 2 }))),
      cam,
    );
    const slice = () => {
      const until = performance.now() + SLICE_MS;
      while (performance.now() < until) {
        const step = reader.next();
        if (!step.done) continue;
        const read = step.value;
        onRead(read && { ...squareUp(read.footprint.map(local.unproject), read.curved), heightM: read.heightM });
        return;
      }
      timer = setTimeout(slice, 0);
    };
    slice();
  }

  return () => clearTimeout(timer);
}
