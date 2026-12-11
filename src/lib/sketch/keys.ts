import { canUndoVertex, type SketchState } from './state';

export interface KeyTarget {
  tagName?: string;
  isContentEditable?: boolean;
}

const TEXT_ENTRY = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export const isTextEntry = (target: KeyTarget | null): boolean => !!target?.isContentEditable || TEXT_ENTRY.has((target?.tagName ?? '').toUpperCase());

export function backspaceUndoes(state: SketchState, target: KeyTarget | null): boolean {
  if (!canUndoVertex(state)) return false;
  if (target?.isContentEditable) return false;
  return !TEXT_ENTRY.has((target?.tagName ?? '').toUpperCase());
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
