import type { Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from '../model/factory-model';

/** Ergebnis einer Replikation für die Versuchsauswertung (US-302). */
export interface ReplicationResult {
  readonly replication: number;
  readonly kpis: Readonly<Record<string, number>>;
  /** Prüfsumme des Ereignisprotokolls: belegt Reproduzierbarkeit unabhängig vom Worker. */
  readonly eventLogHash: string;
  readonly eventCount: number;
}

/**
 * Führt Replikation `replication` vollständig aus. Sie nutzt die Zufallszahlenströme
 * RngStreams(seed, replication), ist also unabhängig davon, in welchem Worker und in welcher
 * Reihenfolge sie läuft (Law 2015, Kap. 9.4; gemeinsame Zufallszahlen für US-303).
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
  };
}
