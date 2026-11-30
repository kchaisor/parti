interface BasemapLayer {
  type: string;
  'source-layer'?: string;
}

export function withoutExtrusions<T extends { type: string }>(layers: readonly T[]): T[] {
  return layers.filter((layer) => layer.type !== 'fill-extrusion');
}

export function withoutPoi<T extends BasemapLayer>(layers: readonly T[]): T[] {
  return layers.filter((layer) => layer['source-layer'] !== 'poi');
}
