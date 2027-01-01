import { buildingOf, initialSketch, siteOf, sketchReducer, type SketchAction, type SketchState } from './state';

/** The sketch plus its undo history. Finishing an outline makes the building at once; undo is the way back. */
export interface Design {
  sketch: SketchState;
  /** The last state worth returning to: no half-drawn outline, no pull in progress. */
  settled: SketchState;
  past: SketchState[];
  future: SketchState[];
  /** The action behind the newest history step, so typing or stepping one number is one undo. */
  lastEdit: SketchAction['type'] | null;
  /** The floor or opening it changed, when it was about one. */
  lastFloor?: number;
}

export type DesignAction = SketchAction | { type: 'undo' } | { type: 'redo' };

export const initialDesign: Design = { sketch: initialSketch, settled: initialSketch, past: [], future: [], lastEdit: null };

export const MAX_UNDO_STEPS = 100;
const MERGED_EDITS: ReadonlySet<SketchAction['type']> = new Set(['setStoreys', 'stepStoreys', 'setFloorHeight', 'setOwnHeight', 'setMix', 'setPitch', 'changeOpening']);

const floorOf = (a: SketchAction) => (a.type === 'setOwnHeight' ? a.floor : a.type === 'changeOpening' ? a.index : undefined);

const isBusy = (s: SketchState) => s.kind === 'drawing' || (s.kind === 'closed' && (!!s.pull || !!s.drag));

const inkOf = (s: SketchState) => (s.kind === 'drawing' ? s.ink : undefined);

export const canUndo = (d: Design) => (inkOf(d.sketch)?.strokes.length ?? 0) > 0 || (d.past.length > 0 && (!isBusy(d.sketch) || !!inkOf(d.sketch)));
export const canRedo = (d: Design) => (inkOf(d.sketch)?.undone.length ?? 0) > 0 || (d.future.length > 0 && (!isBusy(d.sketch) || !!inkOf(d.sketch)));

function sameDesign(a: SketchState, b: SketchState): boolean {
  if (siteOf(a).others !== siteOf(b).others || siteOf(a).grounds !== siteOf(b).grounds) return false;
  if (a.kind === 'closed' && b.kind === 'closed') return a.ring === b.ring && a.suggestions === b.suggestions && a.split === b.split && a.stepped === b.stepped && a.entrances === b.entrances && a.uses === b.uses && a.steps === b.steps && a.roofs === b.roofs && a.openings === b.openings && a.layout === b.layout && a.buildingType === b.buildingType;
  return a.kind === b.kind;
}

/** What to keep of a state in history: the design, not the selection or an open picker. */
function forHistory(s: SketchState): SketchState {
  if (s.kind === 'closed') return { kind: 'closed', ...buildingOf(s), ...siteOf(s) };
  if (s.kind === 'idle') return { kind: 'idle', buildingType: s.buildingType, mode: s.mode, ...siteOf(s) };
  return s;
}

const restore = (sketch: SketchState, past: SketchState[], future: SketchState[]): Design => ({ sketch, settled: sketch, past, future, lastEdit: null });

/** Undoing a cut or a move leaves that tool on, ready for another go. */
function keepTool({ sketch }: Design, s: SketchState): SketchState {
  if (sketch.kind !== 'closed' || s.kind !== 'closed') return s;
  return { ...s, ...(sketch.splitting ? { splitting: true } : sketch.opening ? { opening: true } : sketch.placing ? { placing: true } : sketch.arranging ? { arranging: true } : sketch.landscaping ? { landscaping: sketch.landscaping } : {}) };
}

function step(sketch: SketchState, action: SketchAction): SketchState {
  const next = sketchReducer(sketch, action);
  if (next === sketch) return sketch;
  // A rough loop is the quickest way in, so it is the mode that opens.
  if (sketch.kind === 'needType' && next.kind === 'idle') return { ...next, mode: 'freehand' };
  if (next.kind === 'closed' && !next.confirmed) return sketchReducer(next, { type: 'confirm' });
  return next;
}

export function designReducer(d: Design, action: DesignAction): Design {
  if (action.type === 'undo') {
    if (!canUndo(d)) return d;
    // In a 3D sketch, undo takes strokes back one at a time first.
    if (inkOf(d.sketch)?.strokes.length) return { ...d, sketch: step(d.sketch, { type: 'undoStroke' }) };
    return restore(keepTool(d, d.past[d.past.length - 1]), d.past.slice(0, -1), [forHistory(d.settled), ...d.future]);
  }
  if (action.type === 'redo') {
    if (!canRedo(d)) return d;
    if (inkOf(d.sketch)?.undone.length) return { ...d, sketch: step(d.sketch, { type: 'redoStroke' }) };
    return restore(keepTool(d, d.future[0]), [...d.past, forHistory(d.settled)], d.future.slice(1));
  }
  const sketch = step(d.sketch, action);
  if (sketch === d.sketch) return d;
  if (sketch.kind === 'none' || sketch.kind === 'needType' || d.settled.kind === 'none' || d.settled.kind === 'needType') {
    return { sketch, settled: sketch, past: [], future: [], lastEdit: null };
  }
  if (isBusy(sketch)) return { ...d, sketch, future: action.type === 'addStroke' ? [] : d.future };
  // Building or clearing a 3D sketch keeps its strokes in history, so undo brings the drawing back.
  if (inkOf(d.sketch)?.strokes.length) {
    return { sketch, settled: sketch, past: [...d.past, d.sketch].slice(-MAX_UNDO_STEPS), future: [], lastEdit: action.type };
  }
  // Picking another building changes nothing on the lot, so it is not an undo step.
  if (action.type === 'selectBuilding' && d.settled.kind === 'closed') return { ...d, sketch, settled: sketch, lastEdit: null };
  // Heights of two different blocks are two undo steps.
  if (sameDesign(d.settled, sketch)) return { ...d, sketch, settled: sketch, lastEdit: action.type === 'selectBlock' ? null : d.lastEdit };
  const merge = MERGED_EDITS.has(action.type) && d.lastEdit === action.type && d.lastFloor === floorOf(action);
  const past = merge ? d.past : [...d.past, forHistory(d.settled)].slice(-MAX_UNDO_STEPS);
  return { sketch, settled: sketch, past, future: [], lastEdit: action.type, lastFloor: floorOf(action) };
}
