import type { Dispatch, ReactNode } from 'react';
import type { Footprint } from './lib/sketch/clip';
import { gfaM2, validFloorHeight, validStoreys } from './lib/sketch/mass';
import { BUILDING_TYPES, findBuildingType } from './lib/sketch/buildingTypes';
import { formatEdgeM } from './lib/sketch/edgeLabels';
import { isSplit } from './lib/sketch/blocks';
import { heightsOf, topOf } from './lib/sketch/floors';
import { floorsOf } from './lib/sketch/stepBacks';
import { FloorsView } from './FloorsView';
import { NumberField } from './NumberField';
import { STAIR_WING } from './lib/sketch/apartmentRules';
import { LINE_CROSSES, MAX_LINE_WIDTH_M, MIN_LINE_WIDTH_M, validLineWidth } from './lib/sketch/bandLine';
import { lineOutline, lineWidthOf, placesPoints, slotOf } from './lib/sketch/state';
import { reachM, type BuiltBlock, type BuiltTier } from './useOthers';
import { formStatus } from './lib/sketch/formInk';
import type { Measure } from './lib/sketch/measure';
import type { StandardsReport } from './useStandards';
import { ApartmentsView } from './ApartmentsView';
import type { Apartments } from './useApartments';
import { OpeningsView } from './OpeningsView';
import { RoofView } from './RoofView';
import { StandardsView } from './StandardsView';
import { MEASURE_BASIS_COPY, blockName, dimsView, notesCollapsed, outsideMessage, snapNote } from './lib/sketch/panelCopy';
import type { StreetEdge } from './lib/sketch/streetEdge';
import type { Closed, DrawMode, SketchAction, SketchState } from './lib/sketch/state';

interface Props {
  state: SketchState;
  dispatch: Dispatch<SketchAction>;
  measure: Measure | null;
  footprint: Footprint | null;
  blocks?: BuiltBlock[] | null;
  tiers?: BuiltTier[] | null;
  /** The way the street boundary faces, in degrees from north. */
  streetDeg?: number | null;
  apartments?: Apartments | null;
  standards: StandardsReport | null;
  /** The list of buildings on the lot. */
  site?: ReactNode;
  /** Parking and shared space for the whole lot. */
  needs?: ReactNode;
  frame: StreetEdge | null;
  notesOpen: boolean;
  onToggleNotes: () => void;
  /** null until a Pencil has been used. */
  penOnly?: boolean | null;
  onPenOnly?: (on: boolean) => void;
}

const MODES: { id: DrawMode; label: string }[] = [
  { id: 'polyline', label: 'Polyline' },
  { id: 'line', label: 'Line' },
  { id: 'freehand', label: 'Freehand' },
  { id: 'form', label: '3D sketch' },
];

const m1 = (v: number) => `${v.toFixed(1)} m`;
const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;

const MODE_LABEL: Record<DrawMode, string> = { polyline: 'polyline', line: 'line', freehand: 'freehand', form: '3D sketch' };

const MODE_HELP: Record<DrawMode, string> = {
  polyline: 'Tap or click corners on the lot. Tap the first point or press Close outline to make the building. Esc cancels.',
  line: 'Tap or click along the middle of the building. It is drawn to the width you set, square to the lot. Tap the last point again, or press Build, to finish. Esc cancels.',
  freehand: 'Draw a rough loop around the building. It appears in 3D when you lift.',
  form: 'Draw the building as you would on paper: roof, upright edges, then the walls at the ground. Set the angle first, because the view holds still while you sketch.',
};

