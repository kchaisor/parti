import type { Dispatch } from 'react';
import { NumberField } from './NumberField';
import { CROSS_VENTILATION } from './lib/sketch/apartmentRules';
import { MIN_OPENING_M, MAX_OPENING_M, isNotch, openingName, openingPlace, openingSize, resizedOpening, validOpeningSize } from './lib/sketch/openings';
import { MID_RISE_BUILDING_GAP_M } from './lib/sketch/standards';
import type { Closed, SketchAction } from './lib/sketch/state';
import type { OpeningAim, OpeningFigures } from './lib/sketch/suggestOpenings';
import { useOpeningIdeas } from './useOpeningIdeas';

const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;
const m1 = (v: number) => (Math.round(v * 10) / 10).toString();
const pct = (v: number) => `${Math.floor(v * 100 + 1e-6)}%`;
const FOR: Record<OpeningAim, string> = { floor: 'Most floor area in homes', air: 'Most homes with air from 2 sides' };

function Change({ label, from, to, show }: { label: string; from: number; to: number; show: (v: number) => string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {show(from)} to <strong>{show(to)}</strong>
      </dd>
    </div>
  );
}

function Figures({ now, after }: { now: OpeningFigures; after: OpeningFigures }) {
  return (
    <dl>
      <Change label="Apartments" from={now.homes} to={after.homes} show={String} />
      <Change label="Net area" from={now.netM2} to={after.netM2} show={m2} />
      <Change label="GFA" from={now.gfaM2} to={after.gfaM2} show={m2} />
      <Change label="Air from 2 sides" from={now.air} to={after.air} show={pct} />
    </dl>
  );
}

/** Courtyards and notches: the ones there now, and where Parti would put one. */
export function OpeningsView({ state, streetDeg, canSuggest, dispatch }: { state: Closed; streetDeg: number | null; canSuggest: boolean; dispatch: Dispatch<SketchAction> }) {
  const { search, look } = useOpeningIdeas(state, streetDeg);
  const { ring, openings = [] } = state;
  const sizes = openings.map((o) => openingSize(ring, o));
  return (
    <div className="openings suggest" data-testid="openings">
      <h3>Courtyards and notches</h3>
      {openings.map((o, i) => {
        const { alongM, acrossM } = sizes[i];
        const resize = (along: number, across: number) => {
          const next = resizedOpening(ring, o, along, across);
          if (next) dispatch({ type: 'changeOpening', index: i, opening: next });
        };
        const fits = (along: number, across: number) => validOpeningSize(along) && validOpeningSize(across) && resizedOpening(ring, o, along, across) !== null;
        const shared = { step: '0.5', hint: `From ${MIN_OPENING_M} to ${MAX_OPENING_M} m, inside the building.`, sourceHint: 'm' };
        return (
          <div key={i} className="opening" data-testid="opening" data-picked={state.selectedOpening === i}>
            <div className="floor-head">
              <strong>{openingName(o, i)}</strong>
              <button type="button" data-testid="opening-remove" aria-label={`Remove ${openingName(o, i)}`} onClick={() => dispatch({ type: 'removeOpening', index: i })}>
                Remove
              </button>
            </div>
            <div className="pair">
              <NumberField {...shared} label="Along" testId={`opening-along-${i}`} value={Number(m1(alongM))} valid={(v) => fits(v, acrossM)} onValid={(v) => resize(v, acrossM)} />
              <NumberField {...shared} label="Across" testId={`opening-across-${i}`} value={Number(m1(acrossM))} valid={(v) => fits(alongM, v)} onValid={(v) => resize(alongM, v)} />
            </div>
            {/* A shallow notch only has windows looking across between its two sides. */}
            {(o.open?.length === 1 ? (o.open[0] % 2 ? acrossM : alongM) : isNotch(o) ? Infinity : Math.min(alongM, acrossM)) < MID_RISE_BUILDING_GAP_M - 0.05 && (
              <p className="muted" data-testid="opening-narrow">Under {MID_RISE_BUILDING_GAP_M} m across, so windows would look into each other. Check by hand.</p>
            )}
          </div>
        );
      })}
      <div className="row">
        <button type="button" data-testid="opening-draw" aria-pressed={!!state.opening} onClick={() => dispatch({ type: state.opening ? 'endOpening' : 'startOpening' })}>
          {state.opening ? 'Done drawing' : 'Draw one'}
        </button>
        {canSuggest && (
          <button type="button" data-testid="opening-suggest" disabled={search.kind === 'looking'} onClick={look}>
            {search.kind === 'looking' ? `Trying places… ${Math.round(search.share * 100)}%` : 'Suggest one'}
          </button>
        )}
      </div>
      {search.kind === 'failed' && <p className="error" role="alert">Parti couldn’t finish looking. Try again, or draw one.</p>}
      {search.kind === 'found' && !search.ideas.length && (
        <p className="muted" role="status" data-testid="opening-none">
          No {openings.length ? 'further ' : ''}courtyard or notch would clearly help here. You can still draw one.
        </p>
      )}
      {search.kind === 'found' &&
        search.ideas.map(({ aims, opening, after }) => {
          const { alongM, acrossM } = openingSize(ring, opening);
          return (
            <div key={aims.join()} className="idea" data-testid="opening-idea">
              <strong>{aims.map((a, i) => (i ? FOR[a].toLowerCase() : FOR[a])).join(', and ')}</strong>
              <p>
                {isNotch(opening) ? 'A notch' : 'A courtyard'}, {m1(alongM)} × {m1(acrossM)} m, {openingPlace(ring, opening)}
              </p>
              <Figures now={search.now} after={after} />
              <button type="button" data-testid="opening-add" onClick={() => dispatch({ type: 'addOpening', opening })}>
                Add it
              </button>
            </div>
          );
        })}
      {canSuggest && !openings.length && search.kind === 'idle' && (
        <p className="muted">
          Openings bring light and air into deep buildings, through every floor. Victoria asks for {CROSS_VENTILATION.share * 100}% of homes with air from two sides.
        </p>
      )}
    </div>
  );
}
