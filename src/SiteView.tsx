import { useMemo } from 'react';
import type { PolygonGeometry, Position } from './lib/geo';
import { itemsOf, type SiteLookup } from './lib/site';
import { clauseUrl, baseZone, isResidential } from './lib/sketch/standards';
import { CANOPY_TREE, SLOPING_DEG, buildingOnEasement, easementsOn, isCanopyTree, roadsBeside, slopeOf, treesOn, treesUnder, type Slope } from './lib/sketch/siteFacts';
import type { ParcelEdge } from './lib/sketch/streetEdge';

interface Props {
  site: SiteLookup;
  parcel: PolygonGeometry;
  edges: ParcelEdge[];
  zones: string[] | null;
  /** The outline of each building on the lot, once drawn. */
  buildings: Position[][];
  notesOpen: boolean;
  shown: boolean;
  onShown: (on: boolean) => void;
  onRetry: () => void;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const compass = (deg: number) => COMPASS[Math.round(deg / 45) % 8];
const FAILED = <span className="error">Didn&apos;t load</span>;

function slopeText(slope: Slope): string {
  if (slope.kind === 'few') return 'Too few contours nearby to tell';
  if (slope.fallM < 0.5) return 'Falls less than 0.5 m';
  return `Falls about ${(Math.round(slope.fallM * 2) / 2).toFixed(1)} m to the ${compass(slope.towardsDeg)}`;
}

/** What is already on the lot: the roads beside it, trees, easements and slope. */
export function SiteView({ site, parcel, edges, zones, buildings, notesOpen, shown, onShown, onRetry }: Props) {
  const data = site.state === 'done' ? site.data : null;
  const facts = useMemo(
    () =>
      data && {
        trees: treesOn(parcel, itemsOf(data.trees)),
        easements: easementsOn(parcel, itemsOf(data.easements)),
        slope: slopeOf(parcel, itemsOf(data.contours)),
      },
    [data, parcel],
  );
  if (!data || !facts) return <p className="muted">Looking up roads, trees, easements and slope…</p>;

  const roads = roadsBeside(edges);
  const roadsFailed = data.roads.state === 'failed' || data.reserves.state === 'failed';
  const large = facts.trees.filter(isCanopyTree).length;
  const failure = [data.roads, data.reserves, data.addresses, data.trees, data.easements, data.contours].find((l) => l.state === 'failed');
  const under = facts.trees.filter((t) => buildings.some((ring) => treesUnder(ring, [t]).length));
  const largeUnder = under.filter(isCanopyTree).length;
  const permitZone = !!zones?.some((z) => isResidential(baseZone(z)));
  const onEasement = buildings.some((ring) => buildingOnEasement(ring, facts.easements));
  const steep = facts.slope.kind === 'falls' && facts.slope.slopeDeg > SLOPING_DEG;
  const years = [...new Set(facts.trees.flatMap((t) => t.year ?? []))].sort();

  return (
    <section className="site" aria-label="Site conditions" data-testid="site">
      <dl>
        <dt>Street</dt>
        <dd data-testid="site-street">{roadsFailed ? FAILED : roads ? roads.streets.join(', ') : 'No road mapped beside this lot'}</dd>
        {!!roads?.lanes.length && (
          <>
            <dt>Lane</dt>
            <dd data-testid="site-lane">{roads.lanes.join(', ')}</dd>
          </>
        )}
        <dt>Trees</dt>
        <dd data-testid="site-trees">{data.trees.state === 'failed' ? FAILED : facts.trees.length ? `${facts.trees.length} mapped, ${large} large` : 'None mapped'}</dd>
        <dt>Easements</dt>
        <dd data-testid="site-easements">{data.easements.state === 'failed' ? FAILED : facts.easements.length ? 'Mapped on this lot' : 'None mapped'}</dd>
        <dt>Slope</dt>
        <dd data-testid="site-slope">{data.contours.state === 'failed' ? FAILED : slopeText(facts.slope)}</dd>
      </dl>
      {onEasement && <p className="warn" data-testid="site-on-easement">{buildings.length > 1 ? 'A' : 'The'} building sits over a mapped easement. Building there usually needs consent.</p>}
      {under.length > 0 && (
        <p className="warn" data-testid="site-under">
          {buildings.length > 1 ? 'The buildings stand' : 'The building stands'} on {under.length} mapped {under.length === 1 ? 'tree' : 'trees'}.
          {largeUnder > 0 && permitZone && (
            <>
              {' '}
              Removing {largeUnder === under.length ? (largeUnder === 1 ? 'it' : 'them') : `${largeUnder} of them`} may need a{' '}
              <a href={clauseUrl(CANOPY_TREE.clause)} target="_blank" rel="noreferrer">
                permit
              </a>
              .
            </>
          )}
        </p>
      )}
      {failure?.state === 'failed' && (
        <>
          <p className="error" role="alert">
            Some site conditions didn&apos;t load: {failure.message}.{roadsFailed && ' Parti is guessing the street from the lots around this one.'}
          </p>
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        </>
      )}
      <label className="show">
        <input type="checkbox" checked={shown} onChange={(e) => onShown(e.target.checked)} /> Show trees, easements and contours
      </label>
      {notesOpen && (
        <p className="muted" data-testid="site-note">
          {years.length > 0 && `Trees come from ${years.join(' and ')} aerial photos, so some have gone or grown. `}A large tree is at least {CANOPY_TREE.heightM} m high with a {CANOPY_TREE.canopyM} m canopy. “None mapped” is
          not proof: Vicmap has trees and fine contours for Melbourne and only some regional towns. Easements can be missing too, so check the title.
          {steep && ` The slope looks to be over ${SLOPING_DEG} degrees, so the zone may allow 1 m more height. Confirm it with a survey.`} The building is still drawn on flat ground.
        </p>
      )}
    </section>
  );
}
