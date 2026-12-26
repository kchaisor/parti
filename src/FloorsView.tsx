import { useState, type Dispatch } from 'react';
import { NumberField } from './NumberField';
import type { FloorUse } from './lib/sketch/apartmentRules';
import { isSplit } from './lib/sketch/blocks';
import { findBuildingType } from './lib/sketch/buildingTypes';
import { compass } from './lib/sketch/entrances';
import { floorHeight, guessesTallGround, heightsOf, useAt } from './lib/sketch/floors';
import { validFloorHeight } from './lib/sketch/mass';
import { blockName } from './lib/sketch/panelCopy';
import type { Closed, SketchAction } from './lib/sketch/state';
import { MAX_STEP_M, MIN_STEP_M, levelsOf, validStep, type StepBack } from './lib/sketch/stepBacks';
import { HOME_COLOURS, PREMISES_COLOURS } from './theme';
import type { Apartments } from './useApartments';
import type { BuiltBlock, BuiltTier } from './useOthers';

/** Guess. */
const DEFAULT_STEP_M = 3;
/** Each metre of step-back narrows a floor's row by this much on either side, up to a limit. */
const INSET_PER_M = 1.5;
const MAX_INSET = 22;

const USE_LABEL: Record<FloorUse, string> = { apartments: 'Apartments', shops: 'Shops', offices: 'Offices', townhouses: 'Townhouses' };
const USE_COLOUR: Record<FloorUse, string> = { apartments: HOME_COLOURS.two[0], shops: PREMISES_COLOURS.shop[0], offices: PREMISES_COLOURS.office[0], townhouses: PREMISES_COLOURS.town2[0] };

const floorName = (n: number) => (n === 1 ? 'Ground floor' : `Floor ${n}`);

interface Props {
  state: Closed;
  blocks: BuiltBlock[] | null;
  tiers: BuiltTier[] | null;
  streetDeg: number | null;
  apartments: Apartments | null;
  dispatch: Dispatch<SketchAction>;
}

type Side = 'all' | 'street' | 'rear' | 'other';
const SIDE_LABEL = { all: 'All sides', street: 'Street side', rear: 'Rear' } as const;
const turned = (deg: number) => (deg + 180) % 360;
function sideOf(step: StepBack, streetDeg: number | null): Side {
  if (step.facingDeg === undefined) return 'all';
  if (streetDeg === null) return 'other';
  const same = (deg: number) => Math.abs(((step.facingDeg! - deg + 540) % 360) - 180) < 1;
  return same(streetDeg) ? 'street' : same(turned(streetDeg)) ? 'rear' : 'other';
}

