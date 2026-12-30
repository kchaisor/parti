import type { Map as MapLibreMap } from 'maplibre-gl';
import type { DrawnForm, InkPoint } from '../lib/sketch/formInk';
import { formReader } from '../lib/sketch/formSketch';
import { squareToSite, type DrawnOn } from '../lib/sketch/state';
import { mapCamera } from './mapCamera';

/** Long enough that a run of quick strokes is read once, at the end. */
const PAUSE_MS = 250;
const SLICE_MS = 8;

/** Reads the strokes in short slices once the pen rests. Returns a cancel for when another stroke arrives. */
export function readFormWhenIdle(map: MapLibreMap, strokes: InkPoint[][], site: DrawnOn | null, onRead: (form: DrawnForm | null) => void): () => void {
  let timer = setTimeout(start, PAUSE_MS);

  function start() {
    // Where the building will stand isn't known yet, so its lines are read as if drawn level with the middle of the lot.
    const view = mapCamera(map);
    if (!view) {
      onRead(null);
      return;
    }
    const { cam, local, width, height } = view;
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
        onRead(read && { ...squareToSite((read.loose ?? read.footprint).map(local.unproject), read.curved, read.loose && read.footprint.map(local.unproject), site), heightM: read.heightM });
        return;
      }
      timer = setTimeout(slice, 0);
    };
    slice();
  }

  return () => clearTimeout(timer);
}
