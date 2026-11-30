export interface HoverEvent {
  features?: { id?: string | number }[];
}

export interface HoverMap {
  on(type: 'mousemove' | 'mouseleave', layer: string, listener: (e: HoverEvent) => void): unknown;
  setFeatureState(target: { source: string; id: string | number }, state: Record<string, boolean>): void;
  getCanvas(): { style: { cursor: string } };
}

export function attachParcelHover(map: HoverMap, source: string, layer: string): void {
  let hovered: string | number | null = null;

  const clear = () => {
    if (hovered !== null) map.setFeatureState({ source, id: hovered }, { hover: false });
    hovered = null;
    map.getCanvas().style.cursor = '';
  };

  map.on('mousemove', layer, (e) => {
    const id = e.features?.[0]?.id;
    if (id === undefined || id === hovered) return;
    clear();
    hovered = id;
    map.setFeatureState({ source, id }, { hover: true });
    map.getCanvas().style.cursor = 'pointer';
  });
  map.on('mouseleave', layer, clear);
}
