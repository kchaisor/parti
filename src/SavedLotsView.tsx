import { AxoView } from './AxoView';
import { plainAxo } from './CompareView';
import { Notice, buildingsText, storeysText } from './OptionsView';
import { boxOf } from './lib/sketch/axo';
import { readDesign } from './lib/sketch/savedBuilding';
import type { SavedLot } from './lib/sketch/savedLots';
import { buildingsOf } from './lib/sketch/state';
import type { SavedDesigns } from './useSavedDesigns';
import { builtBlocks } from './useOthers';

const day = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });

function Row({ lot, designs }: { lot: SavedLot; designs: SavedDesigns }) {
  const design = [lot.current, ...lot.options.map((o) => o.design)].map(readDesign).find((d) => d !== null) ?? null;
  const buildings = design ? buildingsOf(design) : [];
  const axo = plainAxo(design, lot.geometry, null);
  const name = lot.address ?? `Lot ${lot.pfi}`;
  return (
    <li>
      <button type="button" className="saved-lot" data-testid="saved-lot" onClick={() => designs.openLot(lot)}>
        <AxoView axo={axo} box={boxOf([axo])} label="" />
        <span>
          <strong>{name}</strong>
          <small>
            {design ? `${buildingsText(buildings.length)}${storeysText(buildings.flatMap((b) => builtBlocks(b, lot.geometry)))}` : 'Can’t be read by this version'}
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
