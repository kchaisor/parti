import { useMemo } from 'react';
import { gfaOf } from './BuildingsView';
import { storeyRange } from './lib/sketch/panelCopy';
import type { PolygonGeometry } from './lib/geo';
import { buildingsOf, type SavedDesign } from './lib/sketch/state';
import type { SavedDesigns } from './useSavedDesigns';
import { builtBlocks, builtTiers, type BuiltBlock } from './useOthers';

export const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;
export const storeysText = (blocks: BuiltBlock[]) => {
  const range = storeyRange(blocks.map((b) => b.storeys));
  return `${range} ${range === '1' ? 'storey' : 'storeys'}`;
};

export const buildingsText = (n: number) => (n > 1 ? `${n} buildings · ` : '');

function Summary({ design, geometry }: { design: SavedDesign; geometry: PolygonGeometry }) {
  return useMemo(() => {
    const all = buildingsOf(design);
    return `${buildingsText(all.length)}${storeysText(all.flatMap((b) => builtBlocks(b, geometry)))} · ${m2(all.reduce((sum, b) => sum + gfaOf(builtTiers(b, geometry)), 0))}`;
  }, [design, geometry]);
}

export const cannotOpen = 'Saved, but this version of Parti can’t open it.';

export function Notice({ designs }: { designs: SavedDesigns }) {
  return (
    <>
      {designs.notice && (
        <p className="saved-notice" role="status" data-testid="saved-notice">
          {designs.notice.text}{' '}
          <button type="button" className="link" data-testid="saved-undo" onClick={designs.notice.undo}>
            Undo
          </button>
        </p>
      )}
      {designs.problem && (
        <p className="error" role="alert" data-testid="saved-problem">
          {designs.problem}
        </p>
      )}
    </>
  );
}

/** The lot's saved options, in the side bar. */
export function OptionsView({ designs, geometry, onCompare }: { designs: SavedDesigns; geometry: PolygonGeometry; onCompare: () => void }) {
  const { options, current, showing, changed } = designs;
  if (designs.currentUnreadable) return <p className="error" role="alert">There is a saved design on this lot, but this version of Parti can’t open it. Drawing a new one replaces it.</p>;
  if (!current && options.length === 0) return <Notice designs={designs} />;
  const columns = options.length + (current && showing === null ? 1 : 0);
  return (
    <section className="options" aria-label="Design options" data-testid="options">
      <div className="options-head">
        <h3>Options</h3>
        {options.length > 0 && columns > 1 && (
          <button type="button" className="link" data-testid="compare" onClick={onCompare}>
            Compare
          </button>
        )}
      </div>
      {options.map((o) => (
        <button key={o.id} type="button" className="option" aria-pressed={o.id === showing} disabled={!o.design} data-testid="option" onClick={() => designs.open(o.id)}>
          <span>{o.name}</span>
          <span>{o.design ? <Summary design={o.design} geometry={geometry} /> : cannotOpen}</span>
        </button>
      ))}
      {current && showing === null && (
        <div className="row">
          {changed && (
            <button type="button" data-testid="option-update" onClick={designs.update}>
              Update {changed.name}
            </button>
          )}
          <button type="button" data-testid="option-save" onClick={designs.saveNew}>
            {options.length ? 'Save as new option' : 'Save as an option'}
          </button>
        </div>
      )}
      <Notice designs={designs} />
      {options.length === 0 && <p className="muted">Your work stays on this device. Save an option to keep this version and try another.</p>}
    </section>
  );
}
