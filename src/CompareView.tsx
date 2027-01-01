import { useEffect, useMemo, useRef, useState } from 'react';
import { AxoView } from './AxoView';
import { gfaOf } from './BuildingsView';
import { Notice, cannotOpen, m2, storeysText } from './OptionsView';
import type { PolygonGeometry, Position } from './lib/geo';
import type { Ground } from './lib/ground';
import type { Tree } from './lib/site';
import { buriedTrees, groundFigures } from './lib/sketch/landscape';
import { CORE_RISE_M, HOME_SIZES } from './lib/sketch/apartmentRules';
import { apartmentStats } from './lib/sketch/apartmentStats';
import { axoOf, boxOf, type Box, type Slope, type Solid, type Standing } from './lib/sketch/axo';
import { findBuildingType } from './lib/sketch/buildingTypes';
import { heightsOf, topOf } from './lib/sketch/floors';
import { blockFooting, footingsOf } from './lib/sketch/levels';
import { isNotch } from './lib/sketch/openings';
import { buildingName } from './lib/sketch/panelCopy';
import { comingThrough, partsIn } from './lib/sketch/roofCuts';
import type { RoofPoint } from './lib/sketch/roofs';
import { parcelAreaM2, standardsSummary } from './lib/sketch/standardChecks';
import { buildingsOf, type Building, type SavedDesign, type SketchState } from './lib/sketch/state';
import type { Tier } from './lib/sketch/stepBacks';
import type { ParcelEdge } from './lib/sketch/streetEdge';
import { apartmentCollection, massParts, roofCollection } from './map/mass';
import { BASE_COLOUR, MASS_COLOURS, PLAN_COLOURS, ROOF_COLOUR } from './theme';
import type { SavedDesigns } from './useSavedDesigns';
import { builtBlocks, builtTiers, reachM, useOthers, type BuiltBlock, type BuiltTier, type OtherOnSite } from './useOthers';
import { openLotOf } from './useGrounds';
import { checkEach } from './useStandards';
import { asLotBuilding } from './lotBuildings';
import { sharedText } from './ParkingSpaceView';
import { parkingFor, parkingText, sharedSpaceFor, usesOf, type ParkingCategory } from './lib/sketch/parkingSpace';

export interface Site {
  geometry: PolygonGeometry;
  edges: ParcelEdge[];
  zones: string[] | null;
  streetDeg: number | null;
  ground: Ground | null;
  parkingCategory: ParkingCategory | null;
  /** Mapped trees on the lot. */
  trees: Tree[];
}

const NO_NUMBER = '–';

/** A building or a block of it, moved up to its own ground floor, on a base that runs down to the ground. */
function onGround({ ring, solids, roof }: Standing, building: Building, tiers: BuiltTier[], ground: Ground): Standing {
  const footing = blockFooting(ground, building, tiers[0]?.path);
  const [upM, lowM] = [footing.floorM - ground.datumM, footing.lowM - ground.datumM];
  const lift = (s: Slope): Slope => ({ ...s, points: s.points.map((p) => ({ at: p.at, z: p.z + upM })) });
  const base = tiers.flatMap((t) => (t.from === 1 && t.footprint.kind === 'ok' ? t.footprint.rings : [])).map((r): Solid => ({ ring: r, base: lowM, height: upM, colour: BASE_COLOUR }));
  return {
    ring,
    solids: [...base, ...solids.map((s) => ({ ...s, base: s.base + upM, height: s.height + upM }))],
    ...(roof ? { roof: { slopes: roof.slopes.map(lift), through: roof.through.map((c) => ({ ...c, slopes: c.slopes.map(lift) })) } } : {}),
  };
}

/**
 * The same solids the map draws: apartments where they are laid out, plain storeys where not. Under a sloped roof each block
 * stands on its own, because the roof can hide what is behind it. So does each block of a building that steps down a slope.
 */
