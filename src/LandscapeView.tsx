import { useState, type Dispatch } from 'react';
import { GardenPlan } from './GardenPlan';
import { GROUND_KINDS, TREE_SIZES, withTree, without, type GroundKind, type TreeSize } from './lib/sketch/grounds';
import { GARDEN_STYLES, type GardenIdea } from './lib/sketch/landscape';
import { KEPT_TREE, clauseUrl } from './lib/sketch/standards';
import type { Closed, SketchAction } from './lib/sketch/state';
import type { GroundsReport } from './useGrounds';

const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;
/** One decimal, so a near miss never reads the same as the figure it misses. */
const pct = (v: number) => `${(Math.floor(v * 1000 + 1e-6) / 10).toFixed(1).replace(/\.0$/, '')}%`;
const needPct = (v: number) => `${(Math.ceil(v * 1000 - 1e-6) / 10).toFixed(1).replace(/\.0$/, '')}%`;
const NO_TREES: never[] = [];
const trees = (n: number) => `${n} ${n === 1 ? 'tree' : 'trees'}`;

const keysOf = <K extends string>(o: Record<K, unknown>) => Object.keys(o) as K[];

/** What a tap or a drawn loop adds to the ground, and what can be done to the piece picked. */
function GroundTools({ state: { landscaping: tool, selectedGround: picked, grounds = {} }, dispatch }: { state: Closed; dispatch: Dispatch<SketchAction> }) {
  if (!tool) return null;
  const tree = picked && 'tree' in picked ? grounds.trees?.[picked.tree] : undefined;
  const area = picked && 'area' in picked ? grounds.areas?.[picked.area] : undefined;
  /** With a tree picked, a size changes it. */
  const setSize = (size: TreeSize) => {
    if (tree && picked && 'tree' in picked) dispatch({ type: 'setGrounds', grounds: withTree(grounds, { ...tree, size }, picked.tree), picked });
    else dispatch({ type: 'setLandscaping', tool: { tree: size } });
  };
  const size = tree?.size ?? ('tree' in tool ? tool.tree : null);
  const setKind = (kind: GroundKind) => dispatch({ type: 'setLandscaping', tool: { area: kind } });
  return (
    <>
      <p role="status" data-testid="ground-hint">
        {tree ? 'Drag the tree to move it' : area ? `${GROUND_KINDS[area.kind].label} picked` : 'tree' in tool ? 'Tap open ground to plant a tree' : `Draw a loop for ${GROUND_KINDS[tool.area].label.toLowerCase()}`}
      </p>
      <div className="choices">
        {keysOf(TREE_SIZES).map((k) => (
          <button key={k} type="button" data-testid={`tree-${k}`} aria-pressed={size === k} title={`${TREE_SIZES[k].heightM} m high and ${TREE_SIZES[k].canopyM} m wide when grown`} onClick={() => setSize(k)}>
            {TREE_SIZES[k].label} tree
          </button>
        ))}
        {keysOf(GROUND_KINDS).map((k) => (
          <button key={k} type="button" data-testid={`area-${k}`} aria-pressed={!tree && 'area' in tool && tool.area === k} onClick={() => setKind(k)}>
            {GROUND_KINDS[k].label}
          </button>
        ))}
      </div>
      {picked && (tree || area) && (
        <button type="button" data-testid="ground-remove" onClick={() => dispatch({ type: 'setGrounds', grounds: without(grounds, picked) })}>
          Remove {tree ? 'tree' : GROUND_KINDS[area!.kind].label.toLowerCase()}
        </button>
      )}
    </>
  );
}

