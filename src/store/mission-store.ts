import { create } from 'zustand';
import type { Scenario } from '../domain/schema/scenario';
import { newViolations } from '../game/constraints';
import { prepareBaseline } from '../game/costs';
import { evaluateMission, type MissionEvaluation } from '../game/evaluate';
import type { Mission } from '../game/mission';
import { missionById } from '../game/missions';
import type { ReplicationResult } from '../sim/experiment/batch';
import {
  PoolCancelled,
  defaultPoolSize,
  runPool,
  type BatchWorkerLike,
  type PoolHandle,
} from '../sim/experiment/pool';
import { useScenarioStore } from './scenario-store';

export type MissionStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

export interface MissionState {
  mission: Mission | undefined;
  /** Ausgangslage der Mission (Demo-Szenario mit Kostensätzen und Störereignissen der Mission). */
  baseline: Scenario | undefined;
  /** Replikationen der Ausgangslage; einmal je Mission gerechnet und wiederverwendet. */
  baseRuns: readonly ReplicationResult[] | undefined;
  status: MissionStatus;
  phase: 'baseline' | 'candidate' | undefined;
  done: number;
  total: number;
  evaluation: MissionEvaluation | undefined;
  /** Revision des Szenarios, für die die Bewertung gilt; abweichend = veraltet. */
  evaluatedRevision: number | undefined;
  error: string | undefined;
  /** Bester Score je Mission in dieser Sitzung (nur bestandene Prüfungen). */
  best: Readonly<Record<string, number>>;
  /** Mission starten: Ausgangslage laden, Restriktionen im Editor erzwingen. */
  start(id: string, demo: Scenario): void;
  /** Aktuellen Planungsstand gegen die Ausgangslage prüfen (gemeinsame Zufallszahlen). */
  check(current: Scenario, revision: number): void;
  cancel(): void;
  /** Mission beenden; der Planungsstand bleibt geladen, die Restriktionen entfallen. */
  abort(): void;
}

type BatchWorkerFactory = () => BatchWorkerLike;

const defaultFactory: BatchWorkerFactory = () =>
  new Worker(new URL('../sim/worker/batch.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as BatchWorkerLike;

let factory: BatchWorkerFactory = defaultFactory;
let poolSize: (replications: number) => number = (n) =>
  defaultPoolSize(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency, n);
let handle: PoolHandle | undefined;
let current: object | undefined;

/** Für Tests: Worker-Fabrik und Pool-Größe setzen. */
export function configureMissionStore(opts: {
  factory?: BatchWorkerFactory;
  poolSize?: (replications: number) => number;
}): void {
  if (opts.factory) factory = opts.factory;
  if (opts.poolSize) poolSize = opts.poolSize;
}

function stopRunning() {
  const h = handle;
  handle = undefined;
  current = undefined;
  h?.cancel();
}

const initialRun = {
  status: 'idle' as MissionStatus,
  phase: undefined,
  done: 0,
  total: 0,
  evaluation: undefined,
  evaluatedRevision: undefined,
  error: undefined,
};

/**
 * Missionen (US-402, ADR-0017). Beim Start wird die Ausgangslage geladen und eine Prüfung in
 * den Szenario-Store eingehängt, die jede Änderung verwirft, die eine Restriktion neu verletzt.
 * Die Zielprüfung rechnet Ausgangslage und Planungsstand mit denselben (seed, r), damit relative
 * Ziele über gepaarte Differenzen geprüft werden (Law 2015, Kap. 11).
 */
export const useMissionStore = create<MissionState>()((set, get) => ({
  mission: undefined,
  baseline: undefined,
  baseRuns: undefined,
  best: {},
  ...initialRun,

  start(id, demo) {
    const mission = missionById(id);
    if (!mission) return;
    stopRunning();
    const baseline = prepareBaseline(demo, mission);
    const scenarios = useScenarioStore.getState();
    scenarios.load(structuredClone(baseline));
    scenarios.setGuard((prev, next) => newViolations(mission, baseline, prev, next));
    set({ mission, baseline, baseRuns: undefined, ...initialRun });
  },

  check(candidate, revision) {
    const { mission, baseline } = get();
    if (!mission || !baseline) return;
    stopRunning();
    const exp = baseline.experiment;
    const n = exp.replications;
    const size = Math.max(1, Math.min(poolSize(n), n));
    const token = {};
    current = token;
    const cached = get().baseRuns;
    set({ ...initialRun, status: 'running', total: cached ? n : 2 * n });
    const run = (scenario: Scenario, phase: 'baseline' | 'candidate', offset: number) => {
      if (current !== token) return Promise.reject(new PoolCancelled());
      set({ phase });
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
      return h.done;
    };
    const base = cached
      ? Promise.resolve(cached)
      : run(baseline, 'baseline', 0).then((runs) => {
          if (current === token) set({ baseRuns: runs });
          return runs;
        });
    base
      .then((baseRuns) =>
        run(candidate, 'candidate', cached ? 0 : n).then((candRuns) => ({ baseRuns, candRuns })),
      )
      .then(
        ({ baseRuns, candRuns }) => {
          if (current !== token) return;
          handle = undefined;
          current = undefined;
          const evaluation = evaluateMission(
            mission,
            baseline,
            candidate,
            baseRuns.map((r) => r.kpis),
            candRuns.map((r) => r.kpis),
          );
          const prev = get().best[mission.id];
          set({
            status: 'done',
            phase: undefined,
            evaluation,
            evaluatedRevision: revision,
            best:
              evaluation.passed && (prev === undefined || evaluation.score.total > prev)
                ? { ...get().best, [mission.id]: evaluation.score.total }
                : get().best,
          });
        },
        (e: unknown) => {
          if (current !== token) return;
          handle = undefined;
          current = undefined;
          const cancelled = e instanceof PoolCancelled;
          set({
            status: cancelled ? 'cancelled' : 'error',
            phase: undefined,
            error: cancelled ? undefined : e instanceof Error ? e.message : String(e),
          });
        },
      );
  },

  cancel() {
    handle?.cancel();
  },

  abort() {
    stopRunning();
    if (get().mission) useScenarioStore.getState().setGuard(undefined);
    set({ mission: undefined, baseline: undefined, baseRuns: undefined, ...initialRun });
  },
}));
