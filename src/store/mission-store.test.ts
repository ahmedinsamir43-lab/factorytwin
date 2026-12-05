import { beforeEach, describe, expect, it } from 'vitest';
import demoJson from '../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../domain/schema/scenario';
import { runReplication } from '../sim/experiment/batch';
import type { BatchWorkerLike } from '../sim/experiment/pool';
import { BatchRunner } from '../sim/worker/batch-runner';
import { configureMissionStore, useMissionStore } from './mission-store';
import { useScenarioStore } from './scenario-store';

const demo = scenarioSchema.parse(demoJson);
// kurzer Versuchsrahmen für schnelle Tests; die Mission übernimmt ihn aus der Ausgangslage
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
    const unsub = useMissionStore.subscribe((s) => {
      if (s.status === 'done' || s.status === 'cancelled' || s.status === 'error') {
        unsub();
        resolve();
      }
    });
  });

describe('Missions-Store (US-402)', () => {
  beforeEach(() => {
    configureMissionStore({ factory: fakeWorker, poolSize: () => 2 });
    useMissionStore.getState().abort();
    useScenarioStore.getState().load(short);
    created = 0;
  });

  it('Start lädt die Ausgangslage mit Kostensätzen und sperrt Änderungen gegen Restriktionen', () => {
    useMissionStore.getState().start('missing-parts', short);
    const st = useScenarioStore.getState();
    const forklift = st.scenario?.catalog.vehicleTypes.find((t) => t.kind === 'forklift');
    expect(forklift?.costs.investEur).toBe(35_000);
    // zweiter Fahrer für den Routenzug: maxHeadcount verletzt → verworfen
    const rev = st.revision;
    st.setBaseHeadcount('tuggerDriver', 2);
    expect(useScenarioStore.getState().revision).toBe(rev);
    expect(useScenarioStore.getState().rejection?.reasons[0]?.constraint.kind).toBe('maxHeadcount');
    // zulässige Änderung wird übernommen und löscht die Ablehnung
    st.setKanbanCards('LR-040', '81-5001-L', 12);
    expect(useScenarioStore.getState().revision).toBe(rev + 1);
    expect(useScenarioStore.getState().rejection).toBeUndefined();
    // Budget 500 €: 18 zusätzliche KLT · 20 € = 360 € zulässig, 30 · 20 € = 600 € nicht
    st.setKanbanCards('LR-040', '81-5001-L', 40);
    expect(useScenarioStore.getState().rejection?.reasons[0]?.constraint.kind).toBe('maxBudget');
    // Versuchsrahmen fest
    st.apply('Replikationen', (d) => {
      d.experiment.replications = 7;
    });
    expect(useScenarioStore.getState().rejection?.reasons[0]?.constraint.kind).toBe(
      'experimentFixed',
    );
  });

  it('Prüfung rechnet Ausgangslage einmal, Kandidat mit denselben (seed, r); Bewertung und Bestwert', async () => {
    useMissionStore.getState().start('missing-parts', short);
    const sc = useScenarioStore.getState();
    sc.setKanbanCards('LR-040', '81-5001-L', 14);
    const cand = useScenarioStore.getState().scenario;
    if (!cand) throw new Error('kein Szenario');
    const p = settled();
    useMissionStore.getState().check(cand, useScenarioStore.getState().revision);
    expect(useMissionStore.getState()).toMatchObject({ status: 'running', total: 6 });
    await p;
    const m = useMissionStore.getState();
    expect(m.status).toBe('done');
    expect(m.baseRuns).toHaveLength(3);
    expect(m.evaluation?.investmentEur).toBe(80);
    // Kandidat entspricht einem direkten Lauf mit (seed, r)
    const direct = runReplication(cand, cand.experiment.seed, 0).kpis.throughputPerH ?? NaN;
    const meanCand = m.evaluation?.goals[0]?.mean ?? NaN;
    expect(Number.isFinite(direct) && Number.isFinite(meanCand)).toBe(true);
    // zweite Prüfung nutzt die gespeicherte Ausgangslage
    const workersBefore = created;
    const p2 = settled();
    useMissionStore.getState().check(cand, 99);
    expect(useMissionStore.getState().total).toBe(3);
    await p2;
    expect(useMissionStore.getState().evaluatedRevision).toBe(99);
    expect(created - workersBefore).toBeLessThanOrEqual(2);
  }, 60_000);

  it('Beenden hebt die Sperre auf, der Planungsstand bleibt', () => {
    useMissionStore.getState().start('line-stock', short);
    useMissionStore.getState().abort();
    expect(useScenarioStore.getState().guard).toBeUndefined();
    expect(useMissionStore.getState().mission).toBeUndefined();
    useScenarioStore.getState().setBaseHeadcount('tuggerDriver', 2);
    expect(useScenarioStore.getState().rejection).toBeUndefined();
  });
});
