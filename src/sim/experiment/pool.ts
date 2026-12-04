import type { FromBatchWorker, ToBatchWorker } from '../worker/batch-protocol';
import type { ReplicationResult } from './batch';
import { confidenceInterval, type ConfidenceInterval } from './confidence';

/** Minimale Worker-Schnittstelle des Pools, damit er ohne Browser testbar ist. */
export interface BatchWorkerLike {
  postMessage(msg: ToBatchWorker): void;
  onmessage: ((ev: { data: FromBatchWorker }) => void) | null;
  onerror?: ((ev: { message: string }) => void) | null;
  terminate(): void;
}

export interface PoolProgress {
  readonly done: number;
  readonly total: number;
  readonly workers: number;
}

export interface PoolOptions {
  readonly scenario: unknown;
  readonly seed: number;
  readonly replications: number;
  /** Anzahl paralleler Worker; begrenzt auf die Zahl der Replikationen. */
  readonly size: number;
  readonly createWorker: () => BatchWorkerLike;
  readonly onProgress?: (p: PoolProgress) => void;
}

export interface PoolHandle {
  /** Ergebnisse nach Replikationsnummer sortiert; verwirft bei Fehler oder Abbruch. */
  readonly done: Promise<ReplicationResult[]>;
  cancel(): void;
}

export class PoolCancelled extends Error {
  constructor() {
    super('Versuch abgebrochen');
    this.name = 'PoolCancelled';
  }
}

/** Empfohlene Pool-Größe: Kerne − 1 für die Oberfläche, mindestens 1, höchstens 8. */
export function defaultPoolSize(hardwareConcurrency: number | undefined, replications: number) {
  const cores = hardwareConcurrency && hardwareConcurrency > 0 ? hardwareConcurrency : 2;
  return Math.max(1, Math.min(8, cores - 1, replications));
}

/**
 * Verteilt Replikationen dynamisch auf einen Worker-Pool (US-302): Jeder Worker erhält die
 * nächste offene Replikation, sobald er frei ist. Da Replikation r stets die Zufallszahlenströme
 * (seed, r) nutzt, ist das Ergebnis unabhängig von Pool-Größe und Bearbeitungsreihenfolge.
 */
export function runPool(opts: PoolOptions): PoolHandle {
  const total = opts.replications;
  if (!Number.isInteger(total) || total < 1)
    return {
      done: Promise.reject(new Error('Mindestens eine Replikation erforderlich')),
      cancel() {},
    };
  const size = Math.max(1, Math.min(opts.size, total));
  const workers: BatchWorkerLike[] = [];
  const results = new Map<number, ReplicationResult>();
  let next = 0;
  let finished = false;
  let resolve!: (r: ReplicationResult[]) => void;
  let reject!: (e: Error) => void;
  const done = new Promise<ReplicationResult[]>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const stop = () => {
    finished = true;
    for (const w of workers) w.terminate();
  };
  const fail = (e: Error) => {
    if (finished) return;
    stop();
    reject(e);
  };
  const dispatch = (w: BatchWorkerLike) => {
    if (finished || next >= total) return;
    w.postMessage({ type: 'rep', seed: opts.seed, replication: next++ });
  };
  for (let i = 0; i < size; i++) {
    let w: BatchWorkerLike;
    try {
      w = opts.createWorker();
    } catch (e) {
      // bereits erzeugte Worker beenden, sonst bleiben sie und der Status „läuft“ hängen (H-12)
      fail(e instanceof Error ? e : new Error(String(e)));
      return { done, cancel() {} };
    }
    workers.push(w);
    w.onmessage = (ev) => {
      if (finished) return;
      const m = ev.data;
      if (m.type === 'error') {
        fail(
          new Error(
            m.replication === undefined
              ? m.message
              : `Replikation ${String(m.replication + 1)}: ${m.message}`,
          ),
        );
        return;
      }
      results.set(m.result.replication, m.result);
      opts.onProgress?.({ done: results.size, total, workers: size });
      if (results.size === total) {
        stop();
        resolve([...results.values()].sort((a, b) => a.replication - b.replication));
        return;
      }
      dispatch(w);
    };
    w.onerror = (ev) => {
      fail(new Error(ev.message));
    };
    w.postMessage({ type: 'init', scenario: opts.scenario });
  }
  opts.onProgress?.({ done: 0, total, workers: size });
  for (const w of workers) dispatch(w);
  return {
    done,
    cancel() {
      fail(new PoolCancelled());
    },
  };
}

/** Konfidenzintervall je Kennzahl über die Replikationen; Kennzahlen mit NaN entfallen. */
export function summarizeReplications(
  runs: readonly ReplicationResult[],
  level = 0.95,
): Record<string, ConfidenceInterval> {
  const out: Record<string, ConfidenceInterval> = {};
  if (runs.length < 2) return out;
  const keys = new Set(runs.flatMap((r) => Object.keys(r.kpis)));
  for (const key of keys) {
    const values = runs.map((r) => r.kpis[key]);
    if (values.some((v) => v === undefined || !Number.isFinite(v))) continue;
    out[key] = confidenceInterval(values as number[], level);
  }
  return out;
}
