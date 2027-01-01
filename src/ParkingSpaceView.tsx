import type { PolygonGeometry } from './lib/geo';
import { openGroundM2 } from './lib/sketch/openGround';
import { CAR_M2, PARKING_CATEGORIES, fitOnLot, hasParkingOverlay, parkingFor, parkingText, sharedSpaceFor, usesOf, type Fit, type LotBuilding, type ParkingCategory, type SharedSpace } from './lib/sketch/parkingSpace';
import { parcelAreaM2 } from './lib/sketch/standardChecks';
import { clauseUrl } from './lib/sketch/standards';

const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;

interface Props {
  /** Every building on the lot. */
  buildings: LotBuilding[];
  parcel: PolygonGeometry;
  /** null while loading, or when the lookup failed. */
  zones: string[] | null;
  overlays: string[] | null;
  category: ParkingCategory | null;
  onCategory: (c: ParkingCategory | null) => void;
}

export function sharedText(shared: SharedSpace): string {
  if (shared.kind === 'unknown') return shared.reason;
  const { outdoorM2, extraM2 } = shared;
  if (!outdoorM2) return 'None needed under 10 homes';
  return extraM2 ? `${m2(outdoorM2 + extraM2)}, at least ${m2(outdoorM2)} of it outdoors` : `${m2(outdoorM2)}, outdoors`;
}

function FitText({ fit, minCars, buildings, shared }: { fit: Fit; minCars: number; buildings: number; shared: SharedSpace }) {
  const over = fit.leftM2 < 0;
  const under = `under the building${buildings > 1 ? 's' : ''}`;
  const all = minCars > 0 ? (shared.kind === 'needs' && shared.outdoorM2 ? 'Parking and outdoor shared space' : 'Parking') : 'Outdoor shared space';
  if (!fit.neededM2) return <p data-testid="lot-fit" data-over="false">No parking is required. Each car you add takes at least {m2(CAR_M2)}.</p>;
  return (
    <p data-testid="lot-fit" data-over={over} className={over ? 'error' : undefined}>
      {all} would take at least {m2(fit.neededM2)} of the {m2(fit.openM2)} of open ground
      {over ? `, which is ${m2(-fit.leftM2)} too much.` : `. ${m2(fit.leftM2)} is left for setbacks, paths and planting.`}
      {shared.kind === 'unknown' && ' Shared space isn’t counted in that.'}
      {minCars > 0 && ` Parking ${under} would fill at least ${fit.levelsUnder} ${fit.levelsUnder === 1 ? 'level' : 'levels'}.`}
    </p>
  );
}

/** What the homes on the lot ask for in car parking and shared open space, against the ground that is left. */
export function ParkingSpaceView({ buildings, parcel, zones, overlays, category, onCategory }: Props) {
  if (!buildings.some((b) => b.kind === 'apartments')) return null;
  const uses = usesOf(buildings);
  const footprints = buildings.map((b) => b.footprintM2);
  const openM2 = openGroundM2(parcel, footprints);
  const shared = uses && sharedSpaceFor(uses.homes, buildings, zones, parcelAreaM2(parcel));
  const parking = uses && category && parkingFor(uses, category);
  return (
    <div className="apartments" data-testid="parking-space">
      <h3>Parking and shared space</h3>
      {!uses || !shared ? (
        <p className="muted" data-testid="parking-unknown">
          Parti can&apos;t count the homes in every building here, so it can&apos;t work these out. It counts apartment buildings it has laid out, and houses.
        </p>
      ) : (
        <>
          <dl className="needs">
            <dt>Homes</dt>
            <dd data-testid="parking-homes">{uses.homes}</dd>
            {uses.shopM2 + uses.officeM2 > 0 && (
              <>
                <dt>Shops and offices</dt>
                <dd>{m2(uses.shopM2 + uses.officeM2)}</dd>
              </>
            )}
            <dt>
              {shared.kind === 'needs' ? (
                <a href={clauseUrl(shared.clause)} target="_blank" rel="noreferrer">
                  Shared open space
                </a>
              ) : (
                'Shared open space'
              )}
            </dt>
            <dd data-testid="shared-space">{sharedText(shared)}</dd>
            <dt>Open ground</dt>
            <dd data-testid="open-ground">{m2(openM2)}</dd>
          </dl>
          <p>
            <a href={clauseUrl('52.06')} target="_blank" rel="noreferrer">
              Car parking
            </a>{' '}
            depends on the lot&apos;s parking category.{' '}
            {category ? 'Tap the picked one again to clear it.' : <strong data-testid="category-unknown">Parti can&apos;t look that up. Find it in VicPlan, on the Car Parking Requirement Maps layer, then pick it here.</strong>}
          </p>
          <div className="blocks" role="group" aria-label="Parking category">
            {PARKING_CATEGORIES.map((c) => (
              <button key={c} type="button" data-testid={`category-${c}`} aria-pressed={c === category} onClick={() => onCategory(c === category ? null : c)}>
                <span>Category {c}</span>
                <span>{parkingText(parkingFor(uses, c))}</span>
              </button>
            ))}
          </div>
          {overlays === null && <p className="muted" data-testid="overlay-unknown">The overlays aren&apos;t known yet, so Parti can&apos;t tell whether a Parking Overlay applies.</p>}
          {overlays && hasParkingOverlay(overlays) && (
            <p className="error" data-testid="parking-overlay">
              This lot has a Parking Overlay. Its schedule can set other rates, so check it by hand.
            </p>
          )}
          {parking && <FitText fit={fitOnLot(parking, shared, openM2, footprints.reduce((a, b) => a + b, 0))} minCars={parking.min} buildings={buildings.length} shared={shared} />}
          <p className="muted">
            A guide, from statewide figures (Clause 52.06 as of VC277). Areas are the least possible: {CAR_M2.toFixed(0)} m² a car covers its space and half the lane, without ramps, columns or a driveway. Open ground includes setbacks, which may not take cars. Parti counts area only, not shape.
          </p>
        </>
      )}
    </div>
  );
}
