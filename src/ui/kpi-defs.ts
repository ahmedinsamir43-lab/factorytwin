export interface KpiDef {
  readonly key: string;
  readonly unit: string;
  readonly format: (v: number) => string;
}

const num = (digits: number) => (v: number) =>
  Number.isFinite(v)
    ? v.toLocaleString('de-DE', { maximumFractionDigits: digits, minimumFractionDigits: digits })
    : '–';
const pct = (v: number) =>
  Number.isFinite(v)
    ? (v * 100).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })
    : '–';

/** Kernkennzahlen (US-113), jeweils mit Einheit, Bezugszeitraum und Definition. */
export const KPI_DEFS: readonly KpiDef[] = [
  { key: 'throughputPerH', unit: 'Stk/h', format: num(1) },
  { key: 'leadTimeMeanMin', unit: 'min', format: num(1) },
  { key: 'wipMean', unit: 'Stk', format: num(2) },
  { key: 'littleDeviation', unit: '%', format: pct },
  { key: 'stopShare', unit: '%', format: pct },
  { key: 'stopMissingPartMin', unit: 'min', format: num(0) },
  { key: 'missingPartEvents', unit: '', format: num(0) },
  { key: 'tugger.utilization', unit: '%', format: pct },
  { key: 'tugger.tourTimeMeanMin', unit: 'min', format: num(1) },
  { key: 'tugger.loadFactorMean', unit: '%', format: pct },
  { key: 'tugger.distanceKm', unit: 'km', format: num(2) },
];
