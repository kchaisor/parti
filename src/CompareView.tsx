import { useEffect, useMemo, useRef, useState } from 'react';
import { AxoView } from './AxoView';
import { Notice, cannotOpen, floorAreaM2, footprintM2, m2, storeysText } from './OptionsView';
import type { PolygonGeometry, Position } from './lib/geo';
import { apartmentStats } from './lib/sketch/apartmentStats';
import { axoOf, boxOf, type Box, type Solid } from './lib/sketch/axo';
import { findBuildingType } from './lib/sketch/buildingTypes';
import { footprintOf } from './lib/sketch/clip';
import { AXIS_FRAME, measureSketch } from './lib/sketch/measure';
import type { SavedBuilding } from './lib/sketch/savedBuilding';
import { standardsSummary } from './lib/sketch/standardChecks';
import type { StreetEdge } from './lib/sketch/streetEdge';
import { apartmentCollection, massParts } from './map/mass';
import { MASS_COLOURS } from './theme';
import { useApartments, type Apartments } from './useApartments';
import type { SavedDesigns } from './useSavedDesigns';
import { builtBlocks, type BuiltBlock } from './useSketch';
import { useStandards } from './useStandards';

export interface Site {
  geometry: PolygonGeometry;
  neighbours: PolygonGeometry[];
  zones: string[] | null;
  frame: StreetEdge | null;
  streetDeg: number | null;
}

const NO_NUMBER = '–';

/** The same solids the map draws: apartments where they are laid out, plain storeys where not. */
export function solidsOf(building: SavedBuilding, blocks: BuiltBlock[], plan: Apartments['plan'] | null): Solid[] {
  const { floorHeightM } = building.suggestions;
  const solid = (f: { geometry: { coordinates: Position[][] }; properties: { base: number; height: number } }, colour: string): Solid => ({ ring: f.geometry.coordinates[0].slice(0, -1), base: f.properties.base, height: f.properties.height, colour });
  if (plan?.kind === 'ok') return apartmentCollection(plan.floors, floorHeightM, Infinity).features.map((f) => solid(f, f.properties.colour));
  const parts = blocks.flatMap((b) => (b.footprint.kind === 'ok' ? [{ rings: b.footprint.rings, storeys: b.storeys }] : []));
  return massParts(parts, floorHeightM).features.map((f) => solid(f, f.properties.tone ? MASS_COLOURS.toneB : MASS_COLOURS.toneA));
}

/** One design's drawing and numbers, worked out the same way as on the map and in the side bar. */
function Design({ building, site, box, name }: { building: SavedBuilding; site: Site; box: Box; name: string }) {
  const { geometry, neighbours, zones, frame, streetDeg } = site;
  const blocks = useMemo(() => builtBlocks(building, geometry), [building, geometry]);
  const measure = useMemo(() => measureSketch(building.ring, true, geometry, frame ?? AXIS_FRAME), [building, geometry, frame]);
  const footprint = useMemo(() => footprintOf(building.ring, geometry, building.suggestions.trim), [building, geometry]);
  const apartments = useApartments(building, blocks, streetDeg);
  const standards = useStandards(building, measure, footprint, blocks, zones, geometry, neighbours);
  const plan = apartments?.plan ?? null;
  const axo = useMemo(() => axoOf(solidsOf(building, blocks, plan), geometry, streetDeg), [building, blocks, plan, geometry, streetDeg]);
  const stats = plan?.kind === 'ok' ? apartmentStats(plan.floors) : null;
  const tallestM = Math.max(...blocks.map((b) => b.storeys)) * building.suggestions.floorHeightM;
  const premises = stats && [stats.shops && `${stats.shops} shops`, stats.townhouses && `${stats.townhouses} townhouses`].filter(Boolean).join(', ');
  const rows: [string, string][] = [
    ['Type', findBuildingType(building.buildingType)?.label ?? NO_NUMBER],
    ['Height', `${storeysText(blocks)}, ${tallestM.toFixed(1)} m`],
    ['Footprint', m2(footprintM2(blocks))],
    ['GFA', m2(floorAreaM2(blocks))],
    ['Apartments', stats ? `${stats.homes}` : NO_NUMBER],
    ['Mix', stats?.mix.filter((r) => r.kind !== 'shop' && r.kind !== 'town2' && r.kind !== 'town3').map((r) => `${r.count} × ${r.label.toLowerCase()}`).join(', ') || NO_NUMBER],
    ['Ground floor', premises || NO_NUMBER],
    ['Net area', stats ? `${m2(stats.netM2)}, ${Math.round(stats.efficiency * 100)}% of gross` : NO_NUMBER],
    ['Lifts and stairs', plan?.kind === 'ok' ? `${plan.lifts} and ${plan.stairs}` : NO_NUMBER],
    ['Housing standards', standards ? standardsSummary(standards.result) : NO_NUMBER],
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
  const columns = useMemo(() => [...(current && showing === null ? [{ id: null, name: 'Now, not saved', building: current }] : []), ...options], [options, current, showing]);
  const box = useMemo(
    () => boxOf(columns.flatMap(({ building }) => (building ? [axoOf(solidsOf(building, builtBlocks(building, site.geometry), null), site.geometry, site.streetDeg)] : []))),
    [columns, site.geometry, site.streetDeg],
  );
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
        {columns.map(({ id, name, building }) => (
          <section key={id ?? 'now'} aria-label={name} data-testid="compare-column" data-showing={id === showing}>
            {id === null ? <strong className="name">{name}</strong> : <NameField name={name} onRename={(to) => designs.rename(id, to)} />}
            {building ? <Design building={building} site={site} box={box} name={name} /> : <p className="error">{cannotOpen}</p>}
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
                    disabled={!building || id === showing}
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
