import { useRunStore } from '../store/run-store';

/** Das Layout ist editierbar, solange keine Simulation geladen ist (Befund M7). */
export function useEditable(): boolean {
  return useRunStore((s) => s.status === 'idle');
}

/** Regelverstöße, die einen Start verhindern (Befund K2). */
export const BLOCKING_KINDS = new Set([
  'objectOverlap',
  'wayBlocked',
  'outsideHall',
  'unreachableAccessPoint',
  'unreachableForVehicle',
]);
