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

const ctx: ExportContext = {
  scenario,
  scenarioHash: 'ab'.repeat(32),
  exportedAt: '2026-12-04T10:00:00.000Z',
  label: (c) => (c.def ? `L:${c.key}` : ''),
  unit: (c) => (c.def ? c.def.unit : additionalUnit(c.key)),
};
const frame = { seed: 42, warmUpS: 3600, runLengthS: 86400 };
const meta = (doc: { meta: readonly (readonly [string, unknown])[] }) => new Map(doc.meta);

describe('Kennzahlen-CSV (US-306)', () => {
  it('ordnet Kern-, Validierungs- und weitere Kennzahlen in fester Reihenfolge', () => {
    const cols = kpiColumns(new Set(['zeta', 'littleDeviation', 'wipMean', 'throughputPerH']));
    expect(cols.map((c) => [c.key, c.group])).toEqual([
      ['throughputPerH', 'core'],
      ['wipMean', 'core'],
      ['littleDeviation', 'validation'],
      ['zeta', 'additional'],
    ]);
  });

  it('leitet Einheiten weiterer Größen aus der Namenskonvention ab', () => {
    expect(additionalUnit('stopStaffingMin')).toBe('min');
    expect(additionalUnit('forklift.distanceKm')).toBe('km');
    expect(additionalUnit('forklift.ordersPerH')).toBe('1/h');
    expect(additionalUnit('finishedUnits')).toBe('');
  });

  it('Einzellauf: Metadaten und Werte in Anzeigeeinheit (Anteile in %)', () => {
    const doc = singleRunCsv(ctx, frame, {
      kpis: { throughputPerH: 30.5, stopShare: 0.125, finishedUnits: 700 },
      eventLogHash: '0badc0de',
    });
    const m = meta(doc);
    expect(m.get('scenario_sha256')).toBe(ctx.scenarioHash);
    expect(m.get('seed')).toBe(42);
    expect(m.get('replications')).toBe(1);
    expect(m.get('event_log_hash')).toBe('0badc0de');
    expect(m.get('evaluation_period_h')).toBe(24);
    expect(m.get('format')).toBe('factorytwin-kpi-csv/1');
    expect(doc.rows).toEqual([
      ['throughputPerH', 'core', 'L:throughputPerH', 'unit.pcsPerH', 30.5],
      ['stopShare', 'core', 'L:stopShare', '%', 12.5],
      ['finishedUnits', 'additional', '', '', 700],
    ]);
  });

  it('Versuch: Zusammenfassung mit KI in Anzeigeeinheit und ungekapptem unteren Rand', () => {
    const runs = [0, 1].map((replication) => ({
      replication,
      kpis: { stopShare: 0.1 },
      eventLogHash: String(replication),
    }));
    const doc = experimentSummaryCsv(
      ctx,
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
      },
      0.95,
    );
    expect(meta(doc).get('replications')).toBe(2);
    expect(meta(doc).get('confidence_level')).toBe(0.95);
    expect(doc.header).toContain('ci_low');
    expect(doc.rows).toEqual([['stopShare', 'core', 'L:stopShare', '%', 2, 10, 2, 15, -5, 25]]);
  });

  it('Versuch: Rohdaten im Langformat, sortiert nach Replikation', () => {
    const runs = [
      { replication: 1, kpis: { wipMean: 3 }, eventLogHash: 'b' },
      { replication: 0, kpis: { wipMean: 2 }, eventLogHash: 'a' },
    ];
    const doc = experimentRunsCsv(ctx, frame, runs);
    expect(doc.rows.map((r) => [r[0], r[1], r[2], r[6]])).toEqual([
      [0, 'a', 'wipMean', 2],
      [1, 'b', 'wipMean', 3],
    ]);
    const csv = toCsv(doc, { delimiter: ';', decimal: ',' });
    expect(
      csv
        .slice(1)
        .split('\r\n')
        .filter((l) => l.startsWith('# ')),
    ).toHaveLength(doc.meta.length);
  });

  it('bildet sprechende Dateinamen', () => {
    expect(kpiCsvFileName(scenario, 'single_run', 42)).toBe(
      `${scenario.meta.id}_kpi_single_run_seed42.csv`,
    );
  });
});
