import { beforeEach, describe, expect, it } from 'vitest';
import demoJson from '../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../domain/schema/scenario';
import type { BatchWorkerLike } from '../sim/experiment/pool';
import { BatchRunner } from '../sim/worker/batch-runner';
import { configureExperimentStore, useExperimentStore } from './experiment-store';

const demo = scenarioSchema.parse(demoJson);
const short = {
  ...demo,
  experiment: { ...demo.experiment, warmUpS: 3600, runLengthS: 14400, replications: 3 },
};

let created = 0;
function fakeWorker(): BatchWorkerLike {
  created++;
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
    const unsub = useExperimentStore.subscribe((s) => {
      if (s.status === 'done' || s.status === 'cancelled' || s.status === 'error') {
        unsub();
        resolve();
      }
    });
  });

describe('Experiment-Store (US-302)', () => {
  beforeEach(() => {
    created = 0;
    let now = 0;
    configureExperimentStore({
      factory: fakeWorker,
      clock: () => (now += 1000),
      poolSize: () => 2,
    });
    useExperimentStore.getState().reset();
  });

  it('führt alle Replikationen aus und fasst je Kennzahl ein KI zusammen', async () => {
    const done = settled();
    useExperimentStore.getState().start(short, 7);
    expect(useExperimentStore.getState().status).toBe('running');
    await done;
    const s = useExperimentStore.getState();
    expect(s.status).toBe('done');
    expect(s.done).toBe(3);
    expect(s.workers).toBe(2);
    expect(created).toBe(2);
    expect(s.runs.map((r) => r.replication)).toEqual([0, 1, 2]);
    expect(s.config).toEqual({
      seed: short.experiment.seed,
      replications: 3,
      warmUpS: 3600,
      runLengthS: 14400,
      revision: 7,
      scenario: short,
    });
    const ci = s.summary['throughputPerH'];
    expect(ci?.n).toBe(3);
    expect(ci && ci.low <= ci.mean && ci.mean <= ci.high).toBe(true);
    expect(s.elapsedMs).toBeGreaterThan(0);
  });

  it('Abbruch setzt den Status auf abgebrochen ohne Ergebnis', async () => {
    const done = settled();
    useExperimentStore.getState().start(short, 1);
    useExperimentStore.getState().cancel();
    await done;
    const s = useExperimentStore.getState();
    expect(s.status).toBe('cancelled');
    expect(s.runs).toEqual([]);
    expect(s.error).toBeUndefined();
  });

  it('ein neuer Start ersetzt einen laufenden Versuch', async () => {
    useExperimentStore.getState().start(short, 1);
    const done = settled();
    useExperimentStore
      .getState()
      .start({ ...short, experiment: { ...short.experiment, replications: 2 } }, 2);
    await done;
    const s = useExperimentStore.getState();
    expect(s.status).toBe('done');
    expect(s.runs).toHaveLength(2);
    expect(s.config?.revision).toBe(2);
  });
});
