import type { Scenario } from '../domain/schema/scenario';
import type { CsvCell, CsvDocument } from '../io/csv';
import type { ConfidenceInterval } from '../sim/experiment/confidence';
import { KPI_DEFS, VALIDATION_DEFS, type KpiDef } from './kpi-defs';

/** Kennung des Dateiformats; bei inkompatiblen Änderungen hochzählen (A-67). */
export const KPI_CSV_FORMAT = 'factorytwin-kpi-csv/1';

export type KpiGroup = 'core' | 'validation' | 'additional';

/** Einheit einer Exportzeile als sprachneutraler Code; die Oberfläche übersetzt ihn. */
export type UnitCode =
  | 'pct'
  | 'min'
  | 's'
  | 'h'
  | 'km'
  | 'perH'
  | 'pcsPerH'
  | 'pcsPerPersonH'
  | 'eur'
  | 'eurPerPcs'
  | 'lt'
  | 'le'
  | 'pcs'
  | 'count';

/** Kennzahl in der Exportreihenfolge: Kernkennzahlen, Validierung, weitere Modellgrößen. */
export interface KpiColumn {
  readonly key: string;
  readonly group: KpiGroup;
  readonly def: KpiDef | undefined;
  readonly unit: UnitCode;
}

/** Faktor von der Modellgröße zur Exporteinheit: Anteile in %, sonst unverändert. */
export const exportScale = (c: KpiColumn) => (c.unit === 'pct' ? 100 : 1);

const DEF_UNIT: Readonly<Record<string, UnitCode>> = {
  '%': 'pct',
  'unit.min': 'min',
  'unit.km': 'km',
  'unit.pcsPerH': 'pcsPerH',
  'unit.pcs': 'pcs',
  'unit.lt': 'lt',
  '': 'count',
};

function defUnit(def: KpiDef): UnitCode {
  return def.format === 'pct' ? 'pct' : (DEF_UNIT[def.unit] ?? 'count');
}

/**
 * Einheit weiterer Modellgrößen ohne Kennzahldefinition (A-67, UI-Review US-306 H1): explizite
 * Zuordnung über die Namensendung der Modellgrößen; Anteile wie die Kernkennzahlen in %.
 * Reihenfolge von spezifisch nach allgemein.
 */
export function additionalUnit(key: string): UnitCode {
  const name = key.slice(key.lastIndexOf('.') + 1);
  const rules: readonly (readonly [RegExp, UnitCode])[] = [
    [/(utilization|Share|^fillMean|^fillMax)$/, 'pct'],
    [/^costEurPerUnit$|^logisticsCostEurPerUnit$/, 'eurPerPcs'],
    [/^costEur$/, 'eur'],
    [/^outputPerPersonH$/, 'pcsPerPersonH'],
    [/^throughputPer(Operating)?H$/, 'pcsPerH'],
    [/PerH$/, 'perH'],
    [/Min$/, 'min'],
    [/Km$/, 'km'],
    [/^(operatingH|paidH)$/, 'h'],
    [/S$/, 's'],
    [/LT$/, 'lt'],
    [/LE$/, 'le'],
    [/^finishedUnits$/, 'pcs'],
  ];
  return rules.find(([re]) => re.test(name))?.[1] ?? 'count';
}

/**
 * Kennzahlen in fester Reihenfolge; nur Schlüssel aus `present`. Weitere Modellgrößen nur mit
 * `all` (Rohwerte des Modells, standardmäßig aus).
 */
export function kpiColumns(present: ReadonlySet<string>, all = false): KpiColumn[] {
  const known = new Set([...KPI_DEFS, ...VALIDATION_DEFS].map((d) => d.key));
  const ofDef = (group: KpiGroup) => (def: KpiDef) => ({
    key: def.key,
    group,
    def,
    unit: defUnit(def),
  });
  return [
    ...KPI_DEFS.filter((d) => present.has(d.key)).map(ofDef('core')),
    ...VALIDATION_DEFS.filter((d) => present.has(d.key)).map(ofDef('validation')),
    ...(all
      ? [...present]
          .filter((k) => !known.has(k))
          .sort()
          .map((key) => ({
            key,
            group: 'additional' as const,
            def: undefined,
            unit: additionalUnit(key),
          }))
      : []),
  ];
}

