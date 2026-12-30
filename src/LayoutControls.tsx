import { useEffect, useState } from 'react';
import type { Dispatcher } from './ApartmentsView';
import { HOME_SIZES, STAIR_WING, type HomeKind } from './lib/sketch/apartmentRules';
import { compass } from './lib/sketch/entrances';
import { MAX_MIN_HOME_M2, MIN_HOME_M2, targetsOf, validMinM2, validShare, type Layout } from './lib/sketch/layout';
import { loadedOn, sideOf, withStair, withoutCore, type Side } from './lib/sketch/places';
import type { Apartments } from './useApartments';

export const NO_ROOM_TO_TURN = 'No room to rotate it here.';
type Places = Pick<Layout, 'cores' | 'corridors' | 'kept'>;

/** A number that may be left empty. */
function MaybeNumber({ label, testId, value, placeholder, valid, onChange }: { label: string; testId: string; value: number | undefined; placeholder: string; valid: (n: number) => boolean; onChange: (n: number | undefined) => void }) {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value));
  const parse = (text: string) => (text.trim() === '' ? undefined : Number(text));
  useEffect(() => {
    if (parse(draft) !== value) setDraft(value === undefined ? '' : String(value));
  }, [value]);
  const n = parse(draft);
  return (
    <input
      type="number"
      inputMode="decimal"
      aria-label={label}
      data-testid={testId}
      placeholder={placeholder}
      value={draft}
      aria-invalid={n !== undefined && !valid(n)}
      onChange={(e) => {
        setDraft(e.target.value);
        const next = parse(e.target.value);
        if (e.target.validity.badInput) return;
        if (next === undefined || valid(next)) onChange(next);
      }}
      onBlur={() => setDraft(value === undefined ? '' : String(value))}
    />
  );
}

/** Off a corridor, or round stairs with none. Shown even when nothing fits, so the person can change back. */
export function AccessChoice({ layout, dispatch }: { layout: Layout | undefined; dispatch: Dispatcher }) {
  const now = layout?.access;
  const button = (access: Layout['access'], label: string) => (
    <button type="button" aria-pressed={now === access} onClick={() => now !== access && dispatch({ type: 'setAccess', access })}>
      {label}
    </button>
  );
  return (
    <div className="layout" data-testid="access">
      <strong>How homes are reached</strong>
      <div className="choice" role="group" aria-label="How homes are reached">
        {button(undefined, 'Off a corridor')}
        {button('stairs', 'Around stairs')}
      </div>
      {now && <p className="muted">No corridor: a few homes share each stair and lift, and many run from front to back. Wings need to be {STAIR_WING.minM.toFixed(1)} to {STAIR_WING.maxM} m deep.</p>}
    </div>
  );
}

