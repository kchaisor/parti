import { useRef, useState } from 'react';

/** null until a Pencil is used. From then on fingers only move the map, unless the user says otherwise. */
export function usePenOnly() {
  const [penOnly, setState] = useState<boolean | null>(null);
  const penOnlyRef = useRef<boolean | null>(null);
  const setPenOnly = (on: boolean) => {
    penOnlyRef.current = on;
    setState(on);
  };
  return { penOnly, penOnlyRef, setPenOnly };
}
