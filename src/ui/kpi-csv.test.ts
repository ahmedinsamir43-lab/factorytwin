import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toCsv } from '../io/csv';
import { parseScenarioJson } from '../io/scenario-json';
import {
  additionalUnit,
  experimentRunsCsv,
  experimentSummaryCsv,
  kpiColumns,
  kpiCsvFileName,
  singleRunCsv,
  type ExportContext,
} from './kpi-csv';

const scenario = (() => {
  const r = parseScenarioJson(
    readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  );
  if (!r.ok) throw new Error('Demo ungültig');
  return r.scenario;
})();

const ctx = (all = false): ExportContext => ({
  scenario,
  all,
  modelHash: 'cd'.repeat(32),
  scenarioHash: 'ab'.repeat(32),
  exportedAt: '2026-12-04T10:00:00.000Z',
  label: (c) => (c.def ? `L:${c.key}` : ''),
  unit: (c) => c.unit,
});
const frame = { seed: 42, warmUpS: 3600, runLengthS: 86400 };
const meta = (doc: { meta: readonly (readonly [string, unknown])[] }) => new Map(doc.meta);

describe('Kennzahlen-CSV (US-306)', () => {
  it('ordnet Kern-, Validierungs- und (optional) weitere Kennzahlen in fester Reihenfolge', () => {
    const present = new Set(['zeta', 'littleDeviation', 'wipMean', 'throughputPerH']);
    expect(kpiColumns(present).map((c) => [c.key, c.group, c.unit])).toEqual([
      ['throughputPerH', 'core', 'pcsPerH'],
      ['wipMean', 'core', 'pcs'],
      ['littleDeviation', 'validation', 'pct'],
    ]);
    expect(kpiColumns(present, true).map((c) => c.key)).toEqual([
      'throughputPerH',
      'wipMean',
      'littleDeviation',
      'zeta',
    ]);
  });

  it('führt Einheiten weiterer Modellgrößen explizit (Anteile in %)', () => {
    const cases: [string, string][] = [
      ['stopStaffingMin', 'min'],
      ['forklift.distanceKm', 'km'],
      ['forklift.ordersPerH', 'perH'],
      ['shift.F.throughputPerH', 'pcsPerH'],
      ['throughputPerOperatingH', 'pcsPerH'],
      ['personnel.outputPerPersonH', 'pcsPerPersonH'],
      ['personnel.costEur', 'eur'],
      ['personnel.costEurPerUnit', 'eurPerPcs'],
      ['personnel.logisticsCostEurPerUnit', 'eurPerPcs'],
      ['operatingH', 'h'],
      ['shift.N.operatingH', 'h'],
      ['personnel.picker.paidH', 'h'],
      ['traffic.waitMeanS', 's'],
      ['empties.stockMeanLT', 'lt'],
      ['inbound.stagingMaxLE', 'le'],
      ['personnel.tuggerDriver.F.utilization', 'pct'],
      ['tugger.emptyRunShare', 'pct'],
      ['storage.fillMax', 'pct'],
      ['finishedUnits', 'pcs'],
      ['jis.sequenceErrors', 'count'],
    ];
    for (const [key, unit] of cases) expect([key, additionalUnit(key)]).toEqual([key, unit]);
  });

  it('Einzellauf: Metadaten, Replikation 1, Werte in Exporteinheit (Anteile in %)', () => {
    const doc = singleRunCsv(ctx(true), frame, {
      kpis: {
        throughputPerH: 30.5,
        stopShare: 0.125,
        finishedUnits: 700,
        'personnel.picker.utilization': 0.25,
      },
      eventLogHash: '0badc0de',
    });
    const m = meta(doc);
    expect(m.get('model_sha256')).toBe('cd'.repeat(32));
    expect(m.get('scenario_sha256')).toBe('ab'.repeat(32));
    expect(m.get('seed')).toBe(42);
    expect(m.get('replications')).toBe(1);
    expect(m.get('replication')).toBe(1);
    expect(m.get('event_log_hash')).toBe('h:0badc0de');
    expect(m.get('evaluation_period_h')).toBe(24);
    expect(m.get('format')).toBe('factorytwin-kpi-csv/1');
    expect(doc.rows).toEqual([
      ['throughputPerH', 'core', 'L:throughputPerH', 'pcsPerH', 30.5],
      ['stopShare', 'core', 'L:stopShare', 'pct', 12.5],
      ['finishedUnits', 'additional', '', 'pcs', 700],
      ['personnel.picker.utilization', 'additional', '', 'pct', 25],
    ]);
  });

  it('Versuch: Zusammenfassung mit KI, ungekapptem unteren Rand und ohne Rauschen', () => {
    const runs = [0, 1].map((replication) => ({
      replication,
      kpis: { stopShare: 0.1, wipMean: 7 },
      eventLogHash: String(replication),
    }));
    const doc = experimentSummaryCsv(
      ctx(),
      frame,
      runs,
      {
        stopShare: {
          n: 2,
          mean: 0.1,
          sd: 0.02,
          halfWidth: 0.15,
          low: -0.05,
          high: 0.25,
          level: 0.95,
        },
        wipMean: { n: 2, mean: 7, sd: 3.2e-15, halfWidth: 2.9e-14, low: 7, high: 7, level: 0.95 },
      },
      0.95,
    );
    expect(meta(doc).get('replications')).toBe(2);
    expect(meta(doc).get('confidence_level_pct')).toBe(95);
    expect(doc.rows).toEqual([
      ['wipMean', 'core', 'L:wipMean', 'pcs', 2, 7, 0, 0, 7, 7],
      ['stopShare', 'core', 'L:stopShare', 'pct', 2, 10, 2, 15, -5, 25],
    ]);
  });

  it('Versuch: Rohdaten im Langformat, Replikation ab 1 wie in der Oberfläche', () => {
    const runs = [
      { replication: 1, kpis: { wipMean: 3 }, eventLogHash: 'b' },
      { replication: 0, kpis: { wipMean: 2 }, eventLogHash: 'a' },
    ];
    const doc = experimentRunsCsv(ctx(), frame, runs);
    expect(doc.rows.map((r) => [r[0], r[1], r[2], r[6]])).toEqual([
      [1, 'h:a', 'wipMean', 2],
      [2, 'h:b', 'wipMean', 3],
    ]);
    const csv = toCsv(doc, { delimiter: ';', decimal: ',' });
    expect(
      csv
        .slice(1)
        .split('\r\n')
        .filter((l) => l.startsWith('# ')),
    ).toHaveLength(doc.meta.length);
  });

  it('bildet Dateinamen mit Startwert, Replikationen und Modell-Hash', () => {
    expect(kpiCsvFileName(scenario, 'experiment_summary', 42, 5, '98802f74abcdef')).toBe(
      `${scenario.meta.id}_kpi_experiment_summary_seed42_n5_98802f74.csv`,
    );
  });
});
