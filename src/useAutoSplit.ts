import { useEffect, useRef, type Dispatch } from 'react';
import type { Position } from './lib/geo';
import { autoSplitOf } from './lib/sketch/autoSplit';
import { findBuildingType } from './lib/sketch/buildingTypes';
import type { SketchAction, SketchState } from './lib/sketch/state';
import { RISE_MS } from './map/massRise';

/** Splits a new apartment building into blocks once it has risen. Its own undo step, so undo gives one block again. */
export function useAutoSplit(state: SketchState, justBuilt: boolean, dispatch: Dispatch<SketchAction>): void {
  const tried = useRef<Position[] | null>(null);
  const idle = state.kind === 'closed' && !state.split && !state.pull && !state.drag && !state.splitting && !state.opening;
  const fresh = idle && justBuilt && findBuildingType(state.buildingType)?.kind === 'apartments' ? state : null;
  useEffect(() => {
    if (!fresh || tried.current === fresh.ring) return;
    const timer = setTimeout(() => {
      tried.current = fresh.ring;
      const split = autoSplitOf(fresh);
      if (split) dispatch({ type: 'autoSplit', split });
    }, RISE_MS);
    return () => clearTimeout(timer);
  }, [fresh, dispatch]);
}