export interface ExportContext {
  readonly scenario: Scenario;
  /** SHA-256 des Modells ohne Versuchseinstellungen (`experiment`). */
  readonly modelHash: string;
  /** SHA-256 des vollständigen Szenarios einschließlich Versuchseinstellungen. */
  readonly scenarioHash: string;
  /** Zeitpunkt des Exports (ISO 8601). */
  readonly exportedAt: string;
  /** Weitere Modellgrößen (Rohwerte) mit ausgeben. */
  readonly all: boolean;
  /** Bezeichnung in der Oberflächensprache; für weitere Modellgrößen ggf. leer. */
  readonly label: (c: KpiColumn) => string;
  /** Einheit in der Oberflächensprache. */
  readonly unit: (c: KpiColumn) => string;
}

export interface RunFrame {
  readonly seed: number;
  readonly warmUpS: number;
  readonly runLengthS: number;
}

/** Ereignisprotokoll-Hash mit Präfix, damit Tabellenkalkulationen ihn nicht als Zahl lesen. */
export const logHashCell = (h: string) => `h:${h}`;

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
    ['call_off', ctx.scenario.inbound?.callOffSchedule?.source ?? ''],
    ['model_sha256', ctx.modelHash],
    ['scenario_sha256', ctx.scenarioHash],
    ['seed', frame.seed],
    ['replications', replications],
    ['warm_up_s', frame.warmUpS],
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

/** Einzellauf: eine Zeile je Kennzahl; entspricht Replikation 1 des Versuchs. */
export function singleRunCsv(
  ctx: ExportContext,
  frame: RunFrame,
  run: { readonly kpis: Readonly<Record<string, number>>; readonly eventLogHash: string },
): CsvDocument {
  const cols = kpiColumns(new Set(Object.keys(run.kpis)), ctx.all);
  return {
    meta: [
      ...baseMeta(ctx, 'single_run', frame, 1),
      ['replication', 1],
      ['event_log_hash', logHashCell(run.eventLogHash)],
    ],
    header: ['key', 'group', 'label', 'unit', 'value'],
    rows: cols.map((c) => {
      const v = run.kpis[c.key];
      return [...describe(ctx, c), v === undefined ? undefined : v * exportScale(c)];
    }),
  };
}

export interface ReplicationRow {
  /** Index der Zufallszahlenströme ab 0; ausgegeben wird die Nummer ab 1 wie in der Oberfläche. */
  readonly replication: number;
  readonly kpis: Readonly<Record<string, number>>;
  readonly eventLogHash: string;
}

/** Gleitkommarauschen einer Streuung relativ zum Mittelwert als 0 ausgeben. */
const denoise = (x: number, mean: number) => (Math.abs(x) <= 1e-9 * Math.abs(mean) ? 0 : x);

/** Versuch, Zusammenfassung: Mittelwert, Standardabweichung und Konfidenzintervall je Kennzahl. */
export function experimentSummaryCsv(
  ctx: ExportContext,
  frame: RunFrame,
  runs: readonly ReplicationRow[],
  summary: Readonly<Record<string, ConfidenceInterval>>,
  level: number,
): CsvDocument {
  const cols = kpiColumns(new Set(Object.keys(summary)), ctx.all);
  return {
    meta: [
      ...baseMeta(ctx, 'experiment_summary', frame, runs.length),
      ['confidence_level_pct', level * 100],
    ],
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
          denoise(ci.sd, ci.mean) * k,
          denoise(ci.halfWidth, ci.mean) * k,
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
  const cols = kpiColumns(new Set(runs.flatMap((r) => Object.keys(r.kpis))), ctx.all);
  const sorted = [...runs].sort((a, b) => a.replication - b.replication);
  return {
    meta: baseMeta(ctx, 'experiment_replications', frame, runs.length),
    header: ['replication', 'event_log_hash', 'key', 'group', 'label', 'unit', 'value'],
    rows: sorted.flatMap((r) =>
      cols.map((c) => {
        const v = r.kpis[c.key];
        return [
          r.replication + 1,
          logHashCell(r.eventLogHash),
          ...describe(ctx, c),
          v === undefined ? undefined : v * exportScale(c),
        ];
      }),
    ),
  };
}

/**
 * Dateiname mit Seed, Replikationen und Modell-Hash (8 Zeichen), z. B.
 * `demo-cockpit_kpi_experiment_summary_seed2026_n5_98802f74.csv`.
 */
export function kpiCsvFileName(
  scenario: Scenario,
  kind: 'single_run' | 'experiment_summary' | 'experiment_replications',
  seed: number,
  replications: number,
  modelHash: string,
): string {
  return `${scenario.meta.id}_kpi_${kind}_seed${String(seed)}_n${String(replications)}_${modelHash.slice(0, 8)}.csv`;
}
