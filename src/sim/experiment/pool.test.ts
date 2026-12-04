import { describe, expect, it } from 'vitest';
import demoJson from '../../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from '../model/factory-model';
import { BatchRunner } from '../worker/batch-runner';
import type { FromBatchWorker, ToBatchWorker } from '../worker/batch-protocol';
import { runReplication } from './batch';
import { confidenceInterval } from './confidence';
import {
  PoolCancelled,
  defaultPoolSize,
  runPool,
  summarizeReplications,
  type BatchWorkerLike,
} from './pool';

const demo = scenarioSchema.parse(demoJson);
// kurzer Lauf für die Tests: 2 h Einschwingen, 6 h Auswertung
const short = { ...demo, experiment: { ...demo.experiment, warmUpS: 7200, runLengthS: 21600 } };

/** Fake-Worker: führt Aufträge asynchron über den echten BatchRunner aus. */
function fakeWorker(log: number[] = []): BatchWorkerLike {
  const w: BatchWorkerLike = {
    onmessage: null,
    postMessage(msg: ToBatchWorker) {
      if (msg.type === 'rep') log.push(msg.replication);
      queueMicrotask(() => {
        runner.handle(msg);
      });
    },
    terminate() {
      w.onmessage = null;
    },
  };
  const runner = new BatchRunner((m: FromBatchWorker) => {
    w.onmessage?.({ data: m });
  });
  return w;
}

describe('Replikationen im Worker-Pool (US-302)', () => {
  it('runReplication entspricht einem Modelllauf mit RngStreams(seed, r)', () => {
    const a = runReplication(short, 11, 3);
    const b = new FactoryModel(short, new RngStreams(11, 3)).run();
    expect(a.eventLogHash).toBe(b.eventLogHash);
    expect(a.kpis).toEqual(b.kpis);
  });

  it('Ergebnis unabhängig von der Pool-Größe und gleich dem sequentiellen Lauf', async () => {
    const seq = [0, 1, 2, 3, 4].map((r) => runReplication(short, 2026, r));
    for (const size of [1, 2, 4]) {
      const progress: number[] = [];
      const res = await runPool({
        scenario: short,
        seed: 2026,
        replications: 5,
        size,
        createWorker: () => fakeWorker(),
        onProgress: (p) => progress.push(p.done),
      }).done;
      expect(res.map((r) => r.replication)).toEqual([0, 1, 2, 3, 4]);
      expect(res.map((r) => r.eventLogHash)).toEqual(seq.map((r) => r.eventLogHash));
      expect(progress.at(-1)).toBe(5);
    }
  });

  it('jede Replikation genau einmal vergeben', async () => {
    const log: number[] = [];
    await runPool({
      scenario: short,
      seed: 1,
      replications: 7,
      size: 3,
      createWorker: () => fakeWorker(log),
    }).done;
    expect([...log].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('Abbruch verwirft das Ergebnis mit PoolCancelled', async () => {
    const h = runPool({
      scenario: short,
      seed: 1,
      replications: 4,
      size: 2,
      createWorker: () => fakeWorker(),
    });
    h.cancel();
    await expect(h.done).rejects.toBeInstanceOf(PoolCancelled);
  });

  it('ungültiges Szenario meldet einen Fehler', async () => {
    const h = runPool({
      scenario: { foo: 1 },
      seed: 1,
      replications: 2,
      size: 1,
      createWorker: () => fakeWorker(),
    });
    await expect(h.done).rejects.toThrow(/Szenario ungültig|Kein Szenario/);
  });

  it('KI je Kennzahl wie confidenceInterval; nicht endliche Kennzahlen entfallen', () => {
    const runs = [1, 2, 3].map((r) => ({
      replication: r,
      kpis: { a: r, b: r === 2 ? Number.NaN : 1 },
      eventLogHash: '',
      eventCount: 0,
    }));
    const s = summarizeReplications(runs);
    expect(s['a']).toEqual(confidenceInterval([1, 2, 3]));
    expect(s['b']).toBeUndefined();
    expect(summarizeReplications(runs.slice(0, 1))).toEqual({});
  });

  it('Pool-Größe: Kerne − 1, mindestens 1, höchstens 8 und höchstens n', () => {
    expect(defaultPoolSize(8, 10)).toBe(7);
    expect(defaultPoolSize(1, 10)).toBe(1);
    expect(defaultPoolSize(32, 10)).toBe(8);
    expect(defaultPoolSize(8, 3)).toBe(3);
    expect(defaultPoolSize(undefined, 10)).toBe(1);
  });

  it('n = 0 und eine fehlschlagende Worker-Erzeugung enden mit Fehler (H-11, H-12)', async () => {
    await expect(
      runPool({
        scenario: short,
        seed: 1,
        replications: 0,
        size: 2,
        createWorker: () => fakeWorker(),
      }).done,
    ).rejects.toThrow(/Mindestens eine/);
    const created: BatchWorkerLike[] = [];
    let calls = 0;
    const h = runPool({
      scenario: short,
      seed: 1,
      replications: 4,
      size: 3,
      createWorker: () => {
        if (++calls === 2) throw new Error('Worker nicht verfügbar');
        const w = fakeWorker();
        created.push(w);
        return w;
      },
    });
    await expect(h.done).rejects.toThrow(/nicht verfügbar/);
    expect(created).toHaveLength(1);
    expect(created[0]?.onmessage).toBeNull();
  });
});