/** What is on the open ground: one tap to lay it out, tools to change it, and its areas and tree canopy. */
export function LandscapeView({ state, report, notesOpen, dispatch }: { state: Closed; report: GroundsReport; notesOpen: boolean; dispatch: Dispatch<SketchAction> }) {
  const { grounds } = state;
  const [found, setFound] = useState<{ basis: string; ideas: GardenIdea[] } | null>(null);
  // A moved wall or door makes the old layouts wrong.
  const ideas = found?.basis === report.basis ? found.ideas : null;
  const { figures, kept, uncounted, buried, rule, siteMissing } = report;
  const planted = (grounds?.trees?.length ?? 0) - buried.length;
  const meets = figures && rule && figures.canopyM2 >= rule.needM2;
  return (
    <section className="site" aria-label="Landscaping" data-testid="landscape">
      <h3>Landscaping</h3>
      {grounds && figures && (
        <>
          <dl>
            <dt>Open ground</dt>
            <dd data-testid="open-ground">{m2(figures.openM2)}</dd>
            {(Object.keys(GROUND_KINDS) as GroundKind[]).map((k) => (
              figures.byKind[k] >= 0.5 && (
                <div key={k} className="pairless">
                  <dt>{GROUND_KINDS[k].label}</dt>
                  <dd data-testid={`ground-${k}`}>{m2(figures.byKind[k])}</dd>
                </div>
              )
            ))}
            <dt>Trees</dt>
            <dd data-testid="tree-count">
              {planted} new{kept > 0 && `, ${kept} kept`}
            </dd>
            <dt>Tree canopy</dt>
            <dd data-testid="canopy">
              {m2(figures.canopyM2)}, {pct(figures.canopyM2 / figures.lotM2)} of the lot
            </dd>
          </dl>
          {uncounted > 0 && (
            <p className="muted" data-testid="uncounted">
              {uncounted} kept {uncounted === 1 ? 'tree is' : 'trees are'} under {KEPT_TREE.heightM} m high or within {KEPT_TREE.clearM} m of a building, so {uncounted === 1 ? 'its' : 'their'} canopy isn&apos;t counted.
            </p>
          )}
          {rule ? (
            <p className={meets ? '' : 'warn'} data-testid="canopy-check" data-meets={!!meets}>
              {meets ? 'Meets' : 'Misses'} the {needPct(rule.needM2 / figures.lotM2)} tree canopy in{' '}
              <a href={clauseUrl(rule.clause)} target="_blank" rel="noreferrer">
                Clause {rule.clause}
              </a>
              {!meets && `, by ${m2(Math.max(1, rule.needM2 - figures.canopyM2))}`}.
            </p>
          ) : (
            <p className="muted" data-testid="canopy-check">Parti has no canopy figure for this building and zone. Check by hand.</p>
          )}
        </>
      )}
      {buried.length > 0 && (
        <p className="warn" data-testid="buried">
          A building now stands on {trees(buried.length)}, so {buried.length === 1 ? 'it is' : 'they are'} left out.{' '}
          <button type="button" className="link" onClick={() => dispatch({ type: 'setGrounds', grounds: [...buried].reverse().reduce((g, tree) => without(g, { tree }), grounds!) })}>
            Remove
          </button>
        </p>
      )}
      {ideas && !state.landscaping && (
        <div className="gardens" role="group" aria-label="Landscaping options">
          {ideas.map(({ style, grounds: idea, figures: f }) => {
            const on = !!grounds && grounds.areas === idea.areas && (grounds.trees ?? NO_TREES).length === (idea.trees ?? NO_TREES).length && (!idea.trees?.length || grounds.trees === idea.trees);
            const n = idea.trees?.length ?? 0;
            return (
              <button key={style} type="button" data-testid={`garden-${style}`} aria-pressed={on} title={GARDEN_STYLES[style].about} onClick={() => !on && dispatch({ type: 'setGrounds', grounds: idea })}>
                <GardenPlan grounds={idea} lot={report.lot} streetDeg={report.streetDeg} />
                <strong>{GARDEN_STYLES[style].label}</strong>
                <small>
                  {n} new {n === 1 ? 'tree' : 'trees'}, {pct(f.canopyM2 / f.lotM2)} canopy
                  {rule && f.canopyM2 < rule.needM2 && <em> · misses {needPct(rule.needM2 / f.lotM2)}</em>}
                </small>
              </button>
            );
          })}
        </div>
      )}
      <GroundTools state={state} dispatch={dispatch} />
      <div className="row">
        <button type="button" data-testid="landscape-suggest" aria-expanded={!!ideas} onClick={() => setFound(ideas ? null : { basis: report.basis, ideas: report.suggest() })}>
          {ideas ? 'Hide options' : grounds ? 'See options' : 'Suggest options'}
        </button>
        <button type="button" data-testid="landscape-draw" aria-pressed={!!state.landscaping} onClick={() => dispatch({ type: 'setLandscaping', tool: state.landscaping ? null : { tree: 'medium' } })}>
          {state.landscaping ? 'Done' : grounds ? 'Edit' : 'Draw it'}
        </button>
        {grounds && (
          <button type="button" data-testid="landscape-clear" onClick={() => dispatch({ type: 'setGrounds', grounds: {} })}>
            Clear
          </button>
        )}
      </div>
      {!grounds && <p className="muted">See a few ways to lay out the open ground, then tap one to put it on the lot.</p>}
      {siteMissing && <p className="muted">Mapped trees and easements haven&apos;t loaded, so a suggestion can&apos;t work around them.</p>}
      {notesOpen && grounds && (
        <p className="muted" data-testid="landscape-note">
          Trees are drawn and counted at their grown size. Canopy outside the lot is not counted. Soil depth, basements under the garden and species are not checked, and a kept tree needs a trunk at least 0.5 m around to count.
        </p>
      )}
    </section>
  );
}
