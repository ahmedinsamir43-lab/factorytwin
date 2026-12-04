import type { Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from '../model/factory-model';
import type { TimeSeriesResult } from '../model/series';

/**
 * Verlauf der Hauptlinie ab Kalenderbeginn für das Welch-Verfahren (US-307): Rasterzeitpunkte,
 * kumulierte Ausbringung und Umlaufbestand. Nur die erste Linie, wie die Kennzahlen ohne Präfix.
 */
export interface ReplicationTrace {
  readonly intervalS: number;
  readonly t: readonly number[];
  readonly done: readonly number[];
  readonly wip: readonly number[];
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

/** Verlauf der ersten Linie aus den Zeitreihen eines Laufs. */
export function traceOf(series: TimeSeriesResult, lineId: string | undefined): ReplicationTrace {
  return {
    intervalS: series.intervalS,
    t: series.t,
    done: lineId === undefined ? [] : (series.values[`done:${lineId}`] ?? []),
    wip: lineId === undefined ? [] : (series.values[`wip:${lineId}`] ?? []),
  };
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
  return {
    replication,
    kpis: r.kpis,
    eventLogHash: r.eventLogHash,
    eventCount: r.eventCount,
    trace: traceOf(r.series, scenario.lines[0]?.id),
  };
}
