import { create } from 'zustand';
import type { Scenario } from '../domain/schema/scenario';
import type { ReplicationResult } from '../sim/experiment/batch';
import type { ConfidenceInterval } from '../sim/experiment/confidence';
import {
  PoolCancelled,
  defaultPoolSize,
  runPool,
  summarizeReplications,
  type BatchWorkerLike,
  type PoolHandle,
} from '../sim/experiment/pool';

export type ExperimentStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

/** Konfidenzniveau der Intervallschätzung je Kennzahl (A-62). */
export const EXPERIMENT_CONFIDENCE = 0.95;
/** Grenzen der Replikationsanzahl in der Oberfläche (A-62, Logistik-Review US-302). */
export const MIN_REPLICATIONS = 5;
/** Projektvorgabe für belastbare Intervalle (Validierungsvorgabe, docs/modellannahmen.md). */
export const RECOMMENDED_REPLICATIONS = 10;
export const MAX_REPLICATIONS = 100;

/** Rahmendaten des zuletzt gestarteten Versuchs, damit die Ergebnisse eindeutig zuzuordnen sind. */
export interface ExperimentConfig {
  readonly seed: number;
  readonly replications: number;
  readonly warmUpS: number;
  readonly runLengthS: number;
  /** Revision des Szenarios beim Start; weicht sie ab, sind die Ergebnisse veraltet. */
  readonly revision: number;
  /** Szenario beim Start, für die Metadaten des CSV-Exports (US-306). */
  readonly scenario: Scenario;
}

export interface ExperimentState {
  status: ExperimentStatus;
  done: number;
  total: number;
  workers: number;
  runs: readonly ReplicationResult[];
  summary: Readonly<Record<string, ConfidenceInterval>>;
  config: ExperimentConfig | undefined;
  error: string | undefined;
  elapsedMs: number;
  start(scenario: Scenario, revision: number): void;
  cancel(): void;
  reset(): void;
}

type BatchWorkerFactory = () => BatchWorkerLike;

const defaultFactory: BatchWorkerFactory = () =>
  new Worker(new URL('../sim/worker/batch.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as BatchWorkerLike;

let factory: BatchWorkerFactory = defaultFactory;
let clock: () => number = () => performance.now();
let poolSize: (replications: number) => number = (n) =>
  defaultPoolSize(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency, n);
let handle: PoolHandle | undefined;
/** Kennung des aktuellen Versuchs; Meldungen ersetzter Versuche werden verworfen. */
let current: object | undefined;

/** Für Tests: Worker-Fabrik, Uhr und Pool-Größe setzen. */
export function configureExperimentStore(opts: {
  factory?: BatchWorkerFactory;
  clock?: () => number;
  poolSize?: (replications: number) => number;
}): void {
  if (opts.factory) factory = opts.factory;
  if (opts.clock) clock = opts.clock;
  if (opts.poolSize) poolSize = opts.poolSize;
}

const initial = {
  status: 'idle' as ExperimentStatus,
  done: 0,
  total: 0,
  workers: 0,
  runs: [] as readonly ReplicationResult[],
  summary: {},
  config: undefined,
  error: undefined,
  elapsedMs: 0,
};

/**
 * Steuert einen Replikationsversuch (US-302): Start mit dem aktuellen Szenario, Fortschritt,
 * Abbruch und Konfidenzintervall je Kennzahl. Ein neuer Start bricht einen laufenden Versuch ab.
 */
export const useExperimentStore = create<ExperimentState>()((set) => ({
  ...initial,
  start(scenario, revision) {
    handle?.cancel();
    const { seed, replications, warmUpS, runLengthS } = scenario.experiment;
    const t0 = clock();
    const token = {};
    current = token;
    const size = Math.max(1, Math.min(poolSize(replications), replications));
    set({
      ...initial,
      status: 'running',
      total: replications,
      workers: size,
      config: { seed, replications, warmUpS, runLengthS, revision, scenario },
    });
    const h = runPool({
      scenario,
      seed,
      replications,
      size,
      createWorker: factory,
      onProgress: (p) => {
        if (current === token) set({ done: p.done, total: p.total, workers: p.workers });
      },
    });
    handle = h;
    h.done.then(
      (runs) => {
        if (current !== token) return;
        handle = undefined;
        set({
          status: 'done',
          runs,
          summary: summarizeReplications(runs, EXPERIMENT_CONFIDENCE),
          elapsedMs: clock() - t0,
        });
      },
      (e: unknown) => {
        if (current !== token) return;
        handle = undefined;
        const cancelled = e instanceof PoolCancelled;
        set({
          status: cancelled ? 'cancelled' : 'error',
          error: cancelled ? undefined : e instanceof Error ? e.message : String(e),
          elapsedMs: clock() - t0,
        });
      },
    );
  },
  cancel() {
    handle?.cancel();
  },
  reset() {
    const h = handle;
    handle = undefined;
    current = undefined;
    h?.cancel();
    set({ ...initial });
  },
}));
