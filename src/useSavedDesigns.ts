import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from 'react';
import type { PolygonGeometry, Position } from './lib/geo';
import { insideRing } from './lib/sketch/clip';
import type { DesignAction } from './lib/sketch/design';
import { buildingKey, buildingOnly, readBuilding, type SavedBuilding } from './lib/sketch/savedBuilding';
import { allLots, isPartiKey, readLot, readOpen, removeLot, withOption, writeLot, writeOpen, type SavedLot } from './lib/sketch/savedLots';
import type { SketchState } from './lib/sketch/state';
import type { LotToOpen, Selection } from './useParcelMap';

export interface DesignOption {
  id: string;
  name: string;
  /** Null when this version of Parti can't read it. */
  building: SavedBuilding | null;
}

export interface SavedDesigns {
  options: DesignOption[];
  /** The building on the lot now. */
  current: SavedBuilding | null;
  /** The option the building on the lot matches. */
  showing: string | null;
  /** The option it was opened from and has since moved away from. */
  changed: DesignOption | null;
  /** The building being worked on was found, but this version can't read it. */
  currentUnreadable: boolean;
  /** Every lot with a design, newest first. */
  lots: SavedLot[];
  unreadableLots: number;
  problem: string | null;
  notice: { text: string; undo: () => void } | null;
  saveNew(): void;
  update(): void;
  open(id: string): void;
  rename(id: string, name: string): void;
  remove(id: string): void;
  openLot(lot: SavedLot): void;
  forgetLot(lot: SavedLot): void;
}

function storeOf(): Storage {
  // Reading window.localStorage throws when the browser blocks it.
  return window.localStorage;
}

function contains(geometry: PolygonGeometry, p: Position): boolean {
  const outers = geometry.type === 'Polygon' ? [geometry.coordinates[0]] : geometry.coordinates.map((c) => c[0]);
  return outers.some((ring) => insideRing(p, ring as Position[]));
}

