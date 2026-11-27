import { RngStreams } from '../core/rng';
import { confidenceInterval, type ConfidenceInterval } from './confidence';

export interface ReplicationConfig {
  readonly seed: number;
  readonly replications: number;
  readonly confidenceLevel?: number;
}

/** Ein Modelllauf: erhält die Zufallszahlenströme seiner Replikation und liefert Kennzahlen. */
export type ReplicationRun = (
  streams: RngStreams,
  replication: number,
) => Readonly<Record<string, number>>;

export interface ExperimentSummary {
  readonly runs: readonly Readonly<Record<string, number>>[];
  readonly summary: Readonly<Record<string, ConfidenceInterval>>;
}

/**
 * Führt unabhängige Replikationen aus. Replikation r nutzt RngStreams(seed, r); damit sind
 * Varianten mit gleichem Seed automatisch über gemeinsame Zufallszahlen gekoppelt.
 */
export function runReplications(run: ReplicationRun, config: ReplicationConfig): ExperimentSummary {
  if (!Number.isInteger(config.replications) || config.replications < 2) {
    throw new RangeError('Es sind mindestens 2 Replikationen erforderlich.');
  }
  const runs: Readonly<Record<string, number>>[] = [];
  for (let r = 0; r < config.replications; r++) runs.push(run(new RngStreams(config.seed, r), r));
  const keys = Object.keys(runs[0] ?? {});
  const summary: Record<string, ConfidenceInterval> = {};
  for (const key of keys) {
    summary[key] = confidenceInterval(
      runs.map((res) => {
        const v = res[key];
        if (v === undefined) throw new Error(`Kennzahl ${key} fehlt in einer Replikation.`);
        return v;
      }),
      config.confidenceLevel ?? 0.95,
    );
  }
  return { runs, summary };
}
