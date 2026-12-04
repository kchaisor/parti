export interface HoverEvent {
  features?: { id?: string | number }[];
}

export interface HoverMap {
  on(type: 'mousemove' | 'mouseleave', layer: string, listener: (e: HoverEvent) => void): unknown;
  setFeatureState(target: { source: string; id: string | number }, state: Record<string, boolean>): void;
  getCanvas(): { style: { cursor: string } };
}

interface HoverControl {
  setLocked(locked: boolean): void;
}

const controls = new WeakMap<object, HoverControl>();

export function setParcelHoverLocked(map: object, locked: boolean): void {
  controls.get(map)?.setLocked(locked);
}

export function attachParcelHover(map: HoverMap, source: string, layer: string): () => void {
  let hovered: string | number | null = null;
  let locked = false;
  let detached = false;

  const clear = () => {
    if (locked) return;
    if (hovered !== null) map.setFeatureState({ source, id: hovered }, { hover: false });
    hovered = null;
    map.getCanvas().style.cursor = '';
  };

  const setLocked = (next: boolean) => {
    if (next && !locked) {
      if (hovered !== null) map.setFeatureState({ source, id: hovered }, { hover: false });
      hovered = null;
    }
    locked = next;
  };
  controls.set(map, { setLocked });

  map.on('mousemove', layer, (e) => {
    if (locked || detached) return;
    const id = e.features?.[0]?.id;
    if (id === undefined || id === hovered) return;
    clear();
    hovered = id;
    map.setFeatureState({ source, id }, { hover: true });
    map.getCanvas().style.cursor = 'pointer';
  });
  map.on('mouseleave', layer, clear);

  return () => {
    locked = false;
    detached = true;
    controls.delete(map);
  };
}