/** The building floor by floor: what each is for, how high it is, and where the ones above step back. */
export function FloorsView({ state, blocks, tiers, streetDeg, apartments, dispatch }: Props) {
  const [picked, setPicked] = useState(1);
  const tallest = Math.max(1, ...(tiers ?? []).map((t) => t.storeys));
  const floor = Math.min(picked, tallest);
  const heights = heightsOf(state);
  const steps = state.steps ?? [];
  const hasUses = findBuildingType(state.buildingType)?.kind === 'apartments';
  const paths = (blocks ?? []).filter((b) => isSplit(state.split) && b.storeys >= floor).map((b) => b.path);
  const chosen = (blocks ?? []).findIndex((b) => b.path === state.selectedBlock);
  const block = chosen >= 0 ? state.selectedBlock : undefined;

  const usesOn = (n: number): FloorUse[] => {
    const townhouses = !apartments?.useProblem && useAt(state.uses, 1) === 'townhouses' && n <= 2;
    if (townhouses) return ['townhouses'];
    const on = (blocks ?? []).filter((b) => b.storeys >= n).map((b) => useAt(state.uses, n, b.path));
    return [...new Set(on)].map((u) => (u === 'townhouses' ? 'apartments' : u));
  };
  const seen = !!apartments && !apartments.roof && apartments.floor === floor;
  const insetOn = (n: number) => Math.min(MAX_INSET, steps.filter((s) => s.from <= n).reduce((sum, s) => sum + s.depthM, 0) * INSET_PER_M);

  return (
    <div className="floors suggest" data-testid="floors">
      <h3>Floors</h3>
      <ul className="stack">
        {Array.from({ length: tallest }, (_, i) => tallest - i).map((n) => (
          <li key={n} style={{ padding: `0 ${insetOn(n)}%` }}>
            <button type="button" aria-pressed={n === floor} data-testid={`floor-${n}`} onClick={() => setPicked(n)}>
              {hasUses && (
                <span className="swatches" aria-hidden="true">
                  {usesOn(n).map((u) => (
                    <span key={u} className="swatch" style={{ background: USE_COLOUR[u] }} />
                  ))}
                </span>
              )}
              <span className="what">
                {n === 1 ? 'Ground' : n}
                {hasUses && ` · ${usesOn(n).map((u) => USE_LABEL[u]).join(', ')}`}
              </span>
              <span>{floorHeight(heights, n).toFixed(1)} m</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="floor-edit" data-testid="floor-edit" key={floor}>
        <strong>{floorName(floor)}</strong>
        {hasUses && <Uses state={state} floor={floor} block={block} blockIndex={chosen} canSplit={paths.length > 1} apartments={apartments} dispatch={dispatch} />}
        <Height state={state} floor={floor} dispatch={dispatch} />
        {floor > 1 && <Step state={state} floor={floor} tallest={tallest} streetDeg={streetDeg} dispatch={dispatch} />}
        {apartments?.shown && apartments.plan.kind === 'ok' && (
          <button type="button" data-testid="see-floor" disabled={seen && floor === tallest && apartments.arranging} onClick={() => apartments.setFloor(seen ? Infinity : floor)}>
            {seen ? 'Put the roof back' : `See the plan of ${floor === 1 ? 'the ground floor' : `floor ${floor}`}`}
          </button>
        )}
      </div>
    </div>
  );
}

interface EditProps {
  state: Closed;
  floor: number;
  dispatch: Dispatch<SketchAction>;
}

function Uses({ state, floor, block, blockIndex, canSplit, apartments, dispatch }: EditProps & { block: string | undefined; blockIndex: number; canSplit: boolean; apartments: Apartments | null }) {
  const townhouses = useAt(state.uses, 1) === 'townhouses';
  if (floor === 2 && townhouses && !apartments?.useProblem) return <p className="muted">The upper floor of the townhouses. Change it on the ground floor.</p>;
  const now = useAt(state.uses, floor, block);
  const parts = new Set((state.uses ?? []).filter((u) => u.floor === floor).map((u) => u.use));
  // With no block picked, a floor that differs from block to block has no one answer.
  const mixed = block === undefined && (state.uses ?? []).some((u) => u.floor === floor && u.block) && parts.size > 0;
  const uses: FloorUse[] = floor === 1 ? ['apartments', 'shops', 'offices', 'townhouses'] : ['apartments', 'offices'];
  return (
    <fieldset data-testid="floor-use">
      <legend>Use{block !== undefined ? ` of ${blockName(blockIndex)}` : ''}</legend>
      <div className="choices">
        {uses.map((use) => (
          <label key={use}>
            <input type="radio" name="floor-use" checked={!mixed && now === use} onChange={() => dispatch({ type: 'setUse', floor, use, ...(block ? { block } : {}) })} />
            {USE_LABEL[use]}
          </label>
        ))}
      </div>
      {mixed && <p className="muted">Different in each block. Choosing here changes the whole floor.</p>}
      {canSplit && block === undefined && !mixed && <p className="muted">The whole floor. Tap a block to change just that part.</p>}
      {!canSplit && blockIndex < 0 && !state.split && <p className="muted">The whole floor. Split the building to use part of it differently.</p>}
      {floor === 1 && apartments?.useProblem && <p className="error">{apartments.useProblem} Apartments are shown for now.</p>}
    </fieldset>
  );
}

function Height({ state, floor, dispatch }: EditProps) {
  const own = state.suggestions.ownHeights?.[floor];
  const guess = floor === 1 && guessesTallGround(state);
  return (
    <>
      <NumberField
        label="Height (m)"
        testId="own-height"
        value={floorHeight(heightsOf(state), floor)}
        valid={validFloorHeight}
        step="0.1"
        hint="A number above 0."
        sourceHint={own !== undefined ? 'your value' : guess ? 'guess for shops, edit me' : 'same as the rest'}
        onValid={(value) => dispatch({ type: 'setOwnHeight', floor, value })}
        decimals={1}
      />
      {own !== undefined && (
        <button type="button" data-testid="usual-height" onClick={() => dispatch({ type: 'setOwnHeight', floor, value: null })}>
          Back to the usual height
        </button>
      )}
    </>
  );
}

function Step({ state, floor, tallest, streetDeg, dispatch }: EditProps & { tallest: number; streetDeg: number | null }) {
  const steps = state.steps ?? [];
  const step = steps.find((s) => s.from === floor);
  const tooDeep = !!step && levelsOf(state.ring, steps, tallest).tooDeep.some((s) => s.from === floor);
  const set = (next: StepBack | null) => dispatch({ type: 'setSteps', steps: [...steps.filter((s) => s.from !== floor), ...(next ? [next] : [])].sort((a, b) => a.from - b.from) });
  const side = step && sideOf(step, streetDeg);
  const choose = (to: Exclude<Side, 'other'>) => {
    const facing = to === 'all' || streetDeg === null ? {} : { facingDeg: to === 'street' ? streetDeg : turned(streetDeg) };
    set({ from: floor, depthM: step?.depthM ?? DEFAULT_STEP_M, ...facing });
  };
  return (
    <>
      <fieldset data-testid="step-back">
        <legend>Step back from {floor === tallest ? 'this floor' : 'this floor up'}</legend>
        <div className="choices">
          <label>
            <input type="radio" name="step-back" checked={!step} onChange={() => set(null)} />
            None
          </label>
          {(streetDeg === null ? (['all'] as const) : (['all', 'street', 'rear'] as const)).map((s) => (
            <label key={s}>
              <input type="radio" name="step-back" checked={side === s} onChange={() => choose(s)} />
              {SIDE_LABEL[s]}
            </label>
          ))}
        </div>
      </fieldset>
      {side === 'other' && <p className="muted">Set for walls facing {compass(step!.facingDeg!).toLowerCase()}.</p>}
      {step && (
        <NumberField
          label="Step in (m)"
          testId="step-depth"
          value={step.depthM}
          valid={validStep}
          step="0.5"
          hint={`From ${MIN_STEP_M} to ${MAX_STEP_M}.`}
          sourceHint={step.depthM === DEFAULT_STEP_M ? 'guess, edit me' : 'your value'}
          onValid={(depthM) => set({ ...step, depthM })}
          decimals={1}
        />
      )}
      {tooDeep && <p className="error">The building is too narrow to step back this far, so this step is left out.</p>}
    </>
  );
}
