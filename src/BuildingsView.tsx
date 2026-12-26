import { useEffect, useMemo, useState, type Dispatch } from 'react';
import type { PolygonGeometry } from './lib/geo';
import { apartmentStats } from './lib/sketch/apartmentStats';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { Footprint } from './lib/sketch/clip';
import type { DesignAction } from './lib/sketch/design';
import { gfaM2, parseNumber } from './lib/sketch/mass';
import { buildingName, storeyRange } from './lib/sketch/panelCopy';
import { copyShift, evenShifts, gapShift, moverOf, nearestGap } from './lib/sketch/placing';
import { floorsOf } from './lib/sketch/stepBacks';
import { buildingsOf, othersOf, slotOf, type SketchState } from './lib/sketch/state';
import type { Apartments } from './useApartments';
import type { BuiltBlock, BuiltTier, OtherOnSite } from './useOthers';

interface Props {
  state: SketchState;
  blocks: BuiltBlock[] | null;
  tiers: BuiltTier[] | null;
  footprint: Footprint | null;
  others: OtherOnSite[];
  apartments: Apartments | null;
  /** Places of the other buildings that miss a housing standard. */
  misses: ReadonlySet<number>;
  parcel: PolygonGeometry | null;
  dispatch: Dispatch<DesignAction>;
}

const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;
export const gfaOf = (tiers: BuiltTier[]) => tiers.reduce((sum, t) => sum + (t.footprint.kind === 'ok' ? gfaM2(t.footprint.areaM2, floorsOf(t)) : 0), 0);

/** Moves the building once the number is entered, not on every key: 1 on the way to 12 would send it across the lot. */
function GapField({ to, gapM, onSet }: { to: string; gapM: number; onSet: (m: number) => boolean }) {
  const [draft, setDraft] = useState(gapM.toFixed(1));
  useEffect(() => setDraft(gapM.toFixed(1)), [gapM]);
  const [short, setShort] = useState(false);
  const n = parseNumber(draft);
  const ok = Number.isFinite(n) && n >= 0;
  const enter = () => {
    if (ok && draft !== gapM.toFixed(1)) setShort(!onSet(n));
    setDraft(gapM.toFixed(1));
  };
  return (
    <label className="field">
      <span>Gap to {to} (m)</span>
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step="0.5"
        data-testid="gap"
        value={draft}
        aria-invalid={!ok}
        onChange={(e) => {
          setDraft(e.target.value);
          setShort(false);
        }}
        onBlur={enter}
        onKeyDown={(e) => {
          if (e.key === 'Enter') enter();
        }}
      />
      {short && <span className="error" role="status">That is as far as the lot allows.</span>}
    </label>
  );
}

