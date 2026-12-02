import type { Dispatch } from 'react';
import { BUILDING_TYPES, findBuildingType } from './lib/sketch/buildingTypes';
import type { Measure } from './lib/sketch/measure';
import { PLANNING_SCHEMES_URL } from './lib/planningLinks';
import { assessSetback } from './lib/sketch/rules';
import type { DrawMode, SketchAction, SketchState } from './lib/sketch/state';

interface Props {
  state: SketchState;
  dispatch: Dispatch<SketchAction>;
  measure: Measure | null;
  zones: string[] | null;
}

const MODES: { id: DrawMode; label: string }[] = [
  { id: 'polyline', label: 'Polyline' },
  { id: 'freehand', label: 'Freehand' },
];

const m1 = (v: number) => `${v.toFixed(1)} m`;

export function SketchPanel({ state, dispatch, measure, zones }: Props) {
  if (state.kind === 'none') return null;
  const type = state.kind === 'needType' ? undefined : findBuildingType(state.buildingType);

  return (
    <section className="sketch" aria-label="Sketch">
      <h3>Building type</h3>
      {state.kind === 'needType' ? (
        <fieldset>
          <legend className="muted">Required before you can draw.</legend>
          {BUILDING_TYPES.map((t) => (
            <label key={t.id}>
              <input type="radio" name="building-type" onChange={() => dispatch({ type: 'chooseType', id: t.id })} /> {t.label}
            </label>
          ))}
        </fieldset>
      ) : (
        <p data-testid="building-type">
          <strong>{type?.label}</strong>
        </p>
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
            {state.mode === 'polyline'
              ? 'Click corners on the lot. Click the first point or press Close outline to finish. Esc cancels.'
              : 'Press, drag around the building, release. The stroke is simplified to corners when you release.'}
          </p>
          {state.notice && <p className="error">{state.notice}</p>}
        </>
      )}

      {state.kind === 'drawing' && (
        <>
          <h3>Drawing ({state.mode})</h3>
          <div className="row">
            {state.mode === 'polyline' && (
              <button type="button" disabled={state.points.length < 3} onClick={() => dispatch({ type: 'finish' })}>
                Close outline
              </button>
            )}
            <button type="button" onClick={() => dispatch({ type: 'cancel' })}>
              Cancel sketch
            </button>
          </div>
        </>
      )}

      {state.kind === 'closed' && (
        <>
          <h3>Outline ({state.mode})</h3>
          <button type="button" onClick={() => dispatch({ type: 'redraw' })}>
            Redraw
          </button>
        </>
      )}

      {measure && (
        <>
          <dl data-testid="measure">
            <dt>Width</dt>
            <dd data-testid="width">{m1(measure.widthM)}</dd>
            <dt>Length</dt>
            <dd data-testid="length">{m1(measure.lengthM)}</dd>
            {measure.segmentM !== null && (
              <>
                <dt>Segment</dt>
                <dd data-testid="segment">{m1(measure.segmentM)}</dd>
              </>
            )}
            <dt>To boundary</dt>
            <dd data-testid="boundary">{measure.within ? m1(measure.minBoundaryM) : 'outside parcel'}</dd>
          </dl>
          <p className="muted">
            Width is the east–west extent and length the north–south extent of the outline, in a local metre projection on the parcel. Not
            street-aligned. To boundary is the shortest distance from the outline to the Vicmap Property boundary.
          </p>
          {!measure.within && (
            <p className="error" role="alert" data-testid="outside">
              The sketch is not inside the parcel
              {measure.outsideVertices > 0 ? `: ${measure.outsideVertices} point(s) outside, furthest ${m1(measure.maxOutsideM)} beyond the boundary` : ': an edge crosses the boundary'}
              . Nothing is clipped.
            </p>
          )}
          {state.kind !== 'idle' && state.kind !== 'needType' && <SetbackFlagView buildingTypeId={state.buildingType} zones={zones} measure={measure} />}
        </>
      )}
    </section>
  );
}

function SetbackFlagView({ buildingTypeId, zones, measure }: { buildingTypeId: string; zones: string[] | null; measure: Measure }) {
  const flag = assessSetback({ buildingTypeId, zones, measure });
  return (
    <div className="flag" data-testid="setback-flag" data-state={flag.state}>
      <strong>Clause 55/57 setback flag (guide only)</strong>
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
  );
}