function standing(building: Building, ground: Ground | null, blocks: BuiltBlock[], tiers: BuiltTier[], floors: OtherOnSite['floors'], heads: OtherOnSite['heads'] = []): Standing[] {
  const placed = (s: Standing, own: BuiltTier[]) => (ground ? onGround(s, building, own, ground) : s);
  const heights = heightsOf(building);
  const solid = (f: { geometry: { coordinates: Position[][] }; properties: { base: number; height: number } }, colour: string): Solid => ({ ring: f.geometry.coordinates[0].slice(0, -1), base: f.properties.base, height: f.properties.height, colour });
  const parts = tiers.flatMap((t) => (t.footprint.kind === 'ok' ? [{ rings: t.footprint.rings, path: t.path, storeys: t.storeys, from: t.from, roof: t.roof }] : []));
  // Drawn before the floors above, so a taller block beside a roof still stands in front of it.
  const under = (s: Solid): Solid => (s.colour === ROOF_COLOUR ? { ...s, base: s.base - 0.02, height: s.base } : s);
  const sloped = tiers.filter((t) => t.roof);
  const beneath = (h: Tier) => sloped.find((t) => t.path === h.path && t.storeys === h.from - 1);
  const roofs = roofCollection(parts, heights, heads).features.map((f) => under(solid(f, f.properties.colour)));
  const rooms = floors ? apartmentCollection(floors, heights, Infinity).features.map((f) => solid(f, f.properties.colour)) : massParts(parts, heights).features.map((f) => solid(f, f.properties.tone ? MASS_COLOURS.toneB : MASS_COLOURS.toneA));
  const solids = [...roofs, ...rooms];
  if (!sloped.length && !(ground && building.stepped)) return [placed({ ring: building.ring, solids }, tiers)];
  return blocks.map((block): Standing => {
    const ownTiers = tiers.filter((t) => t.path === block.path);
    const top = sloped.find((t) => t.path === block.path);
    const own = solids.flatMap((s) => partsIn(s.ring, block.ring).map((ring) => ({ ...s, ring })));
    if (!top?.roof) return placed({ ring: block.ring, solids: own }, ownTiers);
    const { roof, storeys } = top;
    const from = topOf(heights, storeys);
    const slope = (colour: string) => (points: RoofPoint[]) => ({ points: points.map((p) => ({ at: p.at, z: from + p.up })), colour });
    const through = heads.filter((h) => beneath(h) === top).map((h) => {
      const { lids, walls } = comingThrough(roof, h.ring, topOf(heights, h.storeys) - from);
      return { ring: h.ring, slopes: [...lids, ...walls].map(slope(PLAN_COLOURS.core[0])) };
    });
    return placed({ ring: block.ring, solids: own, roof: { slopes: [...roof.faces.map(slope(ROOF_COLOUR)), ...roof.walls.map(slope(MASS_COLOURS.toneA))], through } }, ownTiers);
  });
}

/** A design without its apartments, which is quicker to work out. It leaves out the stairs and lifts above the roof. */
export const plainAxo = (design: SavedDesign | null, geometry: PolygonGeometry, streetDeg: number | null, ground: Ground | null = null) =>
  axoOf(design ? buildingsOf(design).flatMap((b) => standing(b, ground, builtBlocks(b, geometry), builtTiers(b, geometry), null)) : [], geometry, streetDeg, ground);

/** Every building worked out as the ones beside the active one are, by asking for the lot with none active. */
function useAll(design: SavedDesign, { geometry, streetDeg }: Site): OtherOnSite[] {
  const lot = useMemo((): SketchState => ({ kind: 'idle', buildingType: design.buildingType, mode: design.mode, others: buildingsOf(design) }), [design]);
  return useOthers(lot, geometry, streetDeg);
}

function standardsText(all: OtherOnSite[], { zones, geometry, edges, ground }: Site): string {
  const lines = [...checkEach(all, null, zones, geometry, edges, ground)].map(([index, result]) => [index, standardsSummary(result)] as const);
  if (!lines.length) return NO_NUMBER;
  if (lines.every(([, text]) => text === lines[0][1])) return lines[0][1];
  return lines.map(([index, text]) => `${buildingName(index)}: ${text}`).join(' ');
}

