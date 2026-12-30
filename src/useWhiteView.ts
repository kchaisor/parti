import { useState } from 'react';
import type { Apartments } from './useApartments';

/** The buildings all in white, to judge their form. The plan needs its colours, so white waits while the roof is off, and choosing it puts the roof back. */
export function useWhiteView(roofShown: boolean, apartments: Apartments | null) {
  const [chosen, setChosen] = useState(false);
  const setWhite = (on: boolean) => {
    setChosen(on);
    if (on && apartments && !apartments.roof) apartments.setFloor(Infinity);
  };
  return { white: chosen && roofShown, setWhite };
}
