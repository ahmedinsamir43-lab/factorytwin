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
  /** Kurzbezeichnung in einer Gruppe mit gemeinsamer Überschrift (Schlüssel `kpi.<key>.short`). */
  readonly short?: boolean;
  /**
   * Nur zur Information, solange das Auswertungsfenster nicht aus ganzen Wochen besteht (H-39);
   * während des Laufs ohne Wert.
   */
  readonly weeksOnly?: boolean;
  /** Kennzahl seltener Ereignisse (viele Nullen, schiefe Verteilung); im Versuch mit Anteil > 0 (US-302). */
  readonly rare?: boolean;
  /** Teilgröße der vorangehenden Kennzahl („davon …“). */
  readonly sub?: boolean;
  /**
   * Günstige Richtung für den Variantenvergleich (US-303); ohne Angabe ist die Kennzahl
   * zielneutral (z. B. Auslastung: höher ist weder per se besser noch schlechter).
   */
  readonly better?: 'higher' | 'lower';
  /** Hinweisschwelle für zielneutrale Anteile (Erfahrungswert, keine Quelle; Logistik-Review US-303). */
  readonly warnHigh?: number;
}

/** Kernkennzahlen (US-113), jeweils mit Einheit, Bezugszeitraum und Definition. */
export const KPI_DEFS: readonly KpiDef[] = [
  { key: 'throughputPerH', unit: 'unit.pcsPerH', format: 'num', digits: 1, better: 'higher' },
  { key: 'leadTimeMeanMin', unit: 'unit.min', format: 'num', digits: 1, better: 'lower' },
  { key: 'wipMean', unit: 'unit.pcs', format: 'num', digits: 2 },
  { key: 'stopShare', unit: '%', format: 'pct', digits: 1, better: 'lower' },
  {
    key: 'stopMissingPartMin',
    unit: 'unit.min',
    format: 'num',
    digits: 0,
    sub: true,
    rare: true,
    better: 'lower',
  },
  {
    key: 'stopOverrunMin',
    unit: 'unit.min',
    format: 'num',
    digits: 0,
    sub: true,
    rare: true,
    better: 'lower',
  },
  {
    key: 'stopFailureMin',
    unit: 'unit.min',
    format: 'num',
    digits: 0,
    sub: true,
    rare: true,
    better: 'lower',
  },
  { key: 'missingPartEvents', unit: '', format: 'num', digits: 0, rare: true, better: 'lower' },
  // Kennzahl des Simulationskerns, Bezug Betriebszeit (A-11, Prüflauf 19)
  {
    key: 'stationUtilization',
    unit: '%',
    format: 'pct',
    digits: 1,
    optional: true,
    warnHigh: 0.85,
  },
  { key: 'tugger.utilization', unit: '%', format: 'pct', digits: 1, warnHigh: 0.85 },
  { key: 'tugger.tourTimeMeanMin', unit: 'unit.min', format: 'num', digits: 1 },
  { key: 'tugger.loadFactorMean', unit: '%', format: 'pct', digits: 1, warnHigh: 0.85 },
  { key: 'tugger.distanceKm', unit: 'unit.km', format: 'num', digits: 2, better: 'lower' },
  {
    key: 'forklift.utilization',
    unit: '%',
    format: 'pct',
    digits: 1,
    optional: true,
    warnHigh: 0.85,
  },
  { key: 'agv.utilization', unit: '%', format: 'pct', digits: 1, optional: true, warnHigh: 0.85 },
  {
    key: 'forklift.lineLeadTimeMeanMin',
    unit: 'unit.min',
    format: 'num',
    digits: 1,
    better: 'lower',
  },
  { key: 'inbound.dwellMeanMin', unit: 'unit.min', format: 'num', digits: 0, better: 'lower' },
  { key: 'stock.lineSideLtMean', unit: 'unit.lt', format: 'num', digits: 1, better: 'lower' },
  { key: 'stock.supermarketLtMean', unit: 'unit.lt', format: 'num', digits: 1, better: 'lower' },
  { key: 'stock.minReachMin', unit: 'unit.min', format: 'num', digits: 0, better: 'higher' },
  {
    key: 'stock.lineSideEmptyMin',
    unit: 'unit.min',
    format: 'num',
    digits: 0,
    better: 'lower',
    rare: true,
  },
  { key: 'storage.fillMean', unit: '%', format: 'pct', digits: 0, warnHigh: 0.85 },
  { key: 'traffic.waitTotalMin', unit: 'unit.min', format: 'num', digits: 1, better: 'lower' },
  {
    key: 'traffic.deadlocksOpen',
    unit: '',
    format: 'num',
    digits: 0,
    warnAbove: 0,
    rare: true,
    better: 'lower',
  },
  {
    key: 'traffic.deadlocksResolved',
    unit: '',
    format: 'num',
    digits: 0,
    rare: true,
    better: 'lower',
  },
];

/** Validierungsgrößen getrennt von den Fachkennzahlen (Befund M3). */
export const VALIDATION_DEFS: readonly KpiDef[] = [
  { key: 'littleDeviation', unit: '%', format: 'pct', digits: 2, warnAbsAbove: 0.05, short: true },
  // Pufferbestände (V-9, A-79): ohne Warnschwelle, weil die Abweichung im kurzen Fenster vom
  // Randterm (R_E − R_A)/T bestimmt wird und erst über volle Kalenderwochen gegen 0 geht (H-39).
  {
    key: 'lineSide.littleDeviation',
    unit: '%',
    format: 'pct',
    digits: 1,
    warnAbsAbove: 0.05,
    optional: true,
    short: true,
    weeksOnly: true,
  },
  {
    key: 'supermarket.littleDeviation',
    unit: '%',
    format: 'pct',
    digits: 1,
    warnAbsAbove: 0.05,
    optional: true,
    short: true,
    weeksOnly: true,
  },
];

/** Länge einer Kalenderwoche in s; Bezug der Pufferprüfung (Schichtkalender wochenperiodisch). */
export const WEEK_S = 7 * 86_400;

/**
 * Prüft, ob ein Auswertungsfenster aus vollen Kalenderwochen besteht (Toleranz 1 s). Nur dann
 * beginnen und enden die Pufferbestände in derselben Wochenphase, und der Randterm der
 * Little-Prüfung verschwindet asymptotisch (H-39).
 */
export function isFullWeeks(windowS: number): boolean {
  if (!(windowS >= WEEK_S - 1)) return false;
  const rest = windowS % WEEK_S;
  return rest < 1 || WEEK_S - rest < 1;
}
