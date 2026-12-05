import type { Map as MapLibreMap } from 'maplibre-gl';
import { hiddenOfRing, type RingHidden } from '../lib/sketch/facing';
import type { SketchState } from '../lib/sketch/state';
import { boxView } from './boxPen';
import { isPlanPitch } from './mass';

export function hiddenFor(map: MapLibreMap, state: SketchState): RingHidden | null {
  if (state.kind !== 'closed' || !state.confirmed || state.suggestions.storeys < 1) return null;
  if (isPlanPitch(map.getPitch())) return null;
  const view = boxView(map);
  return view ? hiddenOfRing(state.ring, view.camera.ground) : null;
}
