import type { Scenario } from '../domain/schema/scenario';
import type { CsvCell, CsvDocument } from '../io/csv';
import type { ConfidenceInterval } from '../sim/experiment/confidence';
import { KPI_DEFS, VALIDATION_DEFS, type KpiDef } from './kpi-defs';

/** Kennung des Dateiformats; bei inkompatiblen Änderungen hochzählen (A-67). */
export const KPI_CSV_FORMAT = 'factorytwin-kpi-csv/1';

export type KpiGroup = 'core' | 'validation' | 'additional';

/** Kennzahl in der Exportreihenfolge: Kernkennzahlen, Validierung, weitere Modellgrößen. */
export interface KpiColumn {
  readonly key: string;
  readonly group: KpiGroup;
  readonly def: KpiDef | undefined;
}

/** Faktor von der Modellgröße zur Anzeigeeinheit: Anteile in %, sonst unverändert. */
export const exportScale = (c: KpiColumn) => (c.def?.format === 'pct' ? 100 : 1);

/**
 * Einheit weiterer Modellgrößen ohne Kennzahldefinition, aus der Namenskonvention abgeleitet.
 * Ohne Endung: Anzahl bzw. Anteil als Bruch von 0 bis 1.
 */
export function additionalUnit(key: string): string {
  if (key.endsWith('Min')) return 'min';
  if (key.endsWith('Km')) return 'km';
  if (key.endsWith('PerH')) return '1/h';
  return '';
}

/** Alle vorkommenden Kennzahlen in fester Reihenfolge; nur Schlüssel aus `present`. */
export function kpiColumns(present: ReadonlySet<string>): KpiColumn[] {
  const known = new Set([...KPI_DEFS, ...VALIDATION_DEFS].map((d) => d.key));
  return [
    ...KPI_DEFS.filter((d) => present.has(d.key)).map((def) => ({
      key: def.key,
      group: 'core' as const,
      def,
    })),
    ...VALIDATION_DEFS.filter((d) => present.has(d.key)).map((def) => ({
      key: def.key,
      group: 'validation' as const,
      def,
    })),
    ...[...present]
      .filter((k) => !known.has(k))
      .sort()
      .map((key) => ({ key, group: 'additional' as const, def: undefined })),
  ];
}

export interface ExportContext {
  readonly scenario: Scenario;
  /** SHA-256 der kanonischen Szenariodarstellung (`io/scenario-hash`). */
  readonly scenarioHash: string;
  /** Zeitpunkt des Exports (ISO 8601). */
  readonly exportedAt: string;
  /** Bezeichnung in der Oberflächensprache; für weitere Modellgrößen leer. */
  readonly label: (c: KpiColumn) => string;
  /** Einheit in der Oberflächensprache. */
  readonly unit: (c: KpiColumn) => string;
}

export interface RunFrame {
  readonly seed: number;
  readonly warmUpS: number;
  readonly runLengthS: number;
}

function baseMeta(
  ctx: ExportContext,
  kind: string,
  frame: RunFrame,
  replications: number,
): [string, CsvCell][] {
  return [
    ['format', KPI_CSV_FORMAT],
    ['export', kind],
    ['exported_at', ctx.exportedAt],
    ['scenario_id', ctx.scenario.meta.id],
    ['scenario_name', ctx.scenario.meta.name],
    ['scenario_sha256', ctx.scenarioHash],
    ['seed', frame.seed],
    ['replications', replications],
    ['warm_up_s', frame.warmUpS],
    ['run_length_s', frame.runLengthS],
    // Lauflänge = Auswertungszeitraum nach der Einschwingphase (Simulationsende = warmUpS + runLengthS)
    ['evaluation_period_h', frame.runLengthS / 3600],
  ];
}

const describe = (ctx: ExportContext, c: KpiColumn): CsvCell[] => [
  c.key,
  c.group,
  ctx.label(c),
  ctx.unit(c),
];

/** Einzellauf: eine Zeile je Kennzahl (Replikation 0 der Zufallszahlenströme). */
export function singleRunCsv(
  ctx: ExportContext,
  frame: RunFrame,
  run: { readonly kpis: Readonly<Record<string, number>>; readonly eventLogHash: string },
): CsvDocument {
  const cols = kpiColumns(new Set(Object.keys(run.kpis)));
  return {
    meta: [
      ...baseMeta(ctx, 'single_run', frame, 1),
      ['replication', 0],
      ['event_log_hash', run.eventLogHash],
    ],
    header: ['key', 'group', 'label', 'unit', 'value'],
    rows: cols.map((c) => {
      const v = run.kpis[c.key];
      return [...describe(ctx, c), v === undefined ? undefined : v * exportScale(c)];
    }),
  };
}

export interface ReplicationRow {
  readonly replication: number;
  readonly kpis: Readonly<Record<string, number>>;
  readonly eventLogHash: string;
}

/** Versuch, Zusammenfassung: Mittelwert, Standardabweichung und Konfidenzintervall je Kennzahl. */
export function experimentSummaryCsv(
  ctx: ExportContext,
  frame: RunFrame,
  runs: readonly ReplicationRow[],
  summary: Readonly<Record<string, ConfidenceInterval>>,
  level: number,
): CsvDocument {
  const cols = kpiColumns(new Set(Object.keys(summary)));
  return {
    meta: [...baseMeta(ctx, 'experiment_summary', frame, runs.length), ['confidence_level', level]],
    header: [
      'key',
      'group',
      'label',
      'unit',
      'n',
      'mean',
      'sd',
      'ci_half_width',
      'ci_low',
      'ci_high',
    ],
    rows: cols.flatMap((c) => {
      const ci = summary[c.key];
      if (!ci) return [];
      const k = exportScale(c);
      return [
        [
          ...describe(ctx, c),
          ci.n,
          ci.mean * k,
          ci.sd * k,
          ci.halfWidth * k,
          ci.low * k,
          ci.high * k,
        ],
      ];
    }),
  };
}

/** Versuch, Rohdaten im Langformat: eine Zeile je Replikation und Kennzahl. */
export function experimentRunsCsv(
  ctx: ExportContext,
  frame: RunFrame,
  runs: readonly ReplicationRow[],
): CsvDocument {
  const cols = kpiColumns(new Set(runs.flatMap((r) => Object.keys(r.kpis))));
  const sorted = [...runs].sort((a, b) => a.replication - b.replication);
  return {
    meta: baseMeta(ctx, 'experiment_replications', frame, runs.length),
    header: ['replication', 'event_log_hash', 'key', 'group', 'label', 'unit', 'value'],
    rows: sorted.flatMap((r) =>
      cols.map((c) => {
        const v = r.kpis[c.key];
        return [
          r.replication,
          r.eventLogHash,
          ...describe(ctx, c),
          v === undefined ? undefined : v * exportScale(c),
        ];
      }),
    ),
  };
}

/** Dateiname, z. B. `demo-cockpit_kennzahlen_einzellauf_seed42.csv`. */
export function kpiCsvFileName(
  scenario: Scenario,
  kind: 'single_run' | 'experiment_summary' | 'experiment_replications',
  seed: number,
): string {
  return `${scenario.meta.id}_kpi_${kind}_seed${String(seed)}.csv`;
}
