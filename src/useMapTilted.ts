import { useEffect, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { isTilted } from './map/boxPen';

export function useMapTilted(mapRef: RefObject<MapLibreMap | null>, mapReady: boolean): boolean {
  const [tilted, setTilted] = useState(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) {
      setTilted(false);
      return;
    }
    const update = () => setTilted(isTilted(map.getPitch()));
    update();
    map.on('pitch', update);
    return () => {
      map.off('pitch', update);
    };
  }, [mapRef, mapReady]);
  return tilted;
}
