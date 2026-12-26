import { geometryBounds, type Bounds, type ParcelCollection, type ParcelFeature, type PolygonGeometry } from './geo';
import { tileKey, tilesForBounds, type Tile } from './tiles';

export type TileFetcher = (tile: Tile, signal: AbortSignal) => Promise<ParcelFeature[]>;

export interface EnsureResult {
  loaded: number;
  failed: { tile: Tile; error: Error }[];
}

export interface LotsNear {
  lots: ParcelFeature[];
  /** False when part of the area has not been loaded. */
  complete: boolean;
}

export class ParcelStore {
  private readonly tiles = new Map<string, ParcelFeature[]>();
  private readonly parcels = new Map<string, ParcelFeature>();

  constructor(private readonly fetchTile: TileFetcher) {}

  has(tile: Tile): boolean {
    return this.tiles.has(tileKey(tile));
  }

  get(pfi: string): ParcelFeature | undefined {
    return this.parcels.get(pfi);
  }

  neighbours(pfi: string, marginDeg: number): PolygonGeometry[] {
    const own = this.parcels.get(pfi);
    if (!own) return [];
    const [w, s, e, n] = geometryBounds(own.geometry);
    const out: PolygonGeometry[] = [];
    for (const [id, f] of this.parcels) {
      if (id === pfi) continue;
      const [fw, fs, fe, fn]: Bounds = geometryBounds(f.geometry);
      if (fe >= w - marginDeg && fw <= e + marginDeg && fn >= s - marginDeg && fs <= n + marginDeg) out.push(f.geometry);
    }
    return out;
  }

  /** Loaded parcels that touch the area. Never fetches. */
  near(bounds: Bounds): LotsNear {
    const [w, s, e, n] = bounds;
    const lots = [...this.parcels.values()].filter((f) => {
      const [fw, fs, fe, fn] = geometryBounds(f.geometry);
      return fe >= w && fw <= e && fn >= s && fs <= n;
    });
    return { lots, complete: tilesForBounds(bounds).every((t) => this.has(t)) };
  }

  collection(): ParcelCollection {
    return { type: 'FeatureCollection', features: [...this.parcels.values()] };
  }

  async ensure(wanted: Tile[], signal: AbortSignal): Promise<EnsureResult> {
    const missing = wanted.filter((t) => !this.has(t));
    const failed: EnsureResult['failed'] = [];
    let loaded = 0;
    const queue = [...missing];
    const worker = async () => {
      for (let tile = queue.shift(); tile; tile = queue.shift()) {
        if (signal.aborted) return;
        try {
          const features = await this.fetchTile(tile, signal);
          if (signal.aborted) return;
          this.tiles.set(tileKey(tile), features);
          for (const f of features) this.parcels.set(f.properties.prop_pfi, f);
          loaded++;
        } catch (error) {
          if (signal.aborted) return;
          failed.push({ tile, error: error instanceof Error ? error : new Error(String(error)) });
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return { loaded, failed };
  }
}
