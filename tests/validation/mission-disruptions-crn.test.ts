import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { prepareBaseline } from '../../src/game/costs';
import { evaluateMission } from '../../src/game/evaluate';
import { missionById } from '../../src/game/missions';
import { parseScenarioJson } from '../../src/io/scenario-json';
import { runReplication, type ReplicationResult } from '../../src/sim/experiment/batch';
import type { BatchWorkerLike } from '../../src/sim/experiment/pool';
import { BatchRunner } from '../../src/sim/worker/batch-runner';
import type { FromBatchWorker, ToBatchWorker } from '../../src/sim/worker/batch-protocol';
import { configureMissionStore, useMissionStore } from '../../src/store/mission-store';
import { useScenarioStore } from '../../src/store/scenario-store';
import { DET_TOL, kpi, must, newModel, relErr } from './support/factory-reference';
import { meanRef, tQuantileRef, varPairwise } from './support/stat-reference';

/**
 * Prüflauf 21 (US-502): Störereignisse und gemeinsame Zufallszahlen im Missionsvergleich (M4).
 *
 * (a) `prepareBaseline` ersetzt die geplanten Störereignisse der Ausgangslage durch die der
 *     Mission (keine Doppelung, tiefe Kopie, idempotent); Missionen ohne Störereignisse lassen
 *     die Ausgangslage unverändert. Im Lauf wirkt der Routenzugausfall genau einmal mit 3 600 s.
 * (b) Die Zielprüfung im Missions-Store rechnet Ausgangslage und Planungsstand mit denselben
 *     (seed, r); gleicher Planungsstand ⇒ bitgleiche Läufe; relative Ziele werden über das
 *     gepaarte 95-%-KI der Differenz X − f · B geprüft (Referenz mit t-Quantil in geschlossener
 *     Form, rel. 10⁻⁹).
 */

const parsed = parseScenarioJson(
  readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
);
if (!parsed.ok) throw new Error('Demo-Szenario ungültig');
const demo: Scenario = parsed.scenario;

const outage = must(missionById('tugger-outage'), 'Mission tugger-outage');
const missingParts = must(missionById('missing-parts'), 'Mission missing-parts');
const mDisruptions = must(outage.disruptions, 'Störereignisse der Mission');

/** Demo mit eigenen Störereignissen, die eine Mission ersetzen muss. */
function demoWithOwnDisruptions(): Scenario {
  const s = structuredClone(demo);
  s.disruptions = [
    { kind: 'vehicleDown', vehicleId: 'RZ-1', atS: 20_000, durationS: 900 },
    { kind: 'stationDown', stationId: 'ST-030', atS: 30_000, durationS: 600 },
  ];
  return s;
}

