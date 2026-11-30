export function withoutExtrusions<T extends { type: string }>(layers: readonly T[]): T[] {
  return layers.filter((layer) => layer.type !== 'fill-extrusion');
}
