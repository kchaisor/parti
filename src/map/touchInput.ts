interface Px {
  x: number;
  y: number;
}

export type PointerKind = 'mouse' | 'pen' | 'touch';
export type DirectKind = Exclude<PointerKind, 'mouse'>;

/** A Pencil or finger gesture that Parti handles itself, so the map never sees it. */
export interface DirectGesture {
  move(points: Px[]): void;
  end(point: Px): void;
  cancel(): void;
}

export interface TouchInputOptions {
  container: HTMLElement;
  /** Claim a gesture that starts at this point, or return null to leave it to the map. */
  begin: (point: Px, kind: DirectKind) => DirectGesture | null;
  /** Drop a finger pan or pinch the map already started, when the Pencil lands. */
  stopMap: () => void;
  /** A Pencil or finger gesture is about to go to the map. */
  onNavigate: () => void;
  onMouse: () => void;
  onPen: () => void;
  win?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export interface TouchInputHandle {
  detach: () => void;
  lastPointer: () => PointerKind;
  /** True while the latest Pencil or finger gesture belongs to the map. */
  navigating: () => boolean;
}

const kindOf = (e: PointerEvent): PointerKind => (e.pointerType === 'pen' || e.pointerType === 'touch' ? e.pointerType : 'mouse');

const CAPTURE = { capture: true } as const;
const CAPTURE_ACTIVE = { capture: true, passive: false } as const;
const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;

/**
 * Routes Pencil and finger input. Pointer events decide who owns a gesture; they fire before the matching
 * touch events, which are then kept from the map for as long as Parti owns the gesture. The mouse is untouched.
 */
export function attachTouchInput({ container, begin, stopMap, onNavigate, onMouse, onPen, win = window }: TouchInputOptions): TouchInputHandle {
  let last: PointerKind = 'mouse';
  let nav = false;
  let owned = false;
  let active: { id: number; kind: DirectKind; gesture: DirectGesture } | null = null;
  const down = new Set<number>();

  const local = (e: { clientX: number; clientY: number }): Px => {
    const r = container.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const drop = () => {
    const gesture = active?.gesture;
    active = null;
    gesture?.cancel();
  };
  const claim = (e: PointerEvent, kind: DirectKind): boolean => {
    const gesture = begin(local(e), kind);
    if (!gesture) return false;
    nav = false;
    owned = true;
    active = { id: e.pointerId, kind, gesture };
    e.preventDefault();
    try {
      container.setPointerCapture(e.pointerId);
    } catch {
      // The pointer can already be gone; the window listeners below still end the gesture.
    }
    return true;
  };
  const release = () => {
    nav = true;
    owned = false;
    onNavigate();
  };

  const onDown = (e: PointerEvent) => {
    const kind = kindOf(e);
    last = kind;
    if (kind === 'mouse') {
      nav = false;
      onMouse();
      return;
    }
    if (down.size === 0) owned = false;
    const others = down.size;
    down.add(e.pointerId);
    if (kind === 'pen') {
      onPen();
      if (active?.kind === 'pen') return;
      drop();
      if (claim(e, kind)) {
        if (others > 0) stopMap();
      } else release();
      return;
    }
    // A palm or finger that lands during a Pencil stroke, or beside a palm that is still resting, is ignored.
    if (active?.kind === 'pen' || (owned && !active)) return;
    if (active) {
      // A second finger turns the gesture into navigation. Mark that first, so undoing the stroke keeps the pan on.
      nav = true;
      drop();
      release();
      return;
    }
    if (others > 0 || !claim(e, kind)) release();
  };
  const onMove = (e: PointerEvent) => {
    last = kindOf(e);
    if (active?.id !== e.pointerId) return;
    const samples = e.getCoalescedEvents?.() ?? [];
    active.gesture.move((samples.length ? samples : [e]).map(local));
  };
  const onUp = (e: PointerEvent) => {
    down.delete(e.pointerId);
    if (active?.id !== e.pointerId) return;
    const { gesture } = active;
    active = null;
    gesture.end(local(e));
  };
  const onCancel = (e: PointerEvent) => {
    down.delete(e.pointerId);
    if (active?.id === e.pointerId) drop();
  };
  const onTouch = (e: TouchEvent) => {
    if (!owned) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    if (!active && e.touches.length === 0) owned = false;
  };
  const onBlur = () => {
    down.clear();
    drop();
  };

  container.addEventListener('pointerdown', onDown, CAPTURE);
  container.addEventListener('pointermove', onMove, CAPTURE);
  win.addEventListener('pointerup', onUp as EventListener, CAPTURE);
  win.addEventListener('pointercancel', onCancel as EventListener, CAPTURE);
  win.addEventListener('blur', onBlur);
  for (const type of TOUCH_EVENTS) container.addEventListener(type, onTouch, CAPTURE_ACTIVE);

  return {
    lastPointer: () => last,
    navigating: () => nav,
    detach: () => {
      container.removeEventListener('pointerdown', onDown, CAPTURE);
      container.removeEventListener('pointermove', onMove, CAPTURE);
      win.removeEventListener('pointerup', onUp as EventListener, CAPTURE);
      win.removeEventListener('pointercancel', onCancel as EventListener, CAPTURE);
      win.removeEventListener('blur', onBlur);
      for (const type of TOUCH_EVENTS) container.removeEventListener(type, onTouch, CAPTURE_ACTIVE);
      drop();
    },
  };
}
