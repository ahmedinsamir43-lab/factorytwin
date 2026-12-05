import { useRunStore } from '../store/run-store';
import { useUiStore } from '../store/ui-store';

/** Das Layout ist editierbar, solange keine Simulation geladen ist (Befund M7). */
export function useEditable(): boolean {
  return useRunStore((s) => s.status === 'idle');
}

/**
 * Auf der Zeichenfläche wird nur in der Draufsicht bearbeitet (Wege zeichnen, platzieren,
 * verschieben); die Isometrie ist ein Ansichtsmodus (US-309).
 */
export function useCanvasEditable(): boolean {
  const editable = useEditable();
  return useUiStore((s) => editable && s.viewMode === 'top');
}

/** Regelverstöße, die einen Start verhindern (Befund K2). */
export const BLOCKING_KINDS = new Set([
  'objectOverlap',
  'wayBlocked',
  'outsideHall',
  'unreachableAccessPoint',
  'unreachableForVehicle',
]);
