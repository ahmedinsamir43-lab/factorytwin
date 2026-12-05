import type { Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from '../model/factory-model';
import type { TimeSeriesResult } from '../model/series';

/**
 * Verlauf ab Kalenderbeginn für das Welch-Verfahren (US-307): Rasterzeitpunkte, kumulierte
 * Ausbringung und Umlaufbestand der Hauptlinie (erste Linie, wie die Kennzahlen ohne Präfix) sowie
 * die Bestände der Kanban-Kreise, die deutlich länger einschwingen als die getaktete Linie
 * (UI-Review US-307 K1): Vollgut-LT in Supermärkten und Linienregalen, Leergut-LT auf
 * Leergutplätzen, jeweils summiert über alle Objekte dieses Typs.
 */
export interface ReplicationTrace {
  readonly intervalS: number;
  readonly t: readonly number[];
  readonly done: readonly number[];
  readonly wip: readonly number[];
  /** Summenbestände je Bereich; fehlt der Bereich im Szenario, fehlt der Eintrag. */
  readonly stocks?: Readonly<Partial<Record<TraceStock, readonly number[]>>>;
}

/** Bestandsmerkmale des Verlaufs. */
export type TraceStock = 'supermarket' | 'lineRack' | 'empties';

/** Summiert die Reihen mit Präfix `prefix` über die Objekte, für die `keep` gilt. */
function sumSeries(
  series: TimeSeriesResult,
  prefix: string,
  keep: (id: string) => boolean,
): number[] | undefined {
  let out: number[] | undefined;
  for (const [key, v] of Object.entries(series.values)) {
    if (!key.startsWith(prefix) || !keep(key.slice(prefix.length))) continue;
    out ??= series.t.map(() => 0);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (v[i] ?? 0);
  }
  return out;
}

/**
 * Verlauf aus den Zeitreihen eines Laufs. Ohne `typeOf` (Objektart je ID) entfallen die
 * Bestände von Supermarkt und Linienregal.
 */
export function traceOf(
  series: TimeSeriesResult,
  lineId: string | undefined,
  typeOf?: (id: string) => string | undefined,
): ReplicationTrace {
  const stocks: Partial<Record<TraceStock, number[]>> = {};
  if (typeOf) {
    const sm = sumSeries(series, 'slots:', (id) => typeOf(id) === 'supermarket');
    const lr = sumSeries(series, 'slots:', (id) => typeOf(id) === 'lineRack');
    if (sm) stocks.supermarket = sm;
    if (lr) stocks.lineRack = lr;
  }
  const em = sumSeries(series, 'empties:', () => true);
  if (em) stocks.empties = em;
  return {
    intervalS: series.intervalS,
    t: series.t,
    done: lineId === undefined ? [] : (series.values[`done:${lineId}`] ?? []),
    wip: lineId === undefined ? [] : (series.values[`wip:${lineId}`] ?? []),
    stocks,
  };
}

/** Ergebnis einer Replikation für die Versuchsauswertung (US-302). */
export interface ReplicationResult {
  readonly replication: number;
  readonly kpis: Readonly<Record<string, number>>;
  /** Prüfsumme des Ereignisprotokolls: belegt Reproduzierbarkeit unabhängig vom Worker. */
  readonly eventLogHash: string;
  readonly eventCount: number;
  readonly trace?: ReplicationTrace;
}

/**
 * Führt Replikation `replication` vollständig aus. Sie nutzt die Zufallszahlenströme
 * RngStreams(seed, replication), ist also unabhängig davon, in welchem Worker und in welcher
 * Reihenfolge sie läuft (unabhängige Replikationen: Law 2015, Abschn. 9.5.2). Gleiche (seed, r)
 * für zwei Varianten ergeben gemeinsame Zufallszahlen für US-303 (Law 2015, Kap. 11).
 */
export function runReplication(
  scenario: Scenario,
  seed: number,
  replication: number,
): ReplicationResult {
  const model = new FactoryModel(scenario, new RngStreams(seed, replication));
  const r = model.run();
  const types = new Map(scenario.layout.objects.map((o) => [o.id, o.type] as const));
  return {
    replication,
    kpis: r.kpis,
    eventLogHash: r.eventLogHash,
    eventCount: r.eventCount,
    trace: traceOf(r.series, scenario.lines[0]?.id, (id) => types.get(id)),
  };
}
