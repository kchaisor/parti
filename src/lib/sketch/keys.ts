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

export const isPrimaryButton = (e: { button?: number } | null | undefined): boolean => e?.button === undefined || e.button === 0;
