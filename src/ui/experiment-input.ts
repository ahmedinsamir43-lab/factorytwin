import type { ReplicationResult } from '../sim/experiment/batch';
import { MAX_REPLICATIONS, MIN_REPLICATIONS } from '../store/experiment-store';

/** Obergrenze der Einschwingphase in Stunden; hält das Auswertungsfenster in Mo–Fr (A-62). */
export const MAX_WARM_UP_H = 48;
/** Raster der Einschwingphase in Stunden (Pausenraster 15 min). */
export const WARM_UP_STEP_H = 0.25;
/** Unterhalb dieser Einschwingphase fließen Anlaufeffekte ein (JIS-Vorlauf, Füllen der Kanban-Kreise). */
export const MIN_SENSIBLE_WARM_UP_H = 2.5;
/** Projektkonvention für die relative Halbweite, ab der mehr Replikationen empfohlen werden. */
export const REL_HALF_WIDTH_TARGET = 0.05;

/** Ganze Zahl von MIN bis MAX; nur Ziffern, damit der Browser nichts stillschweigend umdeutet. */
export function parseReplications(text: string): number | undefined {
  const s = text.trim();
  if (!/^\d+$/.test(s)) return undefined;
  const v = Number(s);
  return v >= MIN_REPLICATIONS && v <= MAX_REPLICATIONS ? v : undefined;
}

/** Einschwingphase in Stunden (Komma oder Punkt) → Sekunden; Raster 0,25 h. */
export function parseWarmUpH(text: string): number | undefined {
  const s = text.trim();
  if (!/^\d+([.,]\d+)?$/.test(s)) return undefined;
  const v = Number(s.replace(',', '.'));
  if (v > MAX_WARM_UP_H) return undefined;
  const steps = v / WARM_UP_STEP_H;
  return Math.abs(steps - Math.round(steps)) < 1e-9
    ? Math.round(steps) * WARM_UP_STEP_H * 3600
    : undefined;
}

/** Stunden mit höchstens zwei Nachkommastellen im Format der Sprache (3,5 bzw. 3.5). */
export function formatHours(h: number, locale: 'de' | 'en'): string {
  return h.toLocaleString(locale === 'de' ? 'de-DE' : 'en-GB', {
    maximumFractionDigits: 2,
    useGrouping: false,
  });
}

/** Nachkommastellen so, dass die Halbweite mit zwei signifikanten Stellen erscheint (N5). */
export function ciDigits(halfWidth: number, fallback: number, mean = 0): number {
  // Rundungsrauschen bei konstanten Kennzahlen (z. B. WIP) wie Halbweite 0 behandeln
  if (!Number.isFinite(halfWidth) || halfWidth <= 1e-9 * Math.max(1, Math.abs(mean)))
    return fallback;
  return Math.max(0, Math.min(fallback + 2, 1 - Math.floor(Math.log10(halfWidth))));
}

/** Streuung einer Kennzahl über die Replikationen: Minimum, Maximum und Anzahl der Läufe > 0. */
export function spread(runs: readonly ReplicationResult[], key: string) {
  const values = runs.map((r) => r.kpis[key]).filter((v): v is number => v !== undefined);
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    positive: values.filter((v) => v > 0).length,
    n: values.length,
  };
}
