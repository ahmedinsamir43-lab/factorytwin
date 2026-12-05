import { create } from 'zustand';
import type { Scenario } from '../domain/schema/scenario';
import type { RunResult, Snapshot } from '../sim/model/factory-model';
import type { FromWorker, RunStatus, ToWorker } from '../sim/worker/protocol';

/** Minimale Worker-Schnittstelle, damit der Store ohne Browser testbar ist. */
export interface WorkerLike {
  postMessage(msg: ToWorker): void;
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null;
  onerror?: ((ev: ErrorEvent) => void) | null;
  terminate(): void;
}

export type WorkerFactory = () => WorkerLike;

const defaultFactory: WorkerFactory = () =>
  new Worker(new URL('../sim/worker/sim.worker.ts', import.meta.url), {
    type: 'module',
  });

/** Ursache des aktuellen bzw. zuletzt beobachteten Bandstillstands (Befund H4). */
export interface StopInfo {
  readonly cause: 'missingPart' | 'failure' | 'staffing' | 'overrun';
  readonly station: string;
  readonly parts: readonly string[];
}

/** Mindestanzeigedauer eines Stillstandshinweises in ms Wanduhrzeit. */
export const STOP_HOLD_MS = 1500;

export function stopInfoOf(snapshot: Snapshot): StopInfo | undefined {
  const line = snapshot.lines[0];
  if (!line?.stopped) return undefined;
  // Ursache nach derselben Regel wie die Verbuchung in der Simulation (Befund K1).
  if (line.stop)
    return { cause: line.stop.cause, station: line.stop.station, parts: line.stop.parts };
  const missing = line.waitingFor.find((w) => w.state === 'missingPart');
  if (missing) return { cause: 'missingPart', station: missing.station, parts: missing.parts };
  const down = line.waitingFor.find((w) => w.state === 'down');
  if (down) return { cause: 'failure', station: down.station, parts: [] };
  const unstaffed = line.waitingFor.find((w) => w.state === 'unstaffed');
  if (unstaffed) return { cause: 'staffing', station: unstaffed.station, parts: [] };
  const working = line.waitingFor[0];
  return working ? { cause: 'overrun', station: working.station, parts: [] } : undefined;
}

export interface RunState {
  status: RunStatus | 'idle';
  speed: number;
  actualSpeed: number;
  snapshot: Snapshot | undefined;
  /** Wanduhrzeit (performance.now) beim Eintreffen des letzten Snapshots, für die Interpolation. */
  snapshotWallMs: number;
  result: RunResult | undefined;
  /** Szenario, mit dem der aktuelle Lauf gestartet wurde (Metadaten des CSV-Exports, US-306). */
  scenario: Scenario | undefined;
  error: string | undefined;
  stopInfo: StopInfo | undefined;
  stopInfoUntil: number;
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
        worker?.terminate();
        worker = undefined;
        set({
          status: 'idle',
          error: [m.message, ...(m.issues ?? []).map((i) => `${i.path}: ${i.message}`)].join('\n'),
        });
        break;
      case 'snapshot': {
        const now = wallClock();
        const info = stopInfoOf(m.snapshot);
        set({
          snapshot: m.snapshot,
          status: m.status,
          actualSpeed: m.actualSpeed,
          snapshotWallMs: now,
          stopInfo: info ?? (now < get().stopInfoUntil ? get().stopInfo : undefined),
          stopInfoUntil: info ? now + STOP_HOLD_MS : get().stopInfoUntil,
        });
        break;
      }
      case 'finished':
        set({ result: m.result, status: 'finished' });
        break;
    }
  };
  return {
    status: 'idle',
    speed: 1000,
    actualSpeed: 0,
    snapshot: undefined,
    snapshotWallMs: 0,
    result: undefined,
    scenario: undefined,
    error: undefined,
    stopInfo: undefined,
    stopInfoUntil: 0,
    endTime: 0,
    warmUpS: 0,
    start(scenario) {
      worker?.terminate();
      worker = factory();
      worker.onmessage = onMessage;
      worker.onerror = (ev) => {
        set({ status: 'idle', error: `Simulationsfehler: ${ev.message}` });
      };
      set({
        status: 'idle',
        snapshot: undefined,
        result: undefined,
        scenario,
        error: undefined,
        stopInfo: undefined,
      });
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
        scenario: undefined,
        error: undefined,
        actualSpeed: 0,
        stopInfo: undefined,
      });
    },
  };
});
