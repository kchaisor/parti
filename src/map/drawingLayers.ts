import type { Map as MapLibreMap } from 'maplibre-gl';
import { addGroundsLayers } from './grounds';
import { addMassLayers } from './mass';
import { addPullEdgeLayers } from './pullEdge';
import { addSketchLayers, FILL_LAYER } from './sketch';

export function addDrawingLayers(map: MapLibreMap): void {
  addSketchLayers(map);
  addMassLayers(map, FILL_LAYER);
  addGroundsLayers(map);
  addPullEdgeLayers(map);
}
