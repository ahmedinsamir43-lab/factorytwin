import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema } from '../domain/schema/scenario';
import type { FromWorker, ToWorker } from '../sim/worker/protocol';
import { SimRunner } from '../sim/worker/runner';
import { configureRunStore, useRunStore, type WorkerLike } from './run-store';

const demo = scenarioSchema.parse(
  JSON.parse(readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8')),
);

/** In-Prozess-Worker: verbindet den Store direkt mit SimRunner (synchron, manuelle Uhr). */
class InlineWorker implements WorkerLike {
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null = null;
  terminated = false;
  timers: (() => void)[] = [];
  t = 0;
  private readonly runner = new SimRunner(
    (m) => this.onmessage?.({ data: m } as MessageEvent<FromWorker>),
    { now: () => this.t, setTimer: (cb) => this.timers.push(cb) },
  );
  postMessage(msg: ToWorker) {
    this.runner.handle(msg);
  }
  terminate() {
    this.terminated = true;
  }
  tick(ms: number) {
    this.t += ms;
    const cbs = this.timers.splice(0);
    cbs.forEach((cb) => {
      cb();
    });
  }
}

describe('Run-Store (Worker-Client)', () => {
  it('initialisiert, läuft im Zeitraffer, pausiert und liefert Ergebnisse', () => {
    let w: InlineWorker | undefined;
    configureRunStore(
      () => (w = new InlineWorker()),
      () => 42,
    );
    const s = useRunStore.getState();
    s.start(demo);
    expect(useRunStore.getState().status).toBe('ready');
    expect(useRunStore.getState().endTime).toBe(
      demo.experiment.warmUpS + demo.experiment.runLengthS,
    );
    useRunStore.getState().setSpeed(500);
    useRunStore.getState().play();
    w?.tick(1000);
    expect(useRunStore.getState().snapshot?.time).toBeCloseTo(500, 6);
    expect(useRunStore.getState().snapshotWallMs).toBe(42);
    useRunStore.getState().pause();
    expect(useRunStore.getState().status).toBe('paused');
    useRunStore.getState().step();
    useRunStore.getState().runToEnd();
    expect(useRunStore.getState().status).toBe('finished');
    expect(useRunStore.getState().result?.kpis.throughputPerH).toBeGreaterThan(0);
    useRunStore.getState().reset();
    expect(w?.terminated).toBe(true);
    expect(useRunStore.getState().snapshot).toBeUndefined();
  });

  it('zeigt Validierungsfehler des Szenarios an', () => {
    configureRunStore(() => new InlineWorker());
    useRunStore.getState().start({ ...demo, schemaVersion: 2 } as unknown as typeof demo);
    expect(useRunStore.getState().error).toMatch(/Szenario ungültig/);
  });
});
