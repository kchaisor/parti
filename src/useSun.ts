import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Bounds, PolygonGeometry } from './lib/geo';
import type { Ground } from './lib/ground';
import type { LotsNear } from './lib/parcelStore';
import { reachOf, separateLots, shadedLots, windowShadows, type ShadedLot } from './lib/sketch/shadedLots';
import { blockFooting, type Standing } from './lib/sketch/levels';
import { castShadow, type ShadowPart } from './lib/sketch/shadow';
import { sunDate, sunPosition, type SunDay } from './lib/sketch/sun';
import type { Tier } from './lib/sketch/stepBacks';
import type { SketchState } from './lib/sketch/state';
import { addShadowLayers, setShadow } from './map/shadow';
import { heightsOf, topOf, type FloorHeights } from './lib/sketch/floors';
import type { BuiltTier, OtherOnSite } from './useOthers';

export interface SunView {
  open: boolean;
  day: SunDay;
  minutes: number;
  /** False when the sun is down or too low to cast a useful shadow. */
  sunUp: boolean;
  lots: ShadedLot[];
  /** False when the shadow reaches ground whose lots have not loaded, so the list may be short. */
  complete: boolean;
  /** The lot picked in the list. */
  picked: string | null;
  setOpen(open: boolean): void;
  setDay(day: SunDay): void;
  setMinutes(minutes: number): void;
  pick(pfi: string | null): void;
}

/** Null while there is no building on the lot to cast a shadow. `tilesKey` changes whenever more lots load. */
export function useSun(
  mapRef: RefObject<MapLibreMap | null>,
  mapReady: boolean,
  state: SketchState,
  tiers: BuiltTier[] | null,
  /** Its stairs and lifts above the roof, which cast a shadow too. */
  heads: Tier[] | undefined,
  others: OtherOnSite[],
  site: PolygonGeometry | null,
  lotsNear: (bounds: Bounds) => LotsNear,
  tilesKey: unknown,
  ground: Ground | null,
): SunView | null {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState<SunDay>('september');
  const [minutes, setMinutes] = useState(12 * 60);
  const [picked, pick] = useState<string | null>(null);

  const building = state.kind === 'closed' && state.confirmed ? state : null;
  const suggestions = building?.suggestions;
  const { uses, ring, split, stepped } = building ?? {};
  const parts: ShadowPart[] = useMemo(() => {
    const standing: { on: Standing; tiers: BuiltTier[]; heads: Tier[]; heights: FloorHeights }[] = [...(suggestions && ring && tiers ? [{ on: { ring, split, stepped }, tiers, heads: heads ?? [], heights: heightsOf({ suggestions, uses }) }] : []), ...others.map((o) => ({ on: o.building, tiers: o.tiers, heads: o.heads, heights: heightsOf(o.building) }))];
    return standing.flatMap((b) => {
      const top = (t: Tier) => (ground ? blockFooting(ground, b.on, t.path).floorM : 0) + topOf(b.heights, t.storeys);
      return [
        ...b.tiers.flatMap((t) => (t.footprint.kind === 'ok' ? [{ rings: t.footprint.rings, heightM: top(t), slopes: t.roof?.faces.map((f) => f.map((p) => ({ at: p.at, heightM: top(t) + p.up }))) }] : [])),
        ...b.heads.map((h) => ({ rings: [h.ring], heightM: top(h) })),
      ];
    });
  }, [tiers, heads, suggestions, uses, ring, split, stepped, others, ground]);
  const showing = open && parts.length > 0;

  const shadow = useMemo(() => (showing ? castShadow(parts, sunPosition(sunDate(day, minutes), parts[0].rings[0][0]), ground?.at) : null), [showing, parts, day, minutes, ground]);
  const across = useMemo(() => (showing ? windowShadows(parts, day, ground?.at) : []), [showing, parts, day, ground]);
  const reach = useMemo(() => reachOf(across), [across]);
  const reachKey = reach?.map((n) => n.toFixed(4)).join();
  const near = useMemo(() => {
    if (!site || !reach) return { lots: [], complete: true };
    const found = lotsNear(reach);
    return { lots: separateLots(site, found.lots), complete: found.complete };
    // The key is rounded to about 10 m, so pulling a wall does not sort the lots again on every move.
  }, [site, reachKey, lotsNear, tilesKey]);
  const lots = useMemo(() => (site ? shadedLots(site, near.lots, across) : []), [site, near, across]);
  const pickedLot = lots.find((l) => l.pfi === picked) ?? null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    addShadowLayers(map);
    setShadow(map, shadow?.pieces ?? [], pickedLot?.geometry ?? null);
  }, [mapRef, mapReady, shadow, pickedLot]);

  if (!parts.length) return null;
  return { open, day, minutes, sunUp: shadow !== null, lots, complete: near.complete, picked: pickedLot?.pfi ?? null, setOpen, setDay, setMinutes, pick };
}
