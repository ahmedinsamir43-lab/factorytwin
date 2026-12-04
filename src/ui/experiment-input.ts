import { MAX_REPLICATIONS, MIN_REPLICATIONS } from '../store/experiment-store';

/** Obergrenze der Einschwingphase in der Oberfläche in Stunden (A-62). */
export const MAX_WARM_UP_H = 48;
/** Raster der Einschwingphase in Stunden. */
export const WARM_UP_STEP_H = 0.25;

export function parseReplications(text: string): number | undefined {
  const v = Number(text.replace(',', '.'));
  return Number.isInteger(v) && v >= MIN_REPLICATIONS && v <= MAX_REPLICATIONS ? v : undefined;
}

/** Einschwingphase in Stunden → Sekunden; Raster 0,25 h. */
export function parseWarmUpH(text: string): number | undefined {
  const v = Number(text.replace(',', '.'));
  if (text.trim() === '' || !Number.isFinite(v) || v < 0 || v > MAX_WARM_UP_H) return undefined;
  const steps = v / WARM_UP_STEP_H;
  return Math.abs(steps - Math.round(steps)) < 1e-9
    ? Math.round(steps) * WARM_UP_STEP_H * 3600
    : undefined;
}