/** The levels of the ground floors, highest and lowest, and how many there are. */
function floorsText(all: OtherOnSite[], ground: Ground): string {
  const levels = [...new Set(all.flatMap((o) => footingsOf(ground, o.building)).map((f) => f.floorM.toFixed(1)))].sort((a, b) => Number(a) - Number(b));
  return levels.length > 1 ? `${levels[0]} to ${levels[levels.length - 1]} m above sea level, on ${levels.length} levels` : `${levels[0]} m above sea level`;
}

const counted = (n: number, word: string) => (n ? [`${n} ${word}${n === 1 ? '' : 's'}`] : []);

function openingsText(all: OtherOnSite[]): string {
  const openings = all.flatMap((o) => o.building.openings ?? []);
  const notches = openings.filter(isNotch).length;
  return [...counted(openings.length - notches, 'courtyard'), ...(notches === 1 ? ['1 notch'] : notches ? [`${notches} notches`] : [])].join(', ');
}

function landscapeText(design: SavedDesign, { geometry, trees }: Site): string {
  const { grounds } = design;
  if (!grounds) return 'None';
  const lot = openLotOf(buildingsOf(design), geometry, trees);
  const { canopyM2, lotM2 } = groundFigures(lot, grounds);
  const planted = (grounds.trees?.length ?? 0) - buriedTrees(grounds.trees ?? [], lot).length;
  return `${planted} new ${planted === 1 ? 'tree' : 'trees'}, canopy over ${Math.floor((canopyM2 / lotM2) * 100 + 1e-6)}% of the lot`;
}

