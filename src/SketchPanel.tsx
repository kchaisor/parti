import { useEffect, useState, type Dispatch } from 'react';
import type { Footprint } from './lib/sketch/clip';
import { DEFAULT_FLOOR_HEIGHT_M, gfaM2, parseNumber, totalHeightM, validFloorHeight, validStoreys } from './lib/sketch/mass';
import { BUILDING_TYPES, findBuildingType } from './lib/sketch/buildingTypes';
import { formatEdgeM, ringEdgeLengthM } from './lib/sketch/edgeLabels';
import type { Measure } from './lib/sketch/measure';
import { PLANNING_SCHEMES_URL } from './lib/planningLinks';
import { assessSetback } from './lib/sketch/rules';
import { SKETCH3D_HINT, courtyardPrompt, sketchStrokesNote, BOX_HEIGHT_NOTE, BOX_STEP_1, BOX_STEP_2, BOX_TILT_HINT, MEASURE_BASIS_COPY, boxHeightStillDrawn, dimsView, flagSummary, formatConfirmBuilds, notesCollapsed, showConfirmBuilds, outsideMessage, snapNote } from './lib/sketch/panelCopy';
import { boxDimensions, formatBoxPrompt } from './lib/sketch/boxSketch';
import { interpretSketch } from './lib/sketch/sketch3d';
import type { StreetEdge } from './lib/sketch/streetEdge';
import type { DrawMode, SketchAction, SketchState } from './lib/sketch/state';

interface Props {
  state: SketchState;
  dispatch: Dispatch<SketchAction>;
  measure: Measure | null;
  footprint: Footprint | null;
  zones: string[] | null;
  frame: StreetEdge | null;
  notesOpen: boolean;
  onToggleNotes: () => void;
  tilted: boolean;
}

const MODES: { id: DrawMode; label: string }[] = [
  { id: 'polyline', label: 'Polyline' },
  { id: 'freehand', label: 'Freehand' },
  { id: 'box', label: '3D sketch' },
];

const modeLabel = (mode: DrawMode) => (mode === 'box' ? '3D sketch' : mode);

const m1 = (v: number) => `${v.toFixed(1)} m`;
const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;