/** The side bar's controls for corridors, stairs, the mix and the smallest sizes. */
export function LayoutControls({ plan, layout, homes, turnCore, stuckCore, dispatch }: Apartments & { homes: number; dispatch: Dispatcher }) {
  if (plan.kind !== 'ok') return null;
  const place = (places: Places | null) => places && dispatch({ type: 'setPlaces', places });
  const count = (kind: HomeKind) => plan.floors.reduce((sum, f) => sum + (f.to - f.from + 1) * f.homes.filter((h) => h.kind === kind).length, 0);
  const setMix = (part: 'mix' | 'minM2', kind: HomeKind, n: number | undefined) =>
    dispatch({ type: 'setMix', mix: { mix: layout?.mix, minM2: layout?.minM2, [part]: { ...layout?.[part], [kind]: n } } });
  const asked = targetsOf(layout ?? {});
  const more = withStair(plan, layout);
  return (
    <>
      <AccessChoice layout={layout} dispatch={dispatch} />
      {plan.access === 'corridor' && <div className="layout" data-testid="places">
        <strong>Corridors and stairs</strong>
        {plan.corridors.map((c, i) => {
          const now = sideOf(c);
          const button = (side: Side, label: string) => (
            <button type="button" aria-pressed={now === side} disabled={side === 'both' && !c.middle} onClick={() => now !== side && place(loadedOn(plan, layout, i, side))}>
              {label}
            </button>
          );
          return (
            <div key={i}>
              <span>
                Homes along corridor{plan.corridors.length > 1 ? ` ${i + 1}` : ''}, wing {c.depthM.toFixed(1)} m deep
              </span>
              {c.twin ? <p className="muted">One of a pair. Drag it with Arrange.</p> : <div className="choice" role="group" aria-label={`Homes along corridor ${i + 1}`} data-testid="loading">
                {button('both', 'Both sides')}
                {button(0, `${compass(c.sidesDeg[0])} only`)}
                {button(1, `${compass(c.sidesDeg[1])} only`)}
              </div>}
            </div>
          );
        })}
        <ul>
          {plan.cores.map((c, i) => {
            const without = withoutCore(plan, layout, i);
            return (
              <li key={i}>
                <span>
                  {c.lift ? 'Lifts and fire stair' : 'Fire stair'}
                  {stuckCore === i && <em role="status">. {NO_ROOM_TO_TURN}</em>}
                </span>
                <button type="button" data-testid="core-turn" aria-label={`Rotate ${c.lift ? 'lifts and fire stair' : 'fire stair'} ${i + 1}`} onClick={() => place(turnCore(i))}>
                  Rotate
                </button>
                {without && (
                  <button type="button" data-testid="core-remove" onClick={() => place(without)}>
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <div className="row">
          {more && (
            <button type="button" data-testid="core-add" onClick={() => place(more)}>
              Add a stair
            </button>
          )}
          {(layout?.cores || layout?.corridors || layout?.kept) && (
            <button type="button" data-testid="places-reset" onClick={() => place({})}>
              Let Parti lay it out
            </button>
          )}
        </div>
        {layout?.kept && (
          <p data-testid="kept">
            {layout.kept.length - plan.dropped} {layout.kept.length - plan.dropped === 1 ? 'apartment' : 'apartments'} locked.
          </p>
        )}
        {plan.dropped > 0 && (
          <p className="error" role="alert">
            {plan.dropped} locked {plan.dropped === 1 ? 'apartment no longer fits' : 'apartments no longer fit'}, so Parti laid that part out again.
          </p>
        )}
        <p className="muted">Tap Arrange beside the building to drag them, tap a stair or lift to rotate it, or lock, merge and resize single apartments.</p>
      </div>}
      <div className="layout" data-testid="mix-targets">
        <strong>Apartment mix and sizes</strong>
        <table>
          <thead>
            <tr>
              <th>Type</th>
              <th>Now</th>
              <th>Want %</th>
              <th>Min m²</th>
            </tr>
          </thead>
          <tbody>
            {HOME_SIZES.map(({ kind, label, minM2 }) => (
              <tr key={kind}>
                <td>{label}</td>
                <td data-testid={`share-${kind}`}>{homes ? Math.round((100 * count(kind)) / homes) : 0}%</td>
                <td>
                  <MaybeNumber label={`Wanted share of ${label}, per cent`} testId={`want-${kind}`} value={layout?.mix?.[kind]} placeholder="any" valid={validShare} onChange={(n) => setMix('mix', kind, n)} />
                </td>
                <td>
                  <MaybeNumber label={`Smallest ${label}, square metres`} testId={`min-${kind}`} value={layout?.minM2?.[kind]} placeholder={String(minM2)} valid={validMinM2} onChange={(n) => setMix('minM2', kind, n)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {asked?.scaled && <p className="muted">These add up to {Math.round(asked.total)}%, so Parti scales them to 100%.</p>}
        <p className="muted">
          {asked ? 'Parti gets as close to this mix as the building allows.' : 'Leave a box empty and Parti decides.'} Smallest sizes can be {MIN_HOME_M2} to {MAX_MIN_HOME_M2} m².
        </p>
        {(layout?.mix || layout?.minM2) && (
          <button type="button" data-testid="mix-reset" onClick={() => dispatch({ type: 'setMix', mix: {} })}>
            Clear mix and sizes
          </button>
        )}
      </div>
    </>
  );
}
