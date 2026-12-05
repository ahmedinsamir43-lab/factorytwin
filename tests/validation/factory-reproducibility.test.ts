import { describe, expect, it } from 'vitest';
import type { ScheduledEvent } from '../../src/sim/core/event-queue';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import type { FromWorker } from '../../src/sim/worker/protocol';
import { SimRunner, type Clock } from '../../src/sim/worker/runner';
import {
  ci95,
  contains,
  fmt,
  kpi,
  lineOnly,
  loadDemo,
  must,
  newModel,
  runModel,
} from './support/factory-reference';

/**
 * Reproduzierbarkeit und Kausalität des Fabrikmodells (ADR-0004, US-108 bis US-111).
 *
 * - Gleicher Seed und gleiches Szenario ⇒ identisches Ereignisprotokoll (Hash), identische
 *   Ergebnisse; unabhängig davon, in welchen Zeitscheiben gerechnet wird (Zeitraffer im Worker,
 *   Snapshots zwischendurch, Einzelschritte).
 * - Anderer Seed ⇒ anderes Protokoll, aber statistisch verträgliche Ergebnisse
 *   (KI der Differenz zweier unabhängiger Replikationsreihen enthält 0; eine Kennzahl, vorab
 *   festgelegt: Ausbringung).
 * - Kausalität: Die Uhr läuft nie rückwärts, die Uhr steht beim Verarbeiten auf der
 *   Ereigniszeit, kein Folgeereignis liegt vor seinem Auslöser, gleichzeitige Ereignisse gleicher
 *   Priorität FIFO, das Ende-Ereignis ist das letzte verarbeitete Ereignis (halboffenes Fenster),
 *   das Ende der Einschwingphase kommt vor allen gleichzeitigen Modellereignissen.
 */

class ManualClock implements Clock {
  t = 0;
  private timers: { at: number; cb: () => void }[] = [];
  now() {
    return this.t;
  }
  setTimer(cb: () => void, ms: number) {
    this.timers.push({ at: this.t + ms, cb });
  }
  /** Löst Zeitgeber aus, bis keiner mehr ansteht (höchstens `limit` Stück). */
  drain(limit: number) {
    for (let i = 0; i < limit; i++) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers.shift();
      if (!next) return;
      this.t = next.at;
      next.cb();
    }
  }
}

describe('Reproduzierbarkeit des Gesamtmodells', () => {
  const demo = loadDemo();

  it('gleicher Seed ⇒ identischer Hash und identisches Ergebnis (Demo, 3 Replikationen)', () => {
    for (let rep = 0; rep < 3; rep++) {
      const a = runModel(demo, 2026, rep);
      const b = runModel(structuredClone(demo), 2026, rep);
      expect(b.eventLogHash).toBe(a.eventLogHash);
      expect(b.eventCount).toBe(a.eventCount);
      expect(b).toEqual(a);
    }
  });

  it('Zeitscheiben, Snapshots und Einzelschritte ändern das Ergebnis nicht', () => {
    const ref = runModel(demo, 7, 0);
    // Scheiben von 97 s Simulationszeit mit Snapshot nach jeder Scheibe
    const sliced = newModel(demo, 7, 0);
    while (!sliced.finished) {
      sliced.advance(sliced.sim.now + 97);
      sliced.snapshot();
    }
    expect(sliced.results()).toEqual(ref);
    // Ereignisbudget von 13 Ereignissen je Aufruf
    const budget = newModel(demo, 7, 0);
    while (!budget.finished) budget.advance(Number.POSITIVE_INFINITY, 13);
    expect(budget.results()).toEqual(ref);
  });

  it.each([1, 37, 1000])(
    'Worker-Laufsteuerung mit Zeitraffer %i liefert dasselbe Ergebnis',
    (speed) => {
      const s = structuredClone(demo);
      // kürzerer Lauf, damit auch Zeitraffer 1 in vertretbarer Zahl von Bildern endet
      s.experiment.warmUpS = 600;
      s.experiment.runLengthS = speed === 1 ? 300 : 7200;
      const ref = runModel(s, 99, 4);
      const msgs: FromWorker[] = [];
      const clock = new ManualClock();
      const runner = new SimRunner((m) => msgs.push(m), clock);
      runner.handle({ type: 'init', scenario: s, seed: 99, replication: 4 });
      runner.handle({ type: 'run', speed });
      clock.drain(1_000_000);
      const fin = msgs.find((m) => m.type === 'finished');
      expect(fin?.type).toBe('finished');
      if (fin?.type === 'finished') expect(fin.result).toEqual(ref);
      // Snapshot-Zeiten monoton
      const times = msgs.flatMap((m) => (m.type === 'snapshot' ? [m.snapshot.time] : []));
      for (let i = 1; i < times.length; i++)
        expect(times[i] ?? 0).toBeGreaterThanOrEqual(times[i - 1] ?? 0);
    },
  );

  it('anderer Seed ⇒ anderer Hash, Ausbringung statistisch verträglich (2 × 10 Replikationen)', () => {
    const a: number[] = [];
    const b: number[] = [];
    const hashes = new Set<string>();
    for (let rep = 0; rep < 10; rep++) {
      const ra = runModel(demo, 2026, rep);
      const rb = runModel(demo, 4711, rep);
      hashes.add(ra.eventLogHash);
      hashes.add(rb.eventLogHash);
      a.push(kpi(ra, 'throughputPerH'));
      b.push(kpi(rb, 'throughputPerH'));
    }
    // Unabhängige Reihen: Differenzen paarweise unabhängiger Läufe sind u. i. v.
    const d = ci95(b.map((x, i) => x - (a[i] ?? Number.NaN)));
    console.info(
      `[Repro Demo] Seed 2026: ${fmt(ci95(a), 3)} /h, Seed 4711: ${fmt(ci95(b), 3)} /h, ` +
        `Differenz ${fmt(d, 3)}; ${hashes.size} verschiedene Hashes von 20`,
    );
    expect(hashes.size).toBe(20);
    expect(contains(d, 0)).toBe(true);
  });
});

