import type { Map as MapLibreMap } from 'maplibre-gl';
import { addMassLayers } from './mass';
import { addPullEdgeLayers } from './pullEdge';
import { addSelectedEdgeLabelLayer, addSketchLayers, FILL_LAYER } from './sketch';

export function addDrawingLayers(map: MapLibreMap): void {
  addSketchLayers(map);
  addMassLayers(map, FILL_LAYER);
  addPullEdgeLayers(map);
  addSelectedEdgeLabelLayer(map);
}