const NO_LOTS: { lots: SavedLot[]; unreadable: number } = { lots: [], unreadable: 0 };
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Keeps each lot's building and its options on this device, and brings them back. Call it after useSketch, which clears the sketch for a new lot. */
export function useSavedDesigns(
  mapReady: boolean,
  selection: Selection | null,
  openOnMap: (lot: LotToOpen, atOnce?: boolean) => void,
  state: SketchState,
  settled: SketchState,
  dispatch: Dispatch<DesignAction>,
  searched: { label: string; lng: number; lat: number } | null,
): SavedDesigns {
  const [lot, setLot] = useState<SavedLot | null>(null);
  const [saved, setSaved] = useState(NO_LOTS);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<SavedDesigns['notice']>(null);
  const pfi = selection?.pfi ?? null;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const searchedRef = useRef(searched);
  searchedRef.current = searched;
  /** The lot whose saved building has been put on the map. Until then the sketch may still be the last lot's. */
  const loadedFor = useRef<string | null>(null);
  const reopened = useRef(false);

  const attempt = useCallback(<T,>(work: (store: Storage) => T, failed: T): T => {
    try {
      const done = work(storeOf());
      setProblem(null);
      return done;
    } catch (error) {
      setProblem(`Designs can't be saved on this device: ${error instanceof Error ? error.message : String(error)}`);
      return failed;
    }
  }, []);

  /** Reads the lot again before changing it, so another tab's options are kept. */
  const change = useCallback(
    (edit: (lot: SavedLot) => SavedLot) => {
      const at = selectionRef.current;
      if (!at) return;
      attempt((store) => {
        const hit = searchedRef.current;
        const address = hit && contains(at.geometry, [hit.lng, hit.lat]) ? hit.label : undefined;
        const was = readLot(store, at.pfi) ?? { pfi: at.pfi, geometry: at.geometry, at: at.at, savedAt: 0, options: [] };
        const next = { ...edit({ ...was, geometry: at.geometry, ...(address ? { address } : {}) }), savedAt: Date.now() };
        writeLot(store, next);
        setLot(next);
      }, undefined);
    },
    [attempt],
  );

  const building = settled.kind === 'closed' && settled.confirmed ? settled : null;
  // Declared before the effect that loads a lot, so the last lot's building is never written to this one.
  useEffect(() => {
    if (!building || !pfi || loadedFor.current !== pfi) return;
    const current = buildingOnly(building);
    if (lot && JSON.stringify(lot.current) === JSON.stringify(current)) return;
    change((l) => ({ ...l, current }));
  }, [building, pfi]);

  useEffect(() => {
    const before = loadedFor.current;
    loadedFor.current = pfi;
    setNotice(null);
    if (!pfi) {
      setLot(null);
      attempt((store) => {
        if (before) writeOpen(store, null);
        setSaved(allLots(store));
      }, undefined);
      return;
    }
    const found = attempt((store) => {
      writeOpen(store, pfi);
      return readLot(store, pfi);
    }, null);
    setLot(found);
    const design = readBuilding(found?.current);
    if (design) dispatch({ type: 'openDesign', design });
  }, [pfi, attempt, dispatch]);

  // Pick up where the page was left.
  useEffect(() => {
    if (!mapReady || reopened.current) return;
    reopened.current = true;
    const last = attempt((store) => {
      const open = readOpen(store);
      return open === null ? null : readLot(store, open);
    }, null);
    if (last && !selectionRef.current) openOnMap(last, true);
  }, [mapReady, openOnMap, attempt]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!isPartiKey(e.key)) return;
      const open = selectionRef.current?.pfi;
      attempt((store) => {
        if (open) setLot(readLot(store, open));
        setSaved(allLots(store));
      }, undefined);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [attempt]);

  const options = useMemo((): DesignOption[] => (lot?.options ?? []).map(({ id, name, design }) => ({ id, name, building: readBuilding(design) })), [lot]);
  const keys = useMemo(() => new Map(options.map((o) => [o.id, o.building && buildingKey(o.building)])), [options]);
  const current = useMemo(() => (building ? buildingOnly(building) : null), [building]);
  const currentKey = useMemo(() => current && buildingKey(current), [current]);
  const from = options.find((o) => o.id === current?.option) ?? null;
  const same = currentKey === null ? [] : options.filter((o) => keys.get(o.id) === currentKey);
  const showing = (same.find((o) => o === from) ?? same[0])?.id ?? null;
  const currentUnreadable = lot?.current !== undefined && state.kind === 'needType' && !readBuilding(lot.current);

  return {
    options,
    current,
    showing,
    changed: showing === null ? from : null,
    currentUnreadable,
    ...{ lots: saved.lots, unreadableLots: saved.unreadable },
    problem,
    notice,
    saveNew() {
      if (!current) return;
      const id = newId();
      setNotice(null);
      change((l) => withOption(l, id, { ...current, option: id }));
      dispatch({ type: 'setOption', id });
    },
    update() {
      if (!current || !from) return;
      const before = lot?.options.find((o) => o.id === from.id);
      change((l) => withOption(l, from.id, current));
      setNotice({
        text: `${from.name} updated.`,
        undo() {
          if (before) change((l) => ({ ...l, options: l.options.map((o) => (o.id === before.id ? { ...o, design: before.design } : o)) }));
          setNotice(null);
        },
      });
    },
    open(id) {
      const option = options.find((o) => o.id === id);
      if (!option?.building || (id === showing && id === current?.option)) return;
      dispatch({ type: 'openDesign', design: { ...option.building, option: id } });
      setNotice(
        current && showing === null
          ? {
              text: `${option.name} opened.`,
              undo() {
                dispatch({ type: 'openDesign', design: current });
                setNotice(null);
              },
            }
          : null,
      );
    },
    rename(id, name) {
      const to = name.trim();
      if (to) change((l) => ({ ...l, options: l.options.map((o) => (o.id === id ? { ...o, name: to } : o)) }));
    },
    remove(id) {
      const index = lot?.options.findIndex((o) => o.id === id) ?? -1;
      const gone = lot?.options[index];
      if (!gone) return;
      change((l) => ({ ...l, options: l.options.filter((o) => o.id !== id) }));
      setNotice({
        text: `${gone.name} deleted.`,
        undo() {
          change((l) => ({ ...l, options: [...l.options.slice(0, index), gone, ...l.options.slice(index)] }));
          setNotice(null);
        },
      });
    },
    openLot: (l) => openOnMap(l),
    forgetLot(l) {
      const reread = (store: Storage) => setSaved(allLots(store));
      attempt((store) => {
        removeLot(store, l.pfi);
        reread(store);
      }, undefined);
      setNotice({
        text: `${l.address ?? `Lot ${l.pfi}`} deleted.`,
        undo() {
          attempt((store) => {
            writeLot(store, l);
            reread(store);
          }, undefined);
          setNotice(null);
        },
      });
    },
  };
}
