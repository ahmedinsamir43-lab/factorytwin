import { beforeEach, describe, expect, it } from 'vitest';
import demoJson from '../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../domain/schema/scenario';
import { runReplication } from '../sim/experiment/batch';
import type { BatchWorkerLike } from '../sim/experiment/pool';
import { BatchRunner } from '../sim/worker/batch-runner';
import { configureComparisonStore, useComparisonStore } from './comparison-store';

const demo = scenarioSchema.parse(demoJson);
const short = {
  ...demo,
  experiment: { ...demo.experiment, warmUpS: 3600, runLengthS: 14400, replications: 3 },
};

function fakeWorker(): BatchWorkerLike {
  const w: BatchWorkerLike = {
    onmessage: null,
    postMessage(msg) {
      setTimeout(() => {
        runner.handle(msg);
      }, 0);
    },
    terminate() {
      w.onmessage = null;
    },
  };
  const runner = new BatchRunner((m) => {
    w.onmessage?.({ data: m });
  });
  return w;
}

const settled = () =>
  new Promise<void>((resolve) => {
    const unsub = useComparisonStore.subscribe((s) => {
      if (s.status === 'done' || s.status === 'cancelled' || s.status === 'error') {
        unsub();
        resolve();
      }
    });
  });

describe('Vergleichs-Store (US-303)', () => {
  beforeEach(() => {
    let now = 0;
    configureComparisonStore({
      factory: fakeWorker,
      clock: () => (now += 500),
      wallClock: () => 1_000,
      poolSize: () => 2,
    });
    useComparisonStore.getState().reset();
  });

  it('ohne Variante A startet nichts', () => {
    useComparisonStore.getState().start(short, 1);
    expect(useComparisonStore.getState().status).toBe('idle');
  });

  it('A ist eine Kopie; beide Varianten laufen mit gleichen (seed, r) und dem Versuchsrahmen von B', async () => {
    const a = structuredClone(short);
    useComparisonStore.getState().capture(a);
    a.meta.name = 'nachträglich geändert';
    expect(useComparisonStore.getState().baseline?.scenario.meta.name).toBe(short.meta.name);

    const b = {
      ...short,
      control: { ...short.control, forkliftDispatch: 'fcfs' as const },
      experiment: { ...short.experiment, replications: 4 },
    };
    const done = settled();
    useComparisonStore.getState().start(b, 9);
    expect(useComparisonStore.getState().total).toBe(8);
    await done;
    const s = useComparisonStore.getState();
    expect(s.status).toBe('done');
    expect(s.done).toBe(8);
    expect(s.config).toEqual({
      seed: b.experiment.seed,
      replications: 4,
      warmUpS: 3600,
      runLengthS: 14400,
      revision: 9,
      baselineAt: 1_000,
    });
    // Variante A mit dem Versuchsrahmen von B: gleiche Ergebnisse wie ein direkter Lauf
    const directA = runReplication({ ...short, experiment: b.experiment }, b.experiment.seed, 3);
    expect(s.runsA[3]?.eventLogHash).toBe(directA.eventLogHash);
    expect(s.runsB[3]?.eventLogHash).toBe(runReplication(b, b.experiment.seed, 3).eventLogHash);
    expect(s.result['throughputPerH']?.n).toBe(4);
  });

  it('Abbruch während Variante A verhindert den Lauf von B', async () => {
    useComparisonStore.getState().capture(short);
    const done = settled();
    useComparisonStore.getState().start(short, 1);
    useComparisonStore.getState().cancel();
    await done;
    const s = useComparisonStore.getState();
    expect(s.status).toBe('cancelled');
    expect(s.runsA).toEqual([]);
    expect(s.runsB).toEqual([]);
  });

  it('neu Festhalten verwirft Ergebnisse, Verwerfen löscht Variante A', async () => {
    useComparisonStore.getState().capture(short);
    const done = settled();
    useComparisonStore.getState().start(short, 1);
    await done;
    useComparisonStore.getState().capture(short);
    expect(useComparisonStore.getState().status).toBe('idle');
    expect(useComparisonStore.getState().result).toEqual({});
    useComparisonStore.getState().clearBaseline();
    expect(useComparisonStore.getState().baseline).toBeUndefined();
  });

  it('Fehler werden der Variante zugeordnet', async () => {
    useComparisonStore.getState().capture(short);
    const done = settled();
    useComparisonStore.getState().start({ ...short, lines: [] }, 1);
    await done;
    const s = useComparisonStore.getState();
    expect(s.status).toBe('error');
    expect(s.errorVariant).toBe('B');
    expect(s.error).not.toMatch(/^Variante/);
  });
});