/** One design's drawing and numbers, for every building on the lot. */
function Design({ design, site, box, name }: { design: SavedDesign; site: Site; box: Box; name: string }) {
  const { geometry, streetDeg, ground } = site;
  const all = useAll(design, site);
  const axo = useMemo(() => axoOf(all.flatMap((o) => standing(o.building, ground, o.blocks, o.tiers, o.floors, o.heads)), geometry, streetDeg, ground), [all, geometry, streetDeg, ground]);
  const standards = useMemo(() => standardsText(all, site), [all, site.zones, site.geometry, site.edges, site.ground]);
  const landscaping = useMemo(() => landscapeText(design, site), [design, site.geometry, site.trees]);
  const planned = all.flatMap((o) => (o.floors ? [o.floors] : []));
  const stats = planned.length ? apartmentStats(planned.flat()) : null;
  const tallestM = Math.max(...all.map((o) => reachM(o.tiers, heightsOf(o.building))));
  const types = [...new Set(all.map((o) => findBuildingType(o.building.buildingType)?.label ?? NO_NUMBER))].join(', ');
  const premises = stats && [...counted(stats.shops, 'shop'), ...counted(stats.offices, 'office'), ...counted(stats.townhouses, 'townhouse')].join(', ');
  const mix = stats?.mix.filter((r) => HOME_SIZES.some((h) => h.kind === r.kind)).map((r) => `${r.count} × ${r.label.toLowerCase()}`);
  // Lifts and stairs run down to the ground, so the lowest floor has them all.
  const cores = planned.flatMap((floors) => floors.find((f) => f.from === 1)?.cores ?? []);
  const lot = all.map(asLotBuilding);
  const uses = lot.some((b) => b.kind === 'apartments') ? usesOf(lot) : null;
  const rows: [string, string][] = [
    ['Type', `${all.length > 1 ? `${all.length} buildings: ` : ''}${types}`],
    ['Height', `${storeysText(all.flatMap((o) => o.blocks))}, ${tallestM.toFixed(1)} m`],
    ...(ground ? [['Ground floor', floorsText(all, ground)] as [string, string]] : []),
    ['Footprint', m2(all.reduce((sum, o) => sum + o.footprintM2, 0))],
    ['Openings', openingsText(all) || 'None'],
    ['Landscaping', landscaping],
    ['GFA', m2(all.reduce((sum, o) => sum + gfaOf(o.tiers), 0))],
    ['Apartments', stats ? `${stats.homes}` : NO_NUMBER],
    ['Mix', mix?.join(', ') || NO_NUMBER],
    ['Other uses', premises || NO_NUMBER],
    ['Net area', stats ? `${m2(stats.netM2)}, ${Math.round(stats.efficiency * 100)}% of gross` : NO_NUMBER],
    ['Air from 2 sides', stats?.homes ? `${Math.floor(stats.crossVentilated * 100 + 1e-6)}% of apartments` : NO_NUMBER],
    ['Lifts and stairs', stats ? `${cores.reduce((n, c) => n + c.lifts.length, 0)} and ${cores.length}` : NO_NUMBER],
    ['Car parking', uses ? (site.parkingCategory ? `${parkingText(parkingFor(uses, site.parkingCategory))} (category ${site.parkingCategory})` : 'Pick the parking category in the side bar') : NO_NUMBER],
    ['Shared open space', uses ? sharedText(sharedSpaceFor(uses.homes, lot, site.zones, parcelAreaM2(geometry))) : NO_NUMBER],
    ['Housing standards', standards],
  ];
  return (
    <>
      <AxoView axo={axo} box={box} label={`${name}, drawn on the lot`} />
      <dl>
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function NameField({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const done = () => {
    if (draft.trim() && draft.trim() !== name) onRename(draft);
    else setDraft(name);
  };
  return <input type="text" aria-label="Option name" data-testid="option-name" value={draft} maxLength={40} onChange={(e) => setDraft(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

/** The lot's options side by side, from one angle and at one scale. */
export function CompareView({ designs, site, onClose }: { designs: SavedDesigns; site: Site; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  const { options, current, showing } = designs;
  const columns = useMemo(() => [...(current && showing === null ? [{ id: null, name: 'Now, not saved', design: current }] : []), ...options], [options, current, showing]);
  const box = useMemo((): Box => {
    const [x0, y0, x1, y1] = boxOf(columns.flatMap(({ design }) => (design ? [plainAxo(design, site.geometry, site.streetDeg, site.ground)] : [])));
    // Room for the stairs and lifts above the roof.
    return [x0, y0 - CORE_RISE_M, x1, y1];
  }, [columns, site.geometry, site.streetDeg, site.ground]);
  return (
    // Keys pressed in here must not reach the drawing underneath.
    <dialog ref={ref} className="compare" aria-label="Compare options" data-testid="compare-view" onClose={onClose} onKeyDown={(e) => e.stopPropagation()}>
      <div className="compare-head">
        <h2>Compare options</h2>
        <button type="button" data-testid="compare-close" onClick={onClose}>
          Close
        </button>
      </div>
      <Notice designs={designs} />
      <div className="compare-columns">
        {columns.map(({ id, name, design }) => (
          <section key={id ?? 'now'} aria-label={name} data-testid="compare-column" data-showing={id === showing}>
            {id === null ? <strong className="name">{name}</strong> : <NameField name={name} onRename={(to) => designs.rename(id, to)} />}
            {design ? <Design design={design} site={site} box={box} name={name} /> : <p className="error">{cannotOpen}</p>}
            <div className="row">
              {id === null ? (
                <button type="button" data-testid="compare-save" onClick={designs.saveNew}>
                  Save as an option
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="compare-open"
                    disabled={!design || id === showing}
                    onClick={() => {
                      designs.open(id);
                      onClose();
                    }}
                  >
                    {id === showing ? 'On the map' : 'Open'}
                  </button>
                  <button type="button" data-testid="compare-delete" aria-label={`Delete ${name}`} onClick={() => designs.remove(id)}>
                    Delete
                  </button>
                </>
              )}
            </div>
          </section>
        ))}
      </div>
      <p className="muted">Drawn at the same scale and from the same side. The numbers are guides, worked out the same way as in the side bar.</p>
    </dialog>
  );
}
