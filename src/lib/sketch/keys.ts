import { canUndoVertex, type SketchState } from './state';

export interface KeyTarget {
  tagName?: string;
  isContentEditable?: boolean;
}

const TEXT_ENTRY = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function backspaceUndoes(state: SketchState, target: KeyTarget | null): boolean {
  if (!canUndoVertex(state)) return false;
  if (target?.isContentEditable) return false;
  return !TEXT_ENTRY.has((target?.tagName ?? '').toUpperCase());
}

/** Ctrl or Cmd + Z undoes, with Shift (or Ctrl + Y) it redoes. Form fields keep their own undo. */
export function historyKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }, target: KeyTarget | null): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || target?.isContentEditable) return null;
  if (TEXT_ENTRY.has((target?.tagName ?? '').toUpperCase())) return null;
  const key = e.key.toLowerCase();
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
  return key === 'y' ? 'redo' : null;
}

export const isPrimaryButton = (e: { button?: number } | null | undefined): boolean => e?.button === undefined || e.button === 0;

export interface ModifierKeys {
  button?: number;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export const hasModifier = (e: ModifierKeys | null | undefined): boolean => !!(e?.ctrlKey || e?.shiftKey || e?.metaKey || e?.altKey);

export const startsPull = (e: ModifierKeys | null | undefined): boolean => isPrimaryButton(e) && !hasModifier(e);
