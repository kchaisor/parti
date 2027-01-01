import { useEffect, useRef, type Dispatch } from 'react';
import type { Position } from './lib/geo';
import type { Ground } from './lib/ground';
import { autoSplitOf } from './lib/sketch/autoSplit';
import { findBuildingType } from './lib/sketch/buildingTypes';
import { slopeSplit } from './lib/sketch/slopeSplit';
import type { SketchAction, SketchState } from './lib/sketch/state';
import { RISE_MS } from './map/massRise';

/** Splits a new building into blocks once it has risen: to step down a slope, or to suit its apartments on level ground. Its own undo step, so undo gives one block again. */
export function useAutoSplit(state: SketchState, justBuilt: boolean, ground: Ground | null, groundLoading: boolean, dispatch: Dispatch<SketchAction>): void {
  const tried = useRef<Position[] | null>(null);
  const idle = state.kind === 'closed' && !state.split && !state.pull && !state.drag && !state.splitting && !state.opening && !state.landscaping;
  const fresh = idle && justBuilt && !groundLoading ? state : null;
  useEffect(() => {
    if (!fresh || tried.current === fresh.ring) return;
    const timer = setTimeout(() => {
      tried.current = fresh.ring;
      const steps = ground && slopeSplit(fresh, ground);
      if (steps) return dispatch({ type: 'setStepped', on: true, split: steps });
      const split = findBuildingType(fresh.buildingType)?.kind === 'apartments' && autoSplitOf(fresh);
      if (split) dispatch({ type: 'autoSplit', split });
    }, RISE_MS);
    return () => clearTimeout(timer);
  }, [fresh, ground, dispatch]);
}
