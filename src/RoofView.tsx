import type { Dispatch } from 'react';
import { NumberField } from './NumberField';
import { isSplit } from './lib/sketch/blocks';
import { compass } from './lib/sketch/entrances';
import { blockName } from './lib/sketch/panelCopy';
import { MAX_PITCH_DEG, MIN_PITCH_DEG, NO_HIP, ROOF_FORMS, USUAL_PITCH_DEG, climbDeg, roofRuleAt, validPitch, type RoofForm, type RoofRule } from './lib/sketch/roofs';
import type { Closed, SketchAction } from './lib/sketch/state';
import type { BuiltBlock, BuiltTier } from './useOthers';

const LABEL: Record<RoofForm, string> = { flat: 'Flat', skillion: 'Skillion', gable: 'Gable', hip: 'Hip', sawtooth: 'Sawtooth', faceted: 'Faceted' };
const ABOUT: Record<RoofForm, string> = {
  flat: 'No slope.',
  skillion: 'One slope.',
  gable: 'Two slopes that meet at a ridge.',
  hip: 'Slopes up from every wall.',
  sawtooth: 'A row of single slopes with upright sides between them.',
  faceted: 'Folded planes along the building, rising to hide the stairs and lifts.',
};
const TRIMMED = 'Trim has cut this outline, so its roof is drawn flat.';

interface Props {
  state: Closed;
  blocks: BuiltBlock[] | null;
  tiers: BuiltTier[] | null;
  /** Puts the roof back on, so a new choice shows. */
  onChoose: () => void;
  dispatch: Dispatch<SketchAction>;
}

/** The form of the roof, for the whole building or the picked block. */
export function RoofView({ state, blocks, tiers, onChoose, dispatch }: Props) {
  const all = blocks ?? [];
  const chosen = isSplit(state.split) ? all.findIndex((b) => b.path === state.selectedBlock) : -1;
  const block = chosen >= 0 ? all[chosen].path : undefined;
  const covered = block === undefined ? all : [all[chosen]];
  const same = (a: RoofRule, b: RoofRule) => a.form === b.form && a.pitchDeg === b.pitchDeg && a.facingDeg === b.facingDeg;
  const rules = covered.map((b) => roofRuleAt(state.roofs, b.path));
  const rule = rules[0] ?? roofRuleAt(state.roofs, block);
  const mixed = rules.some((r) => !same(r, rule));
  const tops = covered.flatMap((b) => (tiers ?? []).filter((t) => t.path === b.path).reduce<BuiltTier[]>((best, t) => (best[0] && best[0].storeys >= t.storeys ? best : [t]), []));
  const missing = tops.filter((t, i) => rules[i]?.form !== 'flat' && !t.roof);
  const trimmed = missing.some((t) => t.footprint.kind === 'ok' && t.footprint.trimmed);
  const set = (next: Omit<RoofRule, 'block'>) => {
    dispatch({ type: 'setRoof', rule: { ...next, ...(block === undefined ? {} : { block }) } });
    onChoose();
  };
  const turns = !mixed && rule.form !== 'flat' && rule.form !== 'hip' && tops.length > 0;
  const climb = turns ? climbDeg(tops[0].ring, rule, state.ring) : 0;

  return (
    <div className="floors suggest" data-testid="roof-form">
      <h3>Roof</h3>
      <div className="floor-edit">
        <fieldset>
          <legend>{block === undefined ? 'Form' : `Form on ${blockName(chosen)}`}</legend>
          <div className="choices">
            {ROOF_FORMS.map((form) => (
              <label key={form}>
                <input type="radio" name="roof-form" data-testid={`roof-${form}`} checked={!mixed && rule.form === form} onChange={() => set({ form, pitchDeg: USUAL_PITCH_DEG[form] })} />
                {LABEL[form]}
              </label>
            ))}
          </div>
          <p className="muted">
            {mixed ? 'Different from block to block. Choosing here changes them all.' : ABOUT[rule.form]}
            {!mixed && block === undefined && all.length > 1 && ' On every block. Tap a block to change just that one.'}
          </p>
        </fieldset>
        {!mixed && rule.form !== 'flat' && (
          <NumberField
            key={`${block}-${rule.form}`}
            label="Pitch (degrees)"
            testId="roof-pitch"
            value={rule.pitchDeg}
            valid={validPitch}
            step="1"
            hint={`From ${MIN_PITCH_DEG} to ${MAX_PITCH_DEG}.`}
            sourceHint={rule.pitchDeg === USUAL_PITCH_DEG[rule.form] ? 'guess, edit me' : 'your value'}
            onValid={(pitchDeg) => dispatch({ type: 'setPitch', pitchDeg, ...(block === undefined ? {} : { block }) })}
          />
        )}
        {turns && (
          <button type="button" data-testid="roof-turn" onClick={() => set({ form: rule.form, pitchDeg: rule.pitchDeg, facingDeg: Math.round(climb + 90) % 360 })}>
            Turn the roof
            {rule.form === 'skillion' && ` (climbs to the ${compass(climb).toLowerCase()})`}
          </button>
        )}
        {missing.length > 0 && <p className="error">{trimmed ? TRIMMED : NO_HIP}</p>}
      </div>
    </div>
  );
}
