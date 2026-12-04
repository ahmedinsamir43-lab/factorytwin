import type { MessageKey } from '../i18n';

export type KpiFormat = 'num' | 'pct';

export interface KpiDef {
  readonly key: string;
  readonly unit: MessageKey | '%' | '';
  readonly format: KpiFormat;
  readonly digits: number;
  /** Kachel als Warnung hervorheben, wenn der Wert darüber liegt (z. B. Deadlocks > 0). */
  readonly warnAbove?: number;
  /** Warnung, wenn der Betrag darüber liegt (z. B. Little-Abweichung > 5 %, Befund K-neu-1). */
  readonly warnAbsAbove?: number;
  /** Kachel ausblenden, wenn die Kennzahl im Szenario nicht vorkommt (z. B. FTS-Auslastung ohne FTS). */
  readonly optional?: boolean;
  /** Kennzahl seltener Ereignisse (viele Nullen, schiefe Verteilung); im Versuch mit Anteil > 0 (US-302). */
  readonly rare?: boolean;
  /** Teilgröße der vorangehenden Kennzahl („davon …“). */
  readonly sub?: boolean;
}

/** Kernkennzahlen (US-113), jeweils mit Einheit, Bezugszeitraum und Definition. */
export const KPI_DEFS: readonly KpiDef[] = [
  { key: 'throughputPerH', unit: 'unit.pcsPerH', format: 'num', digits: 1 },
  { key: 'leadTimeMeanMin', unit: 'unit.min', format: 'num', digits: 1 },
  { key: 'wipMean', unit: 'unit.pcs', format: 'num', digits: 2 },
  { key: 'stopShare', unit: '%', format: 'pct', digits: 1 },
  { key: 'stopMissingPartMin', unit: 'unit.min', format: 'num', digits: 0, sub: true, rare: true },
  { key: 'stopOverrunMin', unit: 'unit.min', format: 'num', digits: 0, sub: true, rare: true },
  { key: 'stopFailureMin', unit: 'unit.min', format: 'num', digits: 0, sub: true, rare: true },
  { key: 'missingPartEvents', unit: '', format: 'num', digits: 0, rare: true },
  { key: 'tugger.utilization', unit: '%', format: 'pct', digits: 1 },
  { key: 'tugger.tourTimeMeanMin', unit: 'unit.min', format: 'num', digits: 1 },
  { key: 'tugger.loadFactorMean', unit: '%', format: 'pct', digits: 1 },
  { key: 'tugger.distanceKm', unit: 'unit.km', format: 'num', digits: 2 },
  { key: 'forklift.utilization', unit: '%', format: 'pct', digits: 1, optional: true },
  { key: 'agv.utilization', unit: '%', format: 'pct', digits: 1, optional: true },
  { key: 'forklift.lineLeadTimeMeanMin', unit: 'unit.min', format: 'num', digits: 1 },
  { key: 'inbound.dwellMeanMin', unit: 'unit.min', format: 'num', digits: 0 },
  { key: 'storage.fillMean', unit: '%', format: 'pct', digits: 0 },
  { key: 'traffic.waitTotalMin', unit: 'unit.min', format: 'num', digits: 1 },
  { key: 'traffic.deadlocksOpen', unit: '', format: 'num', digits: 0, warnAbove: 0, rare: true },
  { key: 'traffic.deadlocksResolved', unit: '', format: 'num', digits: 0, rare: true },
];

/** Validierungsgrößen getrennt von den Fachkennzahlen (Befund M3). */
export const VALIDATION_DEFS: readonly KpiDef[] = [
  { key: 'littleDeviation', unit: '%', format: 'pct', digits: 2, warnAbsAbove: 0.05 },
];
