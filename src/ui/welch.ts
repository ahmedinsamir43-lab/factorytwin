import type { ReplicationTrace, TraceStock } from '../sim/experiment/batch';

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
export type WelchMeasure = 'throughput' | 'wip' | TraceStock;

/**
 * Merkmale: Ausbringung und Umlaufbestand der Hauptlinie sowie die Bestände der Kanban-Kreise.
 * Letztere schwingen aus dem Anfangsbestand deutlich langsamer ein als die getaktete Linie und
 * bestimmen deshalb in der Regel die Einschwingphase (UI-Review US-307 K1).
 */
export const WELCH_MEASURES: readonly WelchMeasure[] = [
  'throughput',
  'wip',
  'supermarket',
  'lineRack',
  'empties',
];

/** Rohreihe eines Merkmals; leer, wenn der Verlauf das Merkmal nicht enthält. */
function source(trace: ReplicationTrace, measure: WelchMeasure): readonly number[] {
  switch (measure) {
    case 'throughput':
      return trace.done;
    case 'wip':
      return trace.wip;
    default:
      return trace.stocks?.[measure] ?? [];
  }
}

/** Merkmale, die in mindestens einem Verlauf vorkommen und nicht durchgehend 0 sind. */
export function availableMeasures(
  traces: readonly (ReplicationTrace | undefined)[],
): WelchMeasure[] {
  return WELCH_MEASURES.filter((m) =>
    traces.some((tr) => tr !== undefined && source(tr, m).some((v) => v !== 0)),
  );
}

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
 * kumulierten Ausbringung bzw. Bestand am Intervallende. Intervalle mit abweichender Länge
 * (verkürztes Intervall am Laufende) entfallen, damit alle Y_ji gleich gewichtet sind; ebenso das
 * Intervall, das am letzten Rasterpunkt endet, weil dessen Wert Ereignisse bei E ausschließt (V-29).
 */
export function observations(
  trace: ReplicationTrace,
  measure: WelchMeasure,
): { t: number[]; y: number[] } {
  const t: number[] = [];
  const y: number[] = [];
  const src = source(trace, measure);
  for (let i = 1; i < trace.t.length; i++) {
    const t0 = trace.t[i - 1];
    const t1 = trace.t[i];
    const v1 = src[i];
    const v0 = src[i - 1];
    if (t0 === undefined || t1 === undefined || v1 === undefined || v0 === undefined) continue;
    if (Math.abs(t1 - t0 - trace.intervalS) > 1e-9) continue;
    // Der letzte Rasterwert ist done(E−) (Halboffenheit, A-59), alle übrigen schließen Ereignisse
    // bei t = g ein; das letzte Intervall wäre (E−Δ, E) statt (g−Δ, g] und entfällt (V-29).
    if (i === trace.t.length - 1) continue;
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
  // w ≤ m/4 nach Law (2015); unter vier Intervallen ist keine Glättung möglich (H-32)
  if (m < 4) return undefined;
  const w = Math.max(1, Math.min(Math.floor(m / 4), window ?? defaultWindow(m)));
  return { t, mean, smooth: welchMovingAverage(mean, w), replications: obs.length, window: w };
}

/** Ergebnis der Lesehilfe. */
export type SettleReading =
  | {
      readonly kind: 'settled';
      /** Ende des Intervalls, ab dem Ȳ_i(w) im Toleranzband bleibt. */
      readonly t: number;
      readonly lo: number;
      readonly hi: number;
    }
  /** Band zu breit: Verlauf schwankt in der zweiten Hälfte zu stark (Pausen, Abholzyklen). */
  | { readonly kind: 'tooNoisy' }
  | { readonly kind: 'none' };

/** Höchste relative Bandbreite (hi − lo)/|μ|, bis zu der die Lesehilfe ausgegeben wird. */
export const MAX_RELATIVE_BAND = 0.5;

/**
 * Lesehilfe (keine Entscheidungsregel): Zeitpunkt, ab dem Ȳ_i(w) im Toleranzband der zweiten
 * Hälfte des Verlaufs bleibt. Band: Mittel μ der zweiten Hälfte ± max(2 s; 5 % · |μ|)
 * mit der Standardabweichung s der geglätteten Werte dort (UI-Review US-307 H1). Ein Band über
 * [min, max] hinge stark vom Fenster ab (Pauseneinbrüche auf 0 machen jedes Intervall „eingeschwungen“),
 * exakte Gleichheit bei konstantem Verlauf wäre zu streng. Ist das Band breiter als die Hälfte von
 * |μ| oder reicht es bis 0, glättet das Fenster die Pauseneinbrüche nicht; dann entfällt die
 * Lesehilfe. Die Festlegung bleibt eine Sichtprüfung (Law 2015, Abschn. 9.5.1).
 */
export function settleTime(s: WelchSeries): SettleReading {
  const n = s.smooth.length;
  if (n < 4) return { kind: 'none' };
  const tail = s.smooth.slice(Math.floor(n / 2));
  const mu = tail.reduce((a, b) => a + b, 0) / tail.length;
  const sd = Math.sqrt(tail.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, tail.length - 1));
  if (!Number.isFinite(mu) || !Number.isFinite(sd)) return { kind: 'none' };
  const half = Math.max(2 * sd, 0.05 * Math.abs(mu));
  const lo = mu - half;
  const hi = mu + half;
  if (mu === 0 || (mu > 0 && lo <= 0) || (hi - lo) / Math.abs(mu) > MAX_RELATIVE_BAND)
    return { kind: 'tooNoisy' };
  // Ende: erstes Intervall nach dem letzten Verlassen des Bands in der ersten Hälfte, d. h. der
  // Verlauf bleibt ab dort im Band (UI-Nachprüfung US-307 M1). Ein frühes Durchqueren des Bands
  // (Überschwingen, Pegelwechsel) zählt damit nicht; Ausreißer der zweiten Hälfte selbst bleiben
  // unberücksichtigt, weil sie das Band bestimmen.
  let lastOut = -1;
  for (let i = 0; i < Math.floor(n / 2); i++) {
    const v = s.smooth[i] ?? Number.NaN;
    if (!(v >= lo && v <= hi)) lastOut = i;
  }
  const t = s.t[lastOut + 1];
  return t === undefined ? { kind: 'none' } : { kind: 'settled', t, lo, hi };
}
