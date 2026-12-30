import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Bounds, PolygonGeometry, Position } from './lib/geo';
import type { Ground } from './lib/ground';
import type { LotsNear } from './lib/parcelStore';
import { reachOf, separateLots, shadedLots, windowShadows, type ShadedLot } from './lib/sketch/shadedLots';
import { blockFooting, type Standing } from './lib/sketch/levels';
import { faceShade, type Solid } from './lib/sketch/faceShade';
import { castShadow } from './lib/sketch/shadow';
import { sunDate, sunPosition, type SunDay } from './lib/sketch/sun';
import type { RoofPoint, RoofShape } from './lib/sketch/roofs';
import type { Tier } from './lib/sketch/stepBacks';
import type { SketchState } from './lib/sketch/state';
import { setShade } from './map/roofLayer';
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
  const parts: (Solid & { still?: boolean; footM: number })[] = useMemo(() => {
    const standing: { on: Standing; tiers: BuiltTier[]; heads: Tier[]; heights: FloorHeights; still?: boolean }[] = [...(suggestions && ring && tiers ? [{ on: { ring, split, stepped }, tiers, heads: heads ?? [], heights: heightsOf({ suggestions, uses }) }] : []), ...others.map((o) => ({ on: o.building, tiers: o.tiers, heads: o.heads, heights: heightsOf(o.building), still: true }))];
    return standing.flatMap((b) => {
      const solid = (t: Tier, rings: Position[][], roof?: RoofShape) => {
        const footing = ground && blockFooting(ground, b.on, t.path);
        const footM = footing?.floorM ?? 0;
        const heightM = footM + topOf(b.heights, t.storeys);
        const high = (f: RoofPoint[]) => f.map((p) => ({ at: p.at, heightM: heightM + p.up }));
        // The lowest walls run on down to the ground.
        const bottomM = t.from === 1 && footing ? footing.lowM : footM + topOf(b.heights, t.from - 1);
        return { rings, heightM, bottomM, footM, still: b.still, slopes: roof?.faces.map(high), gables: roof?.walls.map(high) };
      };
      return [...b.tiers.flatMap((t) => (t.footprint.kind === 'ok' ? [solid(t, t.footprint.rings, t.roof)] : [])), ...b.heads.map((h) => solid(h, [h.ring]))];
    });
  }, [tiers, heads, suggestions, uses, ring, split, stepped, others, ground]);
  const showing = open && parts.length > 0;

  const sun = useMemo(() => (showing ? sunPosition(sunDate(day, minutes), parts[0].rings[0][0]) : null), [showing, parts, day, minutes]);
  const shadow = useMemo(() => (sun ? castShadow(parts, sun, ground?.at, true) : null), [sun, parts, ground]);
  const shade = useMemo(() => (sun ? faceShade(parts, sun) : []), [sun, parts]);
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

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const datumM = ground?.datumM ?? 0;
    setShade(mapRef.current, shade.map(({ points, on }) => ({ points: points.map((p) => ({ at: p.at, z: p.heightM - datumM })), still: parts[on].still, footM: parts[on].footM - datumM })));
  }, [mapRef, mapReady, shade, parts, ground]);

  if (!parts.length) return null;
  return { open, day, minutes, sunUp: shadow !== null, lots, complete: near.complete, picked: pickedLot?.pfi ?? null, setOpen, setDay, setMinutes, pick };
}