export function SketchPanel({ state, dispatch, measure, footprint, blocks = null, tiers = null, streetDeg = null, apartments = null, standards, site = null, needs = null, frame, notesOpen, onToggleNotes, penOnly = null, onPenOnly }: Props) {
  if (state.kind === 'none') return null;
  const type = state.kind === 'needType' ? undefined : findBuildingType(state.buildingType);

  return (
    <section className="sketch" aria-label="Sketch">
      {site}
      {state.kind === 'needType' && (
        <fieldset>
          <legend className="muted">Building type: required before you can draw.</legend>
          {BUILDING_TYPES.map((t) => (
            <label key={t.id}>
              <input type="radio" name="building-type" onChange={() => dispatch({ type: 'chooseType', id: t.id })} /> {t.label}
            </label>
          ))}
        </fieldset>
      )}
      {state.kind !== 'needType' && state.changingType && (
        <fieldset data-testid="type-picker">
          <legend className="muted">Building type: choose one. Your outline stays.</legend>
          {BUILDING_TYPES.map((t) => (
            <label key={t.id}>
              <input
                type="radio"
                name="building-type"
                defaultChecked={t.id === state.buildingType}
                onClick={() => dispatch({ type: 'chooseType', id: t.id })}
              />{' '}
              {t.label}
            </label>
          ))}
        </fieldset>
      )}
      {state.kind !== 'needType' && !state.changingType && (
        <div className="type-row" data-testid="building-type">
          <div className="type-caption">
            <span className="muted">Building type</span>
            <span className="type-actions">
              <button type="button" className="link" data-testid="change-type" onClick={() => dispatch({ type: 'openTypePicker' })}>
                change
              </button>
              <button type="button" className="link" data-testid="notes-toggle" aria-expanded={notesOpen} onClick={onToggleNotes}>
                {notesOpen ? 'less' : 'details'}
              </button>
            </span>
          </div>
          <strong className="type-value">{type?.label}</strong>
        </div>
      )}

      {state.kind === 'idle' && (
        <>
          <h3>Draw outline</h3>
          <div className="modes" role="radiogroup" aria-label="Drawing mode">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={state.mode === m.id}
                className={state.mode === m.id ? 'on' : ''}
                onClick={() => dispatch({ type: 'setMode', mode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="muted">
            {MODE_HELP[state.mode]}
          </p>
          {state.mode === 'line' && <LineWidth state={state} dispatch={dispatch} />}
          {state.notice && <p className="error">{state.notice}</p>}
        </>
      )}

      {state.kind === 'drawing' && (
        <>
          <h3>Drawing ({MODE_LABEL[state.mode]})</h3>
          {state.ink && (
            <p className="muted" data-testid="form-status" aria-live="polite">
              {formStatus(state.ink, type?.storeys)}
            </p>
          )}
          <div className="row">
            {state.ink && (
              <button type="button" className="primary" data-testid="build-form" disabled={!state.ink.form || state.ink.reading} onClick={() => dispatch({ type: 'buildForm' })}>
                Build
              </button>
            )}
            {placesPoints(state.mode) && (
              <>
                <button type="button" data-testid="undo" title="Undo last point (Backspace)" onClick={() => dispatch({ type: 'undoVertex' })}>
                  Undo
                </button>
                <button type="button" className="primary" data-testid="close-outline" disabled={state.mode === 'line' ? !lineOutline(state) : state.points.length < 3} onClick={() => dispatch({ type: 'finish' })}>
                  {state.mode === 'line' ? 'Build' : 'Close outline'}
                </button>
              </>
            )}
            <button type="button" onClick={() => dispatch({ type: 'cancel' })}>
              Cancel sketch
            </button>
          </div>
          {state.mode === 'line' && <LineWidth state={state} dispatch={dispatch} />}
          {state.mode === 'line' && state.points.length > 1 && !lineOutline(state) && <p className="error" role="alert">{LINE_CROSSES}</p>}
          {measure && <OutlineMeasure state={state} measure={measure} standards={standards} dispatch={dispatch} frame={frame} notesOpen={notesOpen} />}
        </>
      )}

      {state.kind === 'closed' && (
        <>
          <FloorsView key={slotOf(state)} state={state} blocks={blocks} tiers={tiers} streetDeg={streetDeg} apartments={apartments} dispatch={dispatch} />
          <OpeningsView key={`openings-${slotOf(state)}`} state={state} streetDeg={streetDeg} canSuggest={type?.kind === 'apartments' && !state.suggestions.trim} dispatch={dispatch} />
          <RoofView state={state} blocks={blocks} tiers={tiers} onChoose={() => apartments?.setFloor(Infinity)} dispatch={dispatch} />
          {apartments && <ApartmentsView {...apartments} dispatch={dispatch} />}
          {needs}
          <div className="outline-head">
            <h3>Outline ({MODE_LABEL[state.mode]})</h3>
            {state.snap && (
              <p className="snap-line">
                <span data-testid="snap-note">{snapNote(state.snap)}</span>
                <span className="snap-sep" aria-hidden="true">
                  ·
                </span>
                <button type="button" className="link" data-testid="undo-snap" onClick={() => dispatch({ type: 'undoSnap' })}>
                  Undo snap
                </button>
              </p>
            )}
          </div>
          {measure && <OutlineMeasure state={state} measure={measure} standards={standards} dispatch={dispatch} frame={frame} notesOpen={notesOpen} />}
          <Suggestions state={state} footprint={footprint} blocks={blocks} tiers={tiers} dispatch={dispatch} notesOpen={notesOpen} />
        </>
      )}

      {penOnly !== null && (
        <label className="pen-only">
          <input type="checkbox" data-testid="pen-only" checked={penOnly} onChange={(e) => onPenOnly?.(e.target.checked)} />
          Pencil only: fingers just move the map
        </label>
      )}
    </section>
  );
}

function LineWidth({ state, dispatch }: { state: SketchState; dispatch: Dispatch<SketchAction> }) {
  return (
    <NumberField
      label="Building width (m)"
      testId="line-width"
      value={lineWidthOf(state)}
      valid={validLineWidth}
      step="0.5"
      hint={`Use ${MIN_LINE_WIDTH_M} to ${MAX_LINE_WIDTH_M} m.`}
      sourceHint={`${STAIR_WING.minM} to ${STAIR_WING.maxM} m also suits homes around stairs`}
      onValid={(value) => dispatch({ type: 'setLineWidth', value })}
    />
  );
}

type WithType = Exclude<SketchState, { kind: 'none' } | { kind: 'needType' }>;

function OutlineMeasure({
  state,
  measure,
  standards,
  dispatch,
  frame,
  notesOpen,
}: {
  state: WithType;
  measure: Measure;
  standards: StandardsReport | null;
  dispatch: Dispatch<SketchAction>;
  frame: StreetEdge | null;
  notesOpen: boolean;
}) {
  const dims = dimsView(measure, frame, state.kind === 'closed' ? state.ring : null);
  return (
    <>
      <dl data-testid="measure">
        <dt>{dims.alongLabel}</dt>
        <dd data-testid="width">{formatEdgeM(dims.alongM)}</dd>
        <dt>{dims.depthLabel}</dt>
        <dd data-testid="length">{formatEdgeM(dims.depthM)}</dd>
        {measure.segmentM !== null && (
          <>
            <dt>Segment</dt>
            <dd data-testid="segment">{m1(measure.segmentM)}</dd>
          </>
        )}
        <dt>To boundary</dt>
        <dd data-testid="boundary">{measure.within ? m1(measure.minBoundaryM) : 'outside parcel'}</dd>
      </dl>
      <p className="muted" data-testid="measure-basis">
        {MEASURE_BASIS_COPY}
      </p>
      {!notesCollapsed(state, notesOpen) && (
        <p className="muted" data-testid="dims-note">
          {dims.note}
        </p>
      )}
      {!measure.within && (
        <p
          className={state.kind === 'closed' && state.suggestions.trim ? 'muted outside-ok' : 'error'}
          role="status"
          data-testid="outside"
          data-tone={state.kind === 'closed' && state.suggestions.trim ? 'muted' : 'error'}
        >
          {outsideMessage({
            vertices: measure.outsideVertices,
            maxOutsideM: measure.maxOutsideM,
            formatM: m1,
            trimOn: state.kind === 'closed' && state.suggestions.trim,
          })}
        </p>
      )}
      {standards && <StandardsView {...standards} onFit={(form) => dispatch({ type: 'applyFit', form })} />}
    </>
  );
}

function Suggestions({ state, footprint, blocks, tiers, dispatch, notesOpen }: { state: Closed; footprint: Footprint | null; blocks: BuiltBlock[] | null; tiers: BuiltTier[] | null; dispatch: Dispatch<SketchAction>; notesOpen: boolean }) {
  const showNotes = !notesCollapsed(state, notesOpen);
  const { storeys: tallest, floorHeightM, trim, edited } = state.suggestions;
  const split = isSplit(state.split) ? (blocks ?? []) : null;
  const chosen = split?.findIndex((b) => b.path === state.selectedBlock) ?? -1;
  const storeys = split?.[chosen]?.storeys ?? tallest;
  const areaOf = (b: BuiltBlock | BuiltTier) => (b.footprint.kind === 'ok' ? b.footprint.areaM2 : 0);
  const built = tiers?.length ? tiers : null;
  const top = built ? Math.max(...built.map((t) => t.storeys)) : tallest;
  const uneven = (built?.length ?? 0) > 1;
  const sourceHint = (isEdited: boolean) => (isEdited ? 'your value' : state.suggestions.drawn ? 'from your sketch' : 'guess, edit me');
  return (
    <div className="suggest" data-testid="suggestions">
      <h3>Suggestions</h3>
      {showNotes && <p className="muted">Starting guesses, not planning rules or Victorian figures.</p>}
      {split && (
        <div className="blocks" role="group" aria-label="Blocks" data-testid="blocks">
          {split.map((b, i) => (
            <button key={b.path} type="button" aria-pressed={i === chosen} onClick={() => dispatch({ type: 'selectBlock', path: i === chosen ? null : b.path })}>
              <span>{blockName(i)}</span>
              <span>
                {b.storeys} {b.storeys === 1 ? 'storey' : 'storeys'} · {m2(areaOf(b))}
              </span>
            </button>
          ))}
          {chosen < 0 && <p className="muted">Tap a block, here or on the building, to change its height.</p>}
        </div>
      )}
      {(!split || chosen >= 0) && (
      <NumberField
        key={state.selectedBlock}
        label={split ? `${blockName(chosen)} storeys` : 'Storeys'}
        testId="storeys"
        value={storeys}
        valid={validStoreys}
        step="1"
        hint="Whole number, 1 or more."
        sourceHint={sourceHint(edited.storeys)}
        onValid={(value) => dispatch({ type: 'setStoreys', value })}
      />
      )}
      <NumberField
        label="Floor-to-floor (m)"
        testId="floor-height"
        value={floorHeightM}
        valid={validFloorHeight}
        step="0.1"
        hint="A number above 0."
        sourceHint={sourceHint(edited.floorHeightM)}
        onValid={(value) => dispatch({ type: 'setFloorHeight', value })}
        decimals={1}
      />
      <label className="check">
        <input type="checkbox" data-testid="trim" checked={trim} onChange={(e) => dispatch({ type: 'setTrim', trim: e.target.checked })} />
        Trim to boundary
      </label>
      {!state.confirmed && trim && footprint?.kind === 'ok' && (
        <dl data-testid="footprint">
          <dt>Footprint{footprint.trimmed ? ' (trimmed)' : ''}</dt>
          <dd data-testid="footprint-area">{m2(footprint.areaM2)}</dd>
          <dt>Untrimmed</dt>
          <dd data-testid="untrimmed-area">{m2(footprint.untrimmedAreaM2)}</dd>
        </dl>
      )}
      {footprint?.kind === 'empty' && (
        <p className="error" role="alert" data-testid="trim-empty">Trimming leaves nothing: the outline is entirely outside the parcel. Turn trimming off or redraw.</p>
      )}
      {footprint?.kind === 'unsupported' && (
        <p className="error" role="alert" data-testid="trim-unsupported">{footprint.reason}</p>
      )}
      {showNotes && trim && footprint?.kind === 'ok' && footprint.trimmed && (
        <p className="muted">Trimmed with the parcel split into triangles, so the 3D mass may show internal walls on a non-rectangular lot. The area is exact.</p>
      )}
      {state.confirmed && footprint?.kind === 'ok' && (
        <>
          <h3>Mass</h3>
          <dl data-testid="mass">
            <div>
              <dt>Footprint</dt>
              <dd data-testid="footprint-area">{m2(footprint.areaM2)}</dd>
            </div>
            <div>
              <dt>{split ? 'Tallest' : 'Height'}</dt>
              <dd data-testid="total-height">{m1(built ? reachM(built, heightsOf(state)) : topOf(heightsOf(state), top))}</dd>
            </div>
            <div>
              <dt>GFA</dt>
              <dd data-testid="gfa">{m2(uneven ? built!.reduce((sum, t) => sum + gfaM2(areaOf(t), floorsOf(t)), 0) : gfaM2(footprint.areaM2, storeys))}</dd>
            </div>
          </dl>
          {showNotes && <p className="muted">GFA is footprint area × storeys, a rough guide with no allowance for walls, cores or voids.</p>}
        </>
      )}
    </div>
  );
}