/** The buildings on the lot: pick one, copy it, add another, and set the space between them. */
export function BuildingsView({ state, blocks, tiers, footprint, others, apartments, misses, parcel, dispatch }: Props) {
  const resting = state.kind === 'closed' && !state.pull && !state.drag;
  const ring = resting ? state.ring : null;
  const around = useMemo(() => others.map((o) => o.building.ring), [others]);
  const copy = useMemo(() => ring && copyShift(ring, parcel, around), [ring, parcel, around]);
  const even = useMemo(() => (ring ? evenShifts(buildingsOf(state).map((b) => b.ring), parcel) : null), [ring, around, parcel]);
  const near = useMemo(() => (state.kind === 'closed' ? nearestGap(state.ring, around) : null), [state, around]);
  if (state.kind !== 'closed' && !othersOf(state).length) return null;

  const slot = slotOf(state);
  const all = [
    ...others.map((o) => ({ index: o.index, type: o.building.buildingType, blocks: o.blocks, tiers: o.tiers, footprintM2: o.footprintM2, floors: o.floors })),
    ...(state.kind === 'closed' && slot !== null && blocks && tiers
      ? [{ index: slot, type: state.buildingType, blocks, tiers, footprintM2: footprint?.kind === 'ok' ? footprint.areaM2 : 0, floors: apartments?.plan.kind === 'ok' ? apartments.plan.floors : null }]
      : []),
  ].sort((a, b) => a.index - b.index);
  const many = all.length > 1 || state.kind !== 'closed';
  const homes = all.reduce((sum, b) => sum + (b.floors ? apartmentStats(b.floors).homes : 0), 0);
  // While a building is dragged or pulled its own homes are not worked out, so the total would be short.
  const homesKnown = homes > 0 && (state.kind !== 'closed' || resting);
  const nearIndex = near && others[near.index].index;
  /** False when there was no room to go the whole way. */
  const setGap = (m: number): boolean => {
    const shift = ring && gapShift(ring, m, parcel, around);
    if (!ring || !shift) return false;
    dispatch({ type: 'shiftBuildings', shifts: all.map((b) => (b.index === slot ? shift : [0, 0])) });
    const moved = ring.map(moverOf({ shift, turnDeg: 0, about: ring[0] }));
    return Math.abs((nearestGap(moved, around)?.m ?? m) - m) < 0.05;
  };
  return (
    <div className="site" data-testid="buildings">
      {many && (
        <>
          <h3>Buildings on this lot</h3>
          <div className="blocks" role="group" aria-label="Buildings">
            {all.map((b) => {
              const range = storeyRange(b.blocks.map((k) => k.storeys));
              return (
                <button key={b.index} type="button" aria-pressed={b.index === slot} onClick={() => b.index !== slot && dispatch({ type: 'selectBuilding', index: b.index })}>
                  <span>
                    {buildingName(b.index)}
                    <small>
                      {findBuildingType(b.type)?.label}
                      {misses.has(b.index) && <em> · misses a standard</em>}
                    </small>
                  </span>
                  <span>
                    {range} {range === '1' ? 'storey' : 'storeys'} · {m2(b.footprintM2)}
                  </span>
                </button>
              );
            })}
          </div>
          <dl className="totals" data-testid="site-totals">
            <div>
              <dt>Footprint</dt>
              <dd>{m2(all.reduce((sum, b) => sum + b.footprintM2, 0))}</dd>
            </div>
            <div>
              <dt>GFA</dt>
              <dd data-testid="site-gfa">{m2(all.reduce((sum, b) => sum + gfaOf(b.tiers), 0))}</dd>
            </div>
            {homesKnown && (
              <div>
                <dt>Apartments</dt>
                <dd data-testid="site-homes">{homes}</dd>
              </div>
            )}
          </dl>
          {state.kind !== 'closed' && <p className="muted">Draw the next building, or tap one above to go back to it.</p>}
          {near && nearIndex !== null && near.m > 0 && <GapField key={`${slot}-${nearIndex}`} to={buildingName(nearIndex)} gapM={near.m} onSet={setGap} />}
          {near && nearIndex !== null && near.m === 0 && (
            <p className="error" role="status" data-testid="overlap">
              This overlaps {buildingName(nearIndex)}, so areas are counted twice. Move one of them.
            </p>
          )}
        </>
      )}
      {state.kind === 'closed' && (
        <div className="row">
          <button type="button" data-testid="copy" disabled={!copy} onClick={() => copy && dispatch({ type: 'copyBuilding', shift: copy })}>
            Copy
          </button>
          <button type="button" data-testid="add-building" onClick={() => dispatch({ type: 'addBuilding' })}>
            Draw another
          </button>
          {many && (
            <button type="button" data-testid="remove-building" onClick={() => dispatch({ type: 'removeBuilding' })}>
              Remove
            </button>
          )}
        </div>
      )}
      {even && (
        <button type="button" data-testid="space-evenly" onClick={() => dispatch({ type: 'shiftBuildings', shifts: even })}>
          Space evenly
        </button>
      )}
      {resting && !copy && <p className="muted">No room on the lot for a copy of this building.</p>}
    </div>
  );
}