export function SketchPanel({ state, dispatch, measure, footprint, zones, frame, notesOpen, onToggleNotes, tilted }: Props) {
  if (state.kind === 'none') return null;
  const type = state.kind === 'needType' ? undefined : findBuildingType(state.buildingType);
  const sketchMass = state.kind === 'drawing' && state.strokes ? interpretSketch(state.strokes) : null;

  return (
    <section className="sketch" aria-label="Sketch">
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
                disabled={m.id === 'box' && !tilted}
                onClick={() => dispatch({ type: 'setMode', mode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
          {!tilted && (
            <p className="muted" data-testid="box-tilt-hint">
              {BOX_TILT_HINT}
            </p>
          )}
          {(state.mode !== 'box' || tilted) && (
            <p className="muted" data-testid="mode-hint">
              {state.mode === 'polyline'
                ? 'Click corners on the lot. Click the first point or press Close outline to finish. Esc cancels.'
                : state.mode === 'freehand'
                  ? 'Press, drag around the building, release. The stroke is simplified to corners when you release.'
                  : SKETCH3D_HINT}
            </p>
          )}
          {state.notice && <p className="error">{state.notice}</p>}
        </>
      )}

      {state.kind === 'drawing' && (
        <>
          <h3>Drawing ({modeLabel(state.mode)})</h3>
          {state.mode === 'box' && (
            <p className="box-step" data-testid="box-hint">
              {state.strokes ? sketchStrokesNote(state.strokes.length, sketchMass?.heightM != null) : state.box ? BOX_STEP_2 : BOX_STEP_1}
            </p>
          )}
          <div className="row">
            {state.mode === 'polyline' && (
              <>
                <button type="button" data-testid="undo" title="Undo last point (Backspace)" onClick={() => dispatch({ type: 'undoVertex' })}>
                  Undo
                </button>
                <button type="button" className="primary" data-testid="close-outline" disabled={state.points.length < 3} onClick={() => dispatch({ type: 'finish' })}>
                  Close outline
                </button>
              </>
            )}
            {state.mode === 'box' && state.strokes && (
              <>
                <button type="button" data-testid="undo-stroke" title="Undo last stroke (Backspace)" onClick={() => dispatch({ type: 'sketchUndoStroke' })}>
                  Undo stroke
                </button>
                <button type="button" className="primary" data-testid="sketch-build" disabled={!sketchMass} onClick={() => dispatch({ type: 'sketchBuild' })}>
                  {sketchMass?.heightM != null ? 'Build mass' : 'Use outline'}
                </button>
              </>
            )}
            {state.mode === 'box' && state.box && (
              <button type="button" data-testid="skip-height" onClick={() => dispatch({ type: 'boxSkipHeight' })}>
                Skip height
              </button>
            )}
            <button type="button" onClick={() => dispatch({ type: 'cancel' })}>
              Cancel sketch
            </button>
          </div>
          {measure && <OutlineMeasure state={state} measure={measure} zones={zones} frame={frame} notesOpen={notesOpen} />}
        </>
      )}

      {state.kind === 'closed' && (
        <>
          <div className="outline-head">
            <h3>Outline ({modeLabel(state.mode)})</h3>
            {state.snap && (
              <p className="snap-line">
                <span data-testid="snap-note">{snapNote(state.snap.kind)}</span>
                <span className="snap-sep" aria-hidden="true">
                  ·
                </span>
                <button type="button" className="link" data-testid="undo-snap" onClick={() => dispatch({ type: 'undoSnap' })}>
                  Undo snap
                </button>
              </p>
            )}
          </div>
          {state.box?.pending && (
            <div className="box-ask" data-testid="box-ask" role="group" aria-label="Box check">
              <p data-testid="box-prompt">
                <strong>{formatBoxPrompt({ widthM: state.box.widthM, lengthM: state.box.lengthM, heightM: boxDimensions(state.ring, state.box.heightM, DEFAULT_FLOOR_HEIGHT_M).heightM })}</strong>
              </p>
              <div className="row">
                <button type="button" className="primary" data-testid="box-accept" onClick={() => dispatch({ type: 'boxAccept' })}>
                  Build box
                </button>
                <button type="button" data-testid="box-decline" onClick={() => dispatch({ type: 'boxDecline' })}>
                  Outline only
                </button>
              </div>
            </div>
          )}
          {state.courtyard && state.holes && (
            <div className="box-ask" data-testid="courtyard-ask" role="group" aria-label="Courtyard">
              <p data-testid="courtyard-prompt">
                <strong>{courtyardPrompt(state.holes.length, ringEdgeLengthM(state.holes[0], 0), ringEdgeLengthM(state.holes[0], 1))}</strong>
              </p>
              <div className="row">
                <button type="button" className="primary" data-testid="courtyard-cut" onClick={() => dispatch({ type: 'courtyardCut' })}>
                  Cut courtyard
                </button>
                <button type="button" data-testid="courtyard-solid" onClick={() => dispatch({ type: 'courtyardSolid' })}>
                  Keep solid
                </button>
              </div>
            </div>
          )}
          {state.notice && (
            <div className="notice" role="status">
              <p data-testid="outline-notice">{state.notice}</p>
              {state.retry && !state.confirmed && (
                <button type="button" className="link" data-testid="box-retry" onClick={() => dispatch({ type: 'boxRetry' })}>
                  Try again
                </button>
              )}
            </div>
          )}
          {measure && <OutlineMeasure state={state} measure={measure} zones={zones} frame={frame} notesOpen={notesOpen} />}
          <Suggestions state={state} footprint={footprint} dispatch={dispatch} notesOpen={notesOpen} />
        </>
      )}
    </section>
  );
}

type WithType = Exclude<SketchState, { kind: 'none' } | { kind: 'needType' }>;

function OutlineMeasure({
  state,
  measure,
  zones,
  frame,
  notesOpen,
}: {
  state: WithType;
  measure: Measure;
  zones: string[] | null;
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
      <SetbackFlagView buildingTypeId={state.buildingType} zones={zones} measure={measure} />
    </>
  );
}

export function SetbackFlagView({
  buildingTypeId,
  zones,
  measure,
  initialOpen = false,
}: {
  buildingTypeId: string;
  zones: string[] | null;
  measure: Measure;
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const flag = assessSetback({ buildingTypeId, zones, measure });
  return (
    <div className="flag" data-testid="setback-flag" data-state={flag.state} data-open={open}>
      <div className="flag-head">
        <strong>Clause 55/57 setback flag (guide only)</strong>
        <button type="button" className="link" data-testid="flag-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'less' : 'more'}
        </button>
      </div>
      {!open && <p data-testid="flag-summary">{flagSummary(flag, m1)}</p>}
      {open && (
        <div data-testid="flag-detail">
          {flag.state === 'no-rule' && (
            <p>No rule in Parti's rules table yet for this building type and zone, so no pass or fail is shown. The live boundary distance above still applies.</p>
          )}
          {flag.state === 'zone-unknown' && <p>Zone not available yet, so the rules table cannot be checked.</p>}
          {flag.state === 'outside' && <p>The sketch is outside the parcel, so the setback cannot be assessed.</p>}
          {(flag.state === 'meets' || flag.state === 'too-close') && (
            <p>
              {flag.state === 'meets' ? 'Meets' : 'Too close to'} the {flag.rule.clause} figure of {m1(flag.rule.minBoundaryM)} from the rules table (
              <a href={flag.rule.sourceUrl} target="_blank" rel="noreferrer">
                source
              </a>
              ), measured to the nearest boundary.
            </p>
          )}
          <p className="muted">
            Indicative only, not survey-grade. Vicmap Property accuracy is about 0.1–25 m. Check the{' '}
            <a href={PLANNING_SCHEMES_URL} target="_blank" rel="noreferrer">
              planning scheme
            </a>
            .
          </p>
        </div>
      )}
    </div>
  );
}

type Closed = Extract<SketchState, { kind: 'closed' }>;

function formatField(value: number, decimals?: number): string {
  return decimals === undefined ? String(value) : value.toFixed(decimals);
}

function NumberField({ label, testId, value, valid, step, hint, sourceHint, onValid, decimals }: {
  label: string;
  testId: string;
  value: number;
  valid: (n: number) => boolean;
  step: string;
  hint: string;
  sourceHint: string;
  onValid: (n: number) => void;
  decimals?: number;
}) {
  const [draft, setDraft] = useState(() => formatField(value, decimals));
  useEffect(() => {
    if (parseNumber(draft) !== value) setDraft(formatField(value, decimals));
  }, [value]);
  const n = parseNumber(draft);
  const ok = valid(n);
  return (
    <label className="field">
      <span>
        {label}
        <span className="hint" data-testid={`${testId}-label`}>
          {' '}
          · {sourceHint}
        </span>
      </span>
      <input
        type="number"
        inputMode="decimal"
        data-testid={testId}
        step={step}
        value={draft}
        aria-invalid={!ok}
        onChange={(e) => {
          setDraft(e.target.value);
          const next = parseNumber(e.target.value);
          if (valid(next)) onValid(next);
        }}
        onBlur={() => {
          if (valid(parseNumber(draft))) setDraft(formatField(value, decimals));
        }}
      />
      {!ok && <span className="error" role="alert">{hint} Using {value} until fixed.</span>}
    </label>
  );
}

function Suggestions({ state, footprint, dispatch, notesOpen }: { state: Closed; footprint: Footprint | null; dispatch: Dispatch<SketchAction>; notesOpen: boolean }) {
  const showNotes = !notesCollapsed(state, notesOpen);
  const { storeys, floorHeightM, trim, edited } = state.suggestions;
  const sourceHint = (isEdited: boolean, userEdited: boolean | undefined) => (state.box && !userEdited ? 'from your stroke' : isEdited ? 'your value' : 'guess, edit me');
  return (
    <div className="suggest" data-testid="suggestions">
      <h3>Suggestions</h3>
      {showNotes && <p className="muted">Starting guesses, not planning rules or Victorian figures.</p>}
      <NumberField
        label="Storeys"
        testId="storeys"
        value={storeys}
        valid={validStoreys}
        step="1"
        hint="Whole number, 1 or more."
        sourceHint={sourceHint(edited.storeys, state.box?.edited?.storeys)}
        onValid={(value) => dispatch({ type: 'setStoreys', value })}
      />
      <NumberField
        label="Floor-to-floor (m)"
        testId="floor-height"
        value={floorHeightM}
        valid={validFloorHeight}
        step="0.1"
        hint="A number above 0."
        sourceHint={sourceHint(edited.floorHeightM, state.box?.edited?.floorHeightM)}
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
      {showConfirmBuilds(state) && (
        <p className="muted" data-testid="confirm-builds">
          {formatConfirmBuilds(storeys, floorHeightM)}
        </p>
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
              <dt>Height</dt>
              <dd data-testid="total-height">{m1(totalHeightM(storeys, floorHeightM))}</dd>
            </div>
            <div>
              <dt>GFA</dt>
              <dd data-testid="gfa">{m2(gfaM2(footprint.areaM2, storeys))}</dd>
            </div>
          </dl>
          {state.box && boxHeightStillDrawn(state.box, storeys, floorHeightM) && (
            <p className="muted" data-testid="box-height-note">
              {BOX_HEIGHT_NOTE}
            </p>
          )}
          {showNotes && <p className="muted">GFA is footprint area × storeys, a rough guide with no allowance for walls, cores or voids.</p>}
        </>
      )}
    </div>
  );
}
