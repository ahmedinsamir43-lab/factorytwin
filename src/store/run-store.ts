import { create } from 'zustand';
import type { Scenario } from '../domain/schema/scenario';
import type { RunResult, Snapshot } from '../sim/model/factory-model';
import type { FromWorker, RunStatus, ToWorker } from '../sim/worker/protocol';

/** Minimale Worker-Schnittstelle, damit der Store ohne Browser testbar ist. */
export interface WorkerLike {
  postMessage(msg: ToWorker): void;
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null;
  terminate(): void;
}

export type WorkerFactory = () => WorkerLike;

const defaultFactory: WorkerFactory = () =>
  new Worker(new URL('../sim/worker/sim.worker.ts', import.meta.url), {
    type: 'module',
  });

export interface RunState {
  status: RunStatus | 'idle';
  speed: number;
  actualSpeed: number;
  snapshot: Snapshot | undefined;
  /** Wanduhrzeit (performance.now) beim Eintreffen des letzten Snapshots, für die Interpolation. */
  snapshotWallMs: number;
  result: RunResult | undefined;
  error: string | undefined;
  endTime: number;
  warmUpS: number;
  start(scenario: Scenario): void;
  play(): void;
  pause(): void;
  step(): void;
  runToEnd(): void;
  setSpeed(speed: number): void;
  reset(): void;
}

let worker: WorkerLike | undefined;
let factory: WorkerFactory = defaultFactory;
let wallClock: () => number = () => performance.now();

/** Für Tests: eigene Worker-Fabrik und Uhr setzen. */
export function configureRunStore(f: WorkerFactory, clock?: () => number): void {
  factory = f;
  if (clock) wallClock = clock;
}

export const useRunStore = create<RunState>()((set, get) => {
  const send = (msg: ToWorker) => {
    worker?.postMessage(msg);
  };
  const onMessage = (ev: MessageEvent<FromWorker>) => {
    const m = ev.data;
    switch (m.type) {
      case 'ready':
        set({ status: 'ready', endTime: m.endTime, warmUpS: m.warmUpS, error: undefined });
        break;
      case 'error':
        set({
          status: 'idle',
          error: [m.message, ...(m.issues ?? []).map((i) => `${i.path}: ${i.message}`)].join('\n'),
        });
        break;
      case 'snapshot':
        set({
          snapshot: m.snapshot,
          status: m.status,
          actualSpeed: m.actualSpeed,
          snapshotWallMs: wallClock(),
        });
        break;
      case 'finished':
        set({ result: m.result, status: 'finished' });
        break;
    }
  };
  return {
    status: 'idle',
    speed: 100,
    actualSpeed: 0,
    snapshot: undefined,
    snapshotWallMs: 0,
    result: undefined,
    error: undefined,
    endTime: 0,
    warmUpS: 0,
    start(scenario) {
      worker?.terminate();
      worker = factory();
      worker.onmessage = onMessage;
      set({ status: 'idle', snapshot: undefined, result: undefined, error: undefined });
      send({ type: 'init', scenario });
    },
    play() {
      send({ type: 'run', speed: get().speed });
    },
    pause() {
      send({ type: 'pause' });
    },
    step() {
      send({ type: 'step' });
    },
    runToEnd() {
      send({ type: 'runToEnd' });
    },
    setSpeed(speed) {
      set({ speed });
      send({ type: 'setSpeed', speed });
    },
    reset() {
      worker?.terminate();
      worker = undefined;
      set({
        status: 'idle',
        snapshot: undefined,
        result: undefined,
        error: undefined,
        actualSpeed: 0,
      });
    },
  };
});
