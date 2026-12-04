import { create } from 'zustand';
import type { Scenario } from '../domain/schema/scenario';
import type { ReplicationResult } from '../sim/experiment/batch';
import { comparePaired, type PairedKpi } from '../sim/experiment/compare';
import {
  PoolCancelled,
  defaultPoolSize,
  runPool,
  type BatchWorkerLike,
  type PoolHandle,
} from '../sim/experiment/pool';
import { EXPERIMENT_CONFIDENCE } from './experiment-store';

export type ComparisonStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

/** Festgehaltene Variante A (nur im Arbeitsspeicher, A-63). */
export interface Baseline {
  readonly scenario: Scenario;
  /** Wanduhrzeit des Festhaltens (Date.now), zur Anzeige und zur Zuordnung der Ergebnisse. */
  readonly at: number;
}

export interface ComparisonConfig {
  readonly seed: number;
  readonly replications: number;
  readonly warmUpS: number;
  readonly runLengthS: number;
  /** Revision von Variante B beim Start; weicht sie ab, sind die Ergebnisse veraltet. */
  readonly revision: number;
  readonly baselineAt: number;
}

export interface ComparisonState {
  baseline: Baseline | undefined;
  status: ComparisonStatus;
  done: number;
  total: number;
  workers: number;
  runsA: readonly ReplicationResult[];
  runsB: readonly ReplicationResult[];
  result: Readonly<Record<string, PairedKpi>>;
  config: ComparisonConfig | undefined;
  error: string | undefined;
  /** Variante, in der der Fehler auftrat; die Oberfläche formatiert die Meldung (UI-Review M2). */
  errorVariant: 'A' | 'B' | undefined;
  elapsedMs: number;
  /** Hält den aktuellen Stand als Variante A fest (Kopie); verwirft frühere Ergebnisse. */
  capture(scenario: Scenario): void;
  clearBaseline(): void;
  /** Vergleicht Variante A mit dem übergebenen Stand (B) unter gemeinsamen Zufallszahlen. */
  start(current: Scenario, revision: number): void;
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
let wallClock: () => number = () => Date.now();
let poolSize: (replications: number) => number = (n) =>
  defaultPoolSize(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency, n);
let handle: PoolHandle | undefined;
let current: object | undefined;

/** Für Tests: Worker-Fabrik, Uhren und Pool-Größe setzen. */
export function configureComparisonStore(opts: {
  factory?: BatchWorkerFactory;
  clock?: () => number;
  wallClock?: () => number;
  poolSize?: (replications: number) => number;
}): void {
  if (opts.factory) factory = opts.factory;
  if (opts.clock) clock = opts.clock;
  if (opts.wallClock) wallClock = opts.wallClock;
  if (opts.poolSize) poolSize = opts.poolSize;
}

const initialRun = {
  status: 'idle' as ComparisonStatus,
  done: 0,
  total: 0,
  workers: 0,
  runsA: [] as readonly ReplicationResult[],
  runsB: [] as readonly ReplicationResult[],
  result: {},
  config: undefined,
  error: undefined,
  errorVariant: undefined,
  elapsedMs: 0,
};

function stopRunning() {
  const h = handle;
  handle = undefined;
  current = undefined;
  h?.cancel();
}

/**
 * Variantenvergleich (US-303): Variante A wird als Kopie festgehalten, der jeweils aktuelle
 * Stand ist Variante B. Beide laufen mit demselben Versuchsrahmen (Startwert, Replikationen,
 * Einschwingphase, Auswertungszeitraum von B), sodass Replikation r beider Varianten dieselben
 * Zufallszahlenströme (seed, r) nutzt (gemeinsame Zufallszahlen, Law 2015, Kap. 11).
 */
/** Fehler einer Replikation, der Variante A oder B zugeordnet. */
class VariantError extends Error {
  constructor(
    readonly variant: 'A' | 'B',
    message: string,
  ) {
    super(message);
  }
}

export const useComparisonStore = create<ComparisonState>()((set, get) => ({
  baseline: undefined,
  ...initialRun,
  capture(scenario) {
    stopRunning();
    set({ baseline: { scenario: structuredClone(scenario), at: wallClock() }, ...initialRun });
  },
  clearBaseline() {
    stopRunning();
    set({ baseline: undefined, ...initialRun });
  },
  start(scenarioB, revision) {
    const base = get().baseline;
    if (!base) return;
    stopRunning();
    const exp = scenarioB.experiment;
    const scenarioA: Scenario = { ...base.scenario, experiment: exp };
    const n = exp.replications;
    const size = Math.max(1, Math.min(poolSize(n), n));
    const token = {};
    current = token;
    const t0 = clock();
    set({
      ...initialRun,
      status: 'running',
      total: 2 * n,
      workers: size,
      config: {
        seed: exp.seed,
        replications: n,
        warmUpS: exp.warmUpS,
        runLengthS: exp.runLengthS,
        revision,
        baselineAt: base.at,
      },
    });
    const runVariant = (scenario: Scenario, offset: number, label: 'A' | 'B') => {
      if (current !== token) return Promise.reject(new PoolCancelled());
      const h = runPool({
        scenario,
        seed: exp.seed,
        replications: n,
        size,
        createWorker: factory,
        onProgress: (p) => {
          if (current === token) set({ done: offset + p.done });
        },
      });
      handle = h;
      // Fehlermeldung der betroffenen Variante zuordnen (z. B. nicht angebundener Andienpunkt in B)
      return h.done.catch((e: unknown) => {
        if (e instanceof PoolCancelled || !(e instanceof Error)) throw e;
        throw new VariantError(label, e.message);
      });
    };
    runVariant(scenarioA, 0, 'A')
      .then((runsA) => {
        if (current === token) set({ runsA });
        return runVariant(scenarioB, n, 'B').then((runsB) => ({ runsA, runsB }));
      })
      .then(
        ({ runsA, runsB }) => {
          if (current !== token) return;
          handle = undefined;
          current = undefined;
          set({
            status: 'done',
            runsB,
            result: comparePaired(runsA, runsB, EXPERIMENT_CONFIDENCE),
            elapsedMs: clock() - t0,
          });
        },
        (e: unknown) => {
          if (current !== token) return;
          handle = undefined;
          current = undefined;
          const cancelled = e instanceof PoolCancelled;
          set({
            status: cancelled ? 'cancelled' : 'error',
            runsA: [],
            error: cancelled ? undefined : e instanceof Error ? e.message : String(e),
            errorVariant: e instanceof VariantError ? e.variant : undefined,
            elapsedMs: clock() - t0,
          });
        },
      );
  },
  cancel() {
    handle?.cancel();
  },
  reset() {
    stopRunning();
    set({ baseline: undefined, ...initialRun });
  },
}));
