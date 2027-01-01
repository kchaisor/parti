import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from './buildingTypes';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import type { Grounds } from './grounds';
import { designKey, readDesign } from './savedBuilding';
import { buildingOf, designOf, type Closed } from './state';
import { at, ringAt } from './testGeo';

const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
const ring = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]);
const made = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: BUILDING_TYPES[0].id }, { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } }]);
const grounds: Grounds = { trees: [{ at: at(5, 20), size: 'small' }], areas: [{ kind: 'lawn', ring: ringAt([[0, 12], [20, 12], [20, 30]]) }] };
const planted = run([{ type: 'setGrounds', grounds }], made);
const closed = (d: Design) => d.sketch as Closed;

describe('landscaping in the design', () => {
  it('belongs to the lot: it stays through copying, picking, removing and redrawing buildings', () => {
    const steps: DesignAction[][] = [
      [{ type: 'copyBuilding', shift: [30, 0] }],
      [{ type: 'copyBuilding', shift: [30, 0] }, { type: 'selectBuilding', index: 0 }],
      [{ type: 'copyBuilding', shift: [30, 0] }, { type: 'removeBuilding' }],
      [{ type: 'shiftBuildings', shifts: [[1, 0]] }],
      [{ type: 'redraw' }, { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } }],
    ];
    for (const s of steps) expect(closed(run(s, planted)).grounds).toEqual(grounds);
    expect(buildingOf(closed(planted))).not.toHaveProperty('grounds');
  });

  it('is one undo step, and undo keeps the tool on', () => {
    const on = run([{ type: 'setLandscaping', tool: { tree: 'large' } }, { type: 'setGrounds', grounds }], made);
    const back = run([{ type: 'undo' }], on);
    expect(closed(back).grounds).toBeUndefined();
    expect(closed(back).landscaping).toEqual({ tree: 'large' });
    expect(closed(run([{ type: 'redo' }], back)).grounds).toEqual(grounds);
  });

  it('is saved and read back without the tool, and makes two designs differ', () => {
    const busy = run([{ type: 'setLandscaping', tool: { area: 'lawn' } }, { type: 'selectGround', picked: { tree: 0 } }], planted);
    const design = designOf(busy.sketch)!;
    expect(design).not.toHaveProperty('landscaping');
    expect(design).not.toHaveProperty('selectedGround');
    const back = readDesign(JSON.parse(JSON.stringify(design)))!;
    expect(back).toEqual(design);
    expect(designKey(back)).not.toBe(designKey(designOf(made.sketch)!));
    expect(readDesign({ ...design, grounds: { trees: [{ at: [1, 2], size: 'huge' }] } })).toBeNull();
  });

  it('gives way to the other tools, and clearing takes the field away', () => {
    const on = run([{ type: 'setLandscaping', tool: { tree: 'small' } }], planted);
    expect(closed(run([{ type: 'startSplit' }], on)).landscaping).toBeUndefined();
    expect(closed(run([{ type: 'startPlacing' }], on)).landscaping).toBeUndefined();
    expect(closed(run([{ type: 'setGrounds', grounds: { trees: [], areas: [] } }], planted))).not.toHaveProperty('grounds');
  });
});
