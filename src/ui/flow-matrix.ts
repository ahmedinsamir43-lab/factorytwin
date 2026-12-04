import type { TransportRecord } from '../sim/model/factory-model';

/** Ladungsart der Von-Nach-Matrix (US-305). */
export type FlowLoad = 'full' | 'empty' | 'all';
/** Maß der Matrix: bewegte Ladungsträger oder Transportleistung. */
export type FlowMeasure = 'lt' | 'ltm';

export interface FlowMatrix {
  /** Quellen (Zeilen) und Senken (Spalten), absteigend nach Summe. */
  readonly rows: readonly string[];
  readonly cols: readonly string[];
  /** Zellwert je `von|nach`; fehlende Zellen sind 0. */
  readonly cells: ReadonlyMap<string, number>;
  readonly rowTotals: ReadonlyMap<string, number>;
  readonly colTotals: ReadonlyMap<string, number>;
  readonly total: number;
  /** Summen beider Maße unabhängig von der Anzeige (für die mittlere Transportentfernung). */
  readonly totalLt: number;
  readonly totalLtm: number;
}

export const cellKey = (from: string, to: string) => `${from}|${to}`;

/**
 * Verdichtet das Transportjournal zur Von-Nach-Matrix. Fahrzeugarten werden addiert; LT·m ist
 * LT × kürzester Fahrweg der Beziehung (A-66). Beziehungen ohne Fahrweg (NaN) zählen in LT, nicht
 * in LT·m.
 */
export function flowMatrix(
  records: readonly TransportRecord[],
  load: FlowLoad,
  measure: FlowMeasure,
): FlowMatrix {
  const cells = new Map<string, number>();
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();
  let total = 0;
  let totalLt = 0;
  let totalLtm = 0;
  for (const r of records) {
    if (load !== 'all' && r.load !== load) continue;
    const ltm = Number.isFinite(r.distanceM) ? r.lt * r.distanceM : 0;
    const v = measure === 'lt' ? r.lt : ltm;
    totalLt += r.lt;
    totalLtm += ltm;
    const k = cellKey(r.from, r.to);
    cells.set(k, (cells.get(k) ?? 0) + v);
    rowTotals.set(r.from, (rowTotals.get(r.from) ?? 0) + v);
    colTotals.set(r.to, (colTotals.get(r.to) ?? 0) + v);
    total += v;
  }
  const order = (m: Map<string, number>) =>
    [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
  return {
    rows: order(rowTotals),
    cols: order(colTotals),
    cells,
    rowTotals,
    colTotals,
    total,
    totalLt,
    totalLtm,
  };
}

/** Relative Leuchtdichte nach WCAG 2.1 für die Textfarbe auf schattierten Zellen. */
export function relativeLuminance(rgb: number): number {
  const ch = [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}

/** Dunkle oder helle Schrift, je nachdem, welche auf der Zellfarbe den höheren Kontrast hat. */
export function textOn(rgb: number): 'dark' | 'light' {
  const l = relativeLuminance(rgb);
  const vsBlack = (l + 0.05) / 0.05;
  const vsWhite = 1.05 / (l + 0.05);
  return vsBlack >= vsWhite ? 'dark' : 'light';
}