describe('Prüflauf 21 (a): Störereignisse der Mission ersetzen die der Ausgangslage', () => {
  it('Ersetzung statt Anhängen, tiefe Kopie, idempotent; ohne Missionsstörung unverändert', () => {
    const own = demoWithOwnDisruptions();
    const before = structuredClone(own);
    const b = prepareBaseline(own, outage);
    expect(b.disruptions).toEqual(mDisruptions);
    expect(b.disruptions).toHaveLength(1);
    expect(own).toEqual(before); // Eingabe unverändert
    expect(b.disruptions).not.toBe(outage.disruptions);
    const copy = must(b.disruptions?.[0], 'Störung');
    if (copy.kind !== 'vehicleDown') throw new Error('vehicleDown erwartet');
    copy.durationS = 1;
    expect(mDisruptions[0]).toEqual({
      kind: 'vehicleDown',
      vehicleId: 'RZ-1',
      atS: 41_400,
      durationS: 3_600,
    }); // Mission nicht über die Kopie veränderbar
    const twice = prepareBaseline(prepareBaseline(own, outage), outage);
    expect(twice.disruptions).toEqual(mDisruptions);
    // Mission ohne Störereignisse: Störungen der Ausgangslage bleiben unverändert
    expect(prepareBaseline(own, missingParts).disruptions).toEqual(own.disruptions);
    expect(prepareBaseline(demo, missingParts).disruptions).toBeUndefined();
  });

  it('Lauf: Ausfall RZ-1 wirkt genau einmal (3 600 s); vorhandene Störungen entfallen', () => {
    const seed = demo.experiment.seed;
    const fromOwn = prepareBaseline(demoWithOwnDisruptions(), outage);
    const fromDemo = prepareBaseline(demo, outage);
    const noDisruption = structuredClone(fromDemo);
    noDisruption.disruptions = [];
    const doubled = structuredClone(fromDemo);
    doubled.disruptions = [...mDisruptions, ...mDisruptions];
    for (const r of [0, 1, 2]) {
      const a = newModel(fromOwn, seed, r).run();
      const d = newModel(fromDemo, seed, r).run();
      const n = newModel(noDisruption, seed, r).run();
      const x = newModel(doubled, seed, r).run();
      // ersetzte Ausgangsstörungen haben keinerlei Wirkung: Lauf bitgleich zur Demo + Mission
      expect(a.eventLogHash).toBe(d.eventLogHash);
      expect(a.eventCount).toBe(d.eventCount);
      expect(kpi(a, 'disruptions.applied')).toBe(1);
      expect(kpi(x, 'disruptions.applied')).toBe(2); // Doppelung wäre erkennbar
      expect(kpi(n, 'disruptions.applied')).toBe(0);
      const downA = must(a.tuggerStates['RZ-1'], 'RZ-1')['down'] ?? 0;
      const downN = must(n.tuggerStates['RZ-1'], 'RZ-1')['down'] ?? 0;
      console.log(
        `[P21 a] r = ${String(r)}: Hash ${a.eventLogHash} = ${d.eventLogHash}, ${String(a.eventCount)} Ereignisse; applied ${String(kpi(a, 'disruptions.applied'))} (doppelt ${String(kpi(x, 'disruptions.applied'))}); RZ-1 down ${downA.toFixed(3)} s, ohne Störung ${downN.toFixed(3)} s`,
      );
      expect(relErr(downA - downN, 3_600)).toBeLessThan(DET_TOL);
      expect(a.eventLogHash).not.toBe(n.eventLogHash);
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------

/** Kurzer Versuchsrahmen, der den Ausfall (41 400 … 45 000 s) einschließt; 10 Replikationen. */
const shortDemo: Scenario = {
  ...demo,
  experiment: { ...demo.experiment, runLengthS: 54_000, replications: 10 },
};

interface Recorded {
  phase: 'baseline' | 'candidate' | undefined;
  scenario: Scenario;
  reps: { seed: number; replication: number }[];
  results: ReplicationResult[];
}
const recorded: Recorded[] = [];

function recordingWorker(): BatchWorkerLike {
  let rec: Recorded | undefined;
  const w: BatchWorkerLike = {
    onmessage: null,
    postMessage(msg: ToBatchWorker) {
      if (msg.type === 'init') {
        rec = {
          phase: useMissionStore.getState().phase,
          scenario: structuredClone(msg.scenario) as Scenario,
          reps: [],
          results: [],
        };
        recorded.push(rec);
      } else rec?.reps.push({ seed: msg.seed, replication: msg.replication });
      setTimeout(() => {
        runner.handle(msg);
      }, 0);
    },
    terminate() {
      w.onmessage = null;
    },
  };
  const runner = new BatchRunner((m: FromBatchWorker) => {
    if (m.type === 'rep') rec?.results.push(m.result);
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

afterAll(() => {
  useMissionStore.getState().abort();
});

/** Unabhängige Referenz des gepaarten 95-%-KI (t-Quantil in geschlossener Form). */
function pairedRef(d: readonly number[]): { low: number; high: number } {
  const n = d.length;
  const m = meanRef(d);
  const h = tQuantileRef(0.975, n - 1) * Math.sqrt(varPairwise(d) / n);
  return { low: m - h, high: m + h };
}

function phaseRuns(phase: 'baseline' | 'candidate'): {
  scenarios: Scenario[];
  reps: { seed: number; replication: number }[];
  results: ReplicationResult[];
} {
  const rs = recorded.filter((r) => r.phase === phase);
  return {
    scenarios: rs.map((r) => r.scenario),
    reps: rs.flatMap((r) => r.reps),
    results: rs.flatMap((r) => r.results).sort((a, b) => a.replication - b.replication),
  };
}

describe('Prüflauf 21 (b): Missionsvergleich mit gemeinsamen Zufallszahlen (Missions-Store)', () => {
  it('Ausgangslage und Planungsstand mit denselben (seed, r) und derselben Missionsstörung', async () => {
    configureMissionStore({ factory: recordingWorker, poolSize: () => 3 });
    recorded.length = 0;
    useMissionStore.getState().start('tugger-outage', shortDemo);
    const baseline = must(useMissionStore.getState().baseline, 'Ausgangslage');
    expect(baseline.disruptions).toEqual(mDisruptions);
    // Planungsstand: Puffer für den Schnelldreher Airbag LL (zulässig, A-78)
    useScenarioStore.getState().setKanbanCards('LR-040', '81-5001-L', 14);
    const cand = must(useScenarioStore.getState().scenario, 'Planungsstand');
    expect(cand.disruptions).toEqual(mDisruptions);
    const p = settled();
    useMissionStore.getState().check(cand, useScenarioStore.getState().revision);
    await p;
    const st = useMissionStore.getState();
    expect(st.status).toBe('done');
    const ev = must(st.evaluation, 'Bewertung');
    // Versuchsrahmen fest (A-73), sonst wäre die Paarung nicht gegeben
    expect(ev.constraints.find((c) => c.constraint.kind === 'experimentFixed')?.ok).toBe(true);

    const n = baseline.experiment.replications;
    const seed = baseline.experiment.seed;
    const all = Array.from({ length: n }, (_, r) => r);
    const base = phaseRuns('baseline');
    const candP = phaseRuns('candidate');
    for (const ph of [base, candP]) {
      expect(ph.reps.every((x) => x.seed === seed)).toBe(true);
      expect(ph.reps.map((x) => x.replication).sort((a, b) => a - b)).toEqual(all);
      for (const s of ph.scenarios) expect(s.disruptions).toEqual(mDisruptions);
    }
    for (const s of base.scenarios) expect(s).toEqual(baseline);
    for (const s of candP.scenarios) expect(s).toEqual(cand);

    // Ergebnisse bitgleich zu direkten Läufen mit (seed, r)
    const directB = all.map((r) => runReplication(baseline, seed, r));
    const directC = all.map((r) => runReplication(cand, seed, r));
    expect(base.results.map((x) => x.eventLogHash)).toEqual(directB.map((x) => x.eventLogHash));
    expect(candP.results.map((x) => x.eventLogHash)).toEqual(directC.map((x) => x.eventLogHash));
    for (const x of [...directB, ...directC]) expect(x.kpis['disruptions.applied']).toBe(1);

    // Zielprüfung gegen unabhängige Referenz: relative Ziele gepaart, absolute ungepaart
    const lines: string[] = [];
    for (const g of ev.goals) {
      const b = directB.map((x) => kpi(x, g.goal.kpi));
      const c = directC.map((x) => kpi(x, g.goal.kpi));
      let ref: { low: number; high: number };
      if (g.goal.relativeToBaseline) {
        const t = g.goal.target * meanRef(b);
        const d = pairedRef(c.map((ci, i) => ci - g.goal.target * must(b[i], 'b')));
        ref = { low: d.low + t, high: d.high + t };
        expect(relErr(g.targetValue, t)).toBeLessThan(DET_TOL);
        // gepaart enger als ungepaart (Varianzreduktion durch CRN)
        const unpaired =
          tQuantileRef(0.975, n - 1) *
          Math.sqrt(varPairwise(c) / n + (g.goal.target ** 2 * varPairwise(b)) / n);
        lines.push(
          `${g.goal.kpi} (rel. ${String(g.goal.target)}): Ziel ${t.toFixed(4)}, KI [${ref.low.toFixed(4)}; ${ref.high.toFixed(4)}], halbe Breite gepaart ${((ref.high - ref.low) / 2).toFixed(4)} / ungepaart ${unpaired.toFixed(4)}, erreicht ${String(g.met)}`,
        );
      } else {
        ref = pairedRef(c);
        lines.push(
          `${g.goal.kpi}: Ziel ${String(g.goal.target)}, KI [${ref.low.toFixed(4)}; ${ref.high.toFixed(4)}], erreicht ${String(g.met)}`,
        );
      }
      expect(relErr(g.low, ref.low)).toBeLessThan(DET_TOL);
      expect(relErr(g.high, ref.high)).toBeLessThan(DET_TOL);
      expect(relErr(g.mean, meanRef(c))).toBeLessThan(DET_TOL);
      expect(relErr(g.baselineMean, meanRef(b))).toBeLessThan(DET_TOL);
    }
    console.log(`[P21 b] n = ${String(n)}, seed ${String(seed)}\n  ${lines.join('\n  ')}`);
  }, 120_000);

  it('unveränderter Planungsstand: alle Paare bitgleich, gepaarte Differenz X − B ≡ 0', async () => {
    recorded.length = 0;
    useMissionStore.getState().start('tugger-outage', shortDemo);
    const baseline = must(useMissionStore.getState().baseline, 'Ausgangslage');
    const cand = must(useScenarioStore.getState().scenario, 'Planungsstand');
    const p = settled();
    useMissionStore.getState().check(cand, useScenarioStore.getState().revision);
    await p;
    const base = phaseRuns('baseline').results;
    const candR = phaseRuns('candidate').results;
    expect(base).toHaveLength(baseline.experiment.replications);
    expect(candR.map((x) => x.eventLogHash)).toEqual(base.map((x) => x.eventLogHash));
    expect(candR.map((x) => x.kpis)).toEqual(base.map((x) => x.kpis));
    // Bewertung mit Faktor 1 auf die Ausgangslage: Intervall der Differenz entartet auf 0
    const ev = evaluateMission(
      {
        ...outage,
        goals: [{ kpi: 'throughputPerH', op: '>=', target: 1, relativeToBaseline: true }],
      },
      baseline,
      cand,
      base.map((x) => x.kpis),
      candR.map((x) => x.kpis),
    );
    const g = must(ev.goals[0], 'Ziel');
    expect(relErr(g.low, g.targetValue)).toBeLessThan(DET_TOL);
    expect(relErr(g.high, g.targetValue)).toBeLessThan(DET_TOL);
    console.log(
      `[P21 b] unverändert: ${String(base.length)} Paare bitgleich, Ausbringung ${g.mean.toFixed(4)} /h, KI der Differenz [${(g.low - g.targetValue).toExponential(2)}; ${(g.high - g.targetValue).toExponential(2)}]`,
    );
  }, 120_000);
});
