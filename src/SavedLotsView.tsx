import { AxoView } from './AxoView';
import { solidsOf } from './CompareView';
import { Notice, storeysText } from './OptionsView';
import { axoOf, boxOf } from './lib/sketch/axo';
import { readBuilding } from './lib/sketch/savedBuilding';
import type { SavedLot } from './lib/sketch/savedLots';
import type { SavedDesigns } from './useSavedDesigns';
import { builtBlocks } from './useSketch';

const day = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });

function Row({ lot, designs }: { lot: SavedLot; designs: SavedDesigns }) {
  const building = [lot.current, ...lot.options.map((o) => o.design)].map(readBuilding).find((b) => b !== null) ?? null;
  const blocks = building && builtBlocks(building, lot.geometry);
  const axo = axoOf(building && blocks ? solidsOf(building, blocks, null) : [], lot.geometry, null);
  const name = lot.address ?? `Lot ${lot.pfi}`;
  return (
    <li>
      <button type="button" className="saved-lot" data-testid="saved-lot" onClick={() => designs.openLot(lot)}>
        <AxoView axo={axo} box={boxOf([axo])} label="" />
        <span>
          <strong>{name}</strong>
          <small>
            {blocks ? storeysText(blocks) : 'Can’t be read by this version'}
            {lot.options.length > 0 && ` · ${lot.options.length} ${lot.options.length === 1 ? 'option' : 'options'}`} · {day.format(lot.savedAt)}
          </small>
        </span>
      </button>
      <button type="button" data-testid="forget-lot" aria-label={`Delete ${name}`} onClick={() => designs.forgetLot(lot)}>
        Delete
      </button>
    </li>
  );
}

/** The way back to a design from the open map. */
export function SavedLotsView({ designs }: { designs: SavedDesigns }) {
  if (!designs.lots.length && !designs.unreadableLots && !designs.notice && !designs.problem) return null;
  return (
    <aside className="panel" aria-label="Saved designs" data-testid="saved-lots">
      <div className="panel-head">
        <h2>Saved designs</h2>
      </div>
      <div className="panel-body">
        <Notice designs={designs} />
        <ul className="saved-lots">
          {designs.lots.map((lot) => (
            <Row key={lot.pfi} lot={lot} designs={designs} />
          ))}
        </ul>
        {designs.unreadableLots > 0 && <p className="error">{designs.unreadableLots} saved {designs.unreadableLots === 1 ? 'lot is' : 'lots are'} damaged and can’t be read.</p>}
        <p className="muted">Kept in this browser only. Clearing its website data deletes them.</p>
      </div>
    </aside>
  );
}
