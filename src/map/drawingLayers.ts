import type { Map as MapLibreMap } from 'maplibre-gl';
import { addMassLayers } from './mass';
import { addSketchLayers } from './sketch';

export function addDrawingLayers(map: MapLibreMap): void {
  addSketchLayers(map);
  addMassLayers(map);
}
