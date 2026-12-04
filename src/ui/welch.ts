import type { ReplicationTrace } from '../sim/experiment/batch';

/**
 * Welch-Verfahren zur grafischen Bestimmung der Einschwingphase (US-307; Welch 1983, nach Law
 * 2015, Simulation Modeling and Analysis, 5. Aufl., Abschn. 9.5.1):
 *
 * 1. n Replikationen, je Replikation Beobachtungen Y_ji in gleich langen Intervallen i = 1 … m.
 * 2. Mittel über die Replikationen: Ȳ_i = (1/n) Σ_j Y_ji.
 * 3. Gleitender Mittelwert mit Fensterbreite w (w ≤ m/4):
 *    Ȳ_i(w) = Σ_{s=−w..w} Ȳ_{i+s} / (2w + 1)          für i = w + 1 … m − w,
 *    Ȳ_i(w) = Σ_{s=−(i−1)..i−1} Ȳ_{i+s} / (2i − 1)    für i = 1 … w.
 * 4. Die Einschwingphase endet dort, wo Ȳ_i(w) in einen flachen Verlauf übergeht.
 */
export type WelchMeasure = 'throughput' | 'wip';

export const WELCH_MEASURES: readonly WelchMeasure[] = ['throughput', 'wip'];

export interface WelchSeries {
  /** Ende des Intervalls i in s ab Kalenderbeginn. */
  readonly t: readonly number[];
  /** Ȳ_i: Mittel über die Replikationen. */
  readonly mean: readonly number[];
  /** Ȳ_i(w); kürzer als `mean` um w Werte. */
  readonly smooth: readonly number[];
  readonly replications: number;
  readonly window: number;
}

/**
 * Beobachtungen einer Replikation je Rasterintervall: Ausbringung je Stunde aus der Differenz der
 * kumulierten Ausbringung bzw. Umlaufbestand am Intervallende. Intervalle mit abweichender Länge
 * (letztes, verkürztes Intervall am Laufende) entfallen, damit alle Y_ji gleich gewichtet sind.
 */
export function observations(
  trace: ReplicationTrace,
  measure: WelchMeasure,
): { t: number[]; y: number[] } {
  const t: number[] = [];
  const y: number[] = [];
  const src = measure === 'throughput' ? trace.done : trace.wip;
  for (let i = 1; i < trace.t.length; i++) {
    const t0 = trace.t[i - 1];
    const t1 = trace.t[i];
    const v1 = src[i];
    const v0 = src[i - 1];
    if (t0 === undefined || t1 === undefined || v1 === undefined || v0 === undefined) continue;
    if (Math.abs(t1 - t0 - trace.intervalS) > 1e-9) continue;
    t.push(t1);
    y.push(measure === 'throughput' ? ((v1 - v0) / (t1 - t0)) * 3600 : v1);
  }
  return { t, y };
}

/** Gleitender Mittelwert nach Welch (Schritt 3); liefert m − w Werte. */
export function welchMovingAverage(mean: readonly number[], w: number): number[] {
  const m = mean.length;
  const out: number[] = [];
  const at = (i: number) => mean[i] ?? Number.NaN;
  for (let i = 1; i <= m - w; i++) {
    const half = i <= w ? i - 1 : w;
    let sum = 0;
    for (let s = -half; s <= half; s++) sum += at(i - 1 + s);
    out.push(sum / (2 * half + 1));
  }
  return out;
}

/** Voreingestellte Fensterbreite: etwa 2,5 % der Intervalle, höchstens m/4 (Law 2015). */
export function defaultWindow(m: number): number {
  return Math.max(1, Math.min(Math.floor(m / 4), Math.round(m / 40)));
}

/** Schritte 1–3 über alle Replikationen mit Verlauf; Replikationen ohne Verlauf entfallen. */
export function welch(
  traces: readonly (ReplicationTrace | undefined)[],
  measure: WelchMeasure,
  window?: number,
): WelchSeries | undefined {
  const obs = traces.flatMap((tr) => (tr ? [observations(tr, measure)] : []));
  if (obs.length === 0) return undefined;
  const m = Math.min(...obs.map((o) => o.y.length));
  if (m < 2) return undefined;
  const t = (obs[0]?.t ?? []).slice(0, m);
  const mean = Array.from({ length: m }, (_x, i) => {
    let s = 0;
    for (const o of obs) s += o.y[i] ?? 0;
    return s / obs.length;
  });
  const w = Math.max(1, Math.min(Math.floor(m / 4), window ?? defaultWindow(m)));
  return { t, mean, smooth: welchMovingAverage(mean, w), replications: obs.length, window: w };
}

/**
 * Lesehilfe (keine Entscheidungsregel): frühester Zeitpunkt, zu dem Ȳ_i(w) den Schwankungsbereich
 * [min, max] der zweiten Hälfte des Verlaufs erreicht, d. h. das Ende des Anlaufs aus dem leeren
 * Anfangszustand. Der Bereich schließt periodische Einbrüche (Pausen, Schichtwechsel) ein; eine
 * Forderung „dauerhaft im Bereich“ wäre bei Schichtkalendern mit unterschiedlich tiefen
 * Einbrüchen irreführend. Die Festlegung bleibt eine Sichtprüfung (Law 2015, Abschn. 9.5.1).
 */
export function settleTime(s: WelchSeries): { t: number; lo: number; hi: number } | undefined {
  const n = s.smooth.length;
  if (n < 4) return undefined;
  const tail = s.smooth.slice(Math.floor(n / 2));
  const lo = Math.min(...tail);
  const hi = Math.max(...tail);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return undefined;
  const first = s.smooth.findIndex((v) => v >= lo && v <= hi);
  const t = s.t[first];
  return t === undefined ? undefined : { t, lo, hi };
}
