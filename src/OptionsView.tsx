import { gfaM2 } from './lib/sketch/mass';
import { storeyRange } from './lib/sketch/panelCopy';
import type { PolygonGeometry } from './lib/geo';
import type { SavedBuilding } from './lib/sketch/savedBuilding';
import type { SavedDesigns } from './useSavedDesigns';
import { builtBlocks, type BuiltBlock } from './useSketch';

export const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;
const areaOf = (b: BuiltBlock) => (b.footprint.kind === 'ok' ? b.footprint.areaM2 : 0);
export const floorAreaM2 = (blocks: BuiltBlock[]) => blocks.reduce((sum, b) => sum + gfaM2(areaOf(b), b.storeys), 0);
export const footprintM2 = (blocks: BuiltBlock[]) => blocks.reduce((sum, b) => sum + areaOf(b), 0);
export const storeysText = (blocks: BuiltBlock[]) => {
  const range = storeyRange(blocks.map((b) => b.storeys));
  return `${range} ${range === '1' ? 'storey' : 'storeys'}`;
};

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
  if (designs.currentUnreadable) return <p className="error" role="alert">There is a saved building on this lot, but this version of Parti can’t open it. Drawing a new one replaces it.</p>;
  if (!current && options.length === 0) return <Notice designs={designs} />;
  const line = (b: SavedBuilding) => {
    const blocks = builtBlocks(b, geometry);
    return `${storeysText(blocks)} · ${m2(floorAreaM2(blocks))}`;
  };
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
        <button key={o.id} type="button" className="option" aria-pressed={o.id === showing} disabled={!o.building} data-testid="option" onClick={() => designs.open(o.id)}>
          <span>{o.name}</span>
          <span>{o.building ? line(o.building) : cannotOpen}</span>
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
