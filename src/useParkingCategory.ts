import { useCallback, useEffect, useState } from 'react';
import { isParkingCategory, type ParkingCategory } from './lib/sketch/parkingSpace';

const KEY = 'parti.parking.';

function read(pfi: string): ParkingCategory | null {
  try {
    const n = Number(localStorage.getItem(KEY + pfi));
    return isParkingCategory(n) ? n : null;
  } catch {
    return null;
  }
}

/** The lot's parking category, as the person looked it up. It belongs to the lot, so every option on it shares one. */
export function useParkingCategory(pfi: string | null): [ParkingCategory | null, (c: ParkingCategory | null) => void] {
  const [category, setCategory] = useState<ParkingCategory | null>(null);
  useEffect(() => setCategory(pfi === null ? null : read(pfi)), [pfi]);
  const set = useCallback(
    (c: ParkingCategory | null) => {
      setCategory(c);
      if (pfi === null) return;
      try {
        if (c === null) localStorage.removeItem(KEY + pfi);
        else localStorage.setItem(KEY + pfi, String(c));
      } catch {
        // Storage is blocked or full. The pick still holds until the page closes.
      }
    },
    [pfi],
  );
  return [category, set];
}