type Payload = { readonly k: string };

interface Instrumented {
  readonly events: { time: number; priority: number; seq: number; k: string; cause: number }[];
  readonly violations: string[];
}

/**
 * Instrumentiert ein Modell über öffentliche Methoden des Simulators: scheduleAt wird umhüllt
 * (Auslösezeit je Ereignis), der Ereignishandler wird umhüllt und ruft die Modelllogik auf.
 */
function instrument(m: FactoryModel): Instrumented {
  const out: Instrumented = { events: [], violations: [] };
  const sim = m.sim;
  const cause = new Map<number, number>();
  const scheduleAt = sim.scheduleAt.bind(sim);
  sim.scheduleAt = (time, payload, priority) => {
    if (time < sim.now) out.violations.push(`geplant t=${time} < jetzt ${sim.now}`);
    const h = scheduleAt(time, payload, priority);
    cause.set(h.seq, sim.now);
    return h;
  };
  const model = m as unknown as { handle(p: Payload): void };
  const handle = model.handle.bind(m);
  sim.setHandler((ev: ScheduledEvent<Payload>) => {
    out.events.push({
      time: ev.time,
      priority: ev.priority,
      seq: ev.seq,
      k: ev.payload.k,
      cause: cause.get(ev.seq) ?? 0,
    });
    if (sim.now !== ev.time) out.violations.push(`Uhr ${sim.now} ≠ Ereigniszeit ${ev.time}`);
    handle(ev.payload);
  });
  return out;
}

function checkCausality(m: FactoryModel, log: Instrumented, warmUpS: number) {
  const ev = log.events;
  expect(ev.length).toBeGreaterThan(1000);
  for (let i = 0; i < ev.length; i++) {
    const e = must(ev[i], 'Ereignis');
    if (e.time < e.cause)
      log.violations.push(`Ereignis ${e.k} t=${e.time} vor Auslöser ${e.cause}`);
    const p = ev[i - 1];
    if (!p) continue;
    if (e.time < p.time) log.violations.push(`Uhr rückwärts ${p.time} → ${e.time}`);
    if (e.time === p.time && e.priority < p.priority)
      log.violations.push(`Priorität verletzt bei t=${e.time}`);
    if (e.time === p.time && e.priority === p.priority && e.seq < p.seq)
      log.violations.push(`FIFO verletzt bei t=${e.time}`);
  }
  expect(log.violations).toEqual([]);
  const last = must(ev[ev.length - 1], 'letztes Ereignis');
  expect(last.k).toBe('endOfRun');
  expect(last.time).toBe(m.endTime);
  expect(ev.filter((e) => e.time >= m.endTime)).toHaveLength(1);
  if (warmUpS > 0) {
    const atWarmUp = ev.filter((e) => e.time === warmUpS);
    expect(atWarmUp[0]?.k).toBe('warmUpEnd');
  }
  expect(m.sim.now).toBe(m.endTime);
}

describe('Kausalität des Gesamtmodells', () => {
  it.each([0, 1, 2])('Demo-Szenario, Replikation %i', (rep) => {
    const s = loadDemo();
    const m = newModel(s, 2026, rep);
    const log = instrument(m);
    m.run();
    checkCausality(m, log, s.experiment.warmUpS);
  });

  it('deterministische Linie mit gleichzeitigen Ereignissen am Fensteranfang und -ende', () => {
    const s = lineOnly([60, 70, 65], 'synchronous', { warmUpS: 72 * 50, runLengthS: 72 * 500 });
    const m = newModel(s, 1, 0);
    const log = instrument(m);
    m.run();
    checkCausality(m, log, s.experiment.warmUpS);
    // Bei t = warmUp liegen Takt und Routenzugabfahrt; beide folgen dem Ende der Einschwingphase
    const atWarmUp = log.events.filter((e) => e.time === s.experiment.warmUpS).map((e) => e.k);
    expect(atWarmUp[0]).toBe('warmUpEnd');
    expect(atWarmUp).toContain('taktDue');
    expect(atWarmUp).toContain('tuggerDeparture');
  });

  it('asynchrone stochastische Linie mit Puffern', () => {
    const s = lineOnly([0, 0, 0], 'asynchronous', {
      interArrival: { kind: 'exponential', mean: 75 },
      processTimes: [
        { kind: 'exponential', mean: 50 },
        { kind: 'triangular', min: 40, mode: 60, max: 80 },
        { kind: 'exponential', mean: 55 },
      ],
      buffers: [2, 1],
    });
    const m = newModel(s, 5, 0);
    const log = instrument(m);
    m.run();
    checkCausality(m, log, s.experiment.warmUpS);
  });
});
