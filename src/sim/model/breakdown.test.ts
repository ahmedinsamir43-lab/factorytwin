import { describe, expect, it } from 'vitest';
import type { Dist } from '../../domain/schema/dist';
import { RngStreams } from '../core/rng';
import { Simulator } from '../core/simulator';
import { confidenceInterval } from '../experiment/confidence';
import { Breakdown, freezeMotion, resumeMotion, type MovingResource } from './breakdown';
import { describeEvent, type ModelEvent } from './events';

const c = (value: number): Dist => ({ kind: 'const', value });
const exp = (mean: number): Dist => ({ kind: 'exponential', mean });

/**
 * Prüfumgebung: eine Ressource bearbeitet Aufgaben fester Dauer. Mit `idleS` > 0 folgt auf jede
 * Aufgabe eine Leerlaufphase, in der die Ausfalluhr steht.
 */
function harness(
  spec: { mtbfS: Dist; mttrS: Dist },
  taskS: number,
  idleS: number,
  rep = 0,
): { sim: Simulator<ModelEvent>; bd: Breakdown; done: number[]; operating: () => number } {
  const sim = new Simulator<ModelEvent>({ describe: describeEvent });
  const done: number[] = [];
  let operatingS = 0;
  let since = 0;
  const bd = new Breakdown(sim, spec, new RngStreams(11, rep).stream('failure/R'), 'R', {
    onSuspend: () => {
      operatingS += sim.now - since;
    },
    onResume: () => {
      since = sim.now;
    },
    onStatus: () => undefined,
  });
  const start = () => {
    since = sim.now;
    bd.task(taskS, { k: 'processEnd', line: 0, station: 0 });
    bd.setOperating(true);
  };
  sim.setHandler((ev) => {
    const e = ev.payload;
    if (e.k === 'breakdown') bd.onBreakdown();
    else if (e.k === 'repaired') bd.onRepaired();
    else if (e.k === 'processEnd') {
      operatingS += sim.now - since;
      bd.setOperating(false);
      done.push(sim.now);
      if (idleS > 0) sim.schedule(idleS, { k: 'arrival', line: 0 });
      else start();
    } else if (e.k === 'arrival') start();
  });
  start();
  return { sim, bd, done, operating: () => operatingS };
}

describe('Breakdown – Störungen nach MTBF/MTTR (US-205)', () => {
  it('preempt-resume: Ausfälle verlängern die Aufgabe genau um die Reparaturzeiten', () => {
    // TTF 50 s Betriebszeit, Reparatur 10 s: Ausfälle bei t = 50 und t = 110, Ende bei 140 s.
    const { sim, bd, done } = harness({ mtbfS: c(50), mttrS: c(10) }, 120, 1000);
    sim.run(200);
    expect(done[0]).toBe(140);
    expect(bd.failures).toBe(2);
    expect(bd.downS).toBe(20);
  });

  it('Ausfalluhr zählt Betriebszeit: Leerlauf verschiebt den Ausfall', () => {
    // Aufgabe 30 s, danach 100 s Leerlauf; TTF 50 s ⇒ Ausfall nach 20 s der zweiten Aufgabe (t = 150).
    const { sim, bd, done } = harness({ mtbfS: c(50), mttrS: c(5) }, 30, 100);
    sim.run(170);
    expect(done).toEqual([30, 165]);
    expect(bd.failures).toBe(1);
  });

  it('ohne Störungsangabe keine Ausfallereignisse', () => {
    const sim = new Simulator<ModelEvent>({ describe: describeEvent });
    const bd = new Breakdown(sim, undefined, new RngStreams(1, 0).stream('x'), 'X', {
      onStatus: () => undefined,
    });
    bd.setOperating(true);
    expect(bd.enabled).toBe(false);
    expect(sim.pendingCount).toBe(0);
  });

  it('technische Verfügbarkeit im Langlauf ≈ MTBF / (MTBF + MTTR) im 95-%-KI', () => {
    // Station: MTBF 4 h, MTTR 3 min, exponentiell; dauerhaft in Bearbeitung (Aufgaben à 60 s).
    const a = 14_400 / (14_400 + 180);
    const values: number[] = [];
    for (let rep = 0; rep < 20; rep++) {
      const { sim, bd } = harness({ mtbfS: exp(14_400), mttrS: exp(180) }, 60, 0, rep);
      const T = 2_000_000;
      sim.run(T);
      values.push(1 - bd.downTime(T) / T);
    }
    const ci = confidenceInterval(values);
    expect(ci.low).toBeLessThanOrEqual(a);
    expect(ci.high).toBeGreaterThanOrEqual(a);
    expect(ci.halfWidth).toBeLessThan(0.002);
  });

  it('Ausfallrate je Betriebsstunde unabhängig vom Leerlaufanteil', () => {
    // Halbe Auslastung: Ausfälle je Betriebszeit ≈ 1 / MTBF, je Kalenderzeit nur die Hälfte.
    const rates: number[] = [];
    for (let rep = 0; rep < 20; rep++) {
      const { sim, bd, operating } = harness({ mtbfS: exp(3600), mttrS: c(60) }, 100, 100, rep);
      sim.run(1_000_000);
      rates.push((bd.failures / operating()) * 3600);
    }
    const ci = confidenceInterval(rates);
    expect(ci.low).toBeLessThanOrEqual(1);
    expect(ci.high).toBeGreaterThanOrEqual(1);
  });

  it('Warm-up-Reset zählt einen laufenden Ausfall ab dem Reset', () => {
    const { sim, bd } = harness({ mtbfS: c(50), mttrS: c(10) }, 1000, 0);
    sim.run(55);
    expect(bd.down).toBe(true);
    bd.resetStats();
    expect(bd.failures).toBe(1);
    expect(bd.downTime(58)).toBe(3);
  });

  it('Fahrbewegung wird an der aktuellen Position angehalten und mit Restdauer fortgesetzt', () => {
    const v: MovingResource = {
      motion: { x0: 0, y0: 0, x1: 10, y1: 0, t0: 0, t1: 10 },
      position: { x: 10, y: 0 },
      frozenEnd: undefined,
    };
    freezeMotion(v, 4);
    expect(v.position).toEqual({ x: 4, y: 0 });
    expect(v.motion).toBeUndefined();
    resumeMotion(v, 30, 6);
    expect(v.motion).toEqual({ x0: 4, y0: 0, x1: 10, y1: 0, t0: 30, t1: 36 });
    expect(v.position).toEqual({ x: 10, y: 0 });
    // ohne laufende Bewegung (Lastwechsel) bleibt die Position unverändert
    const w: MovingResource = { motion: undefined, position: { x: 1, y: 2 }, frozenEnd: undefined };
    freezeMotion(w, 5);
    resumeMotion(w, 9, 3);
    expect(w.position).toEqual({ x: 1, y: 2 });
    expect(w.motion).toBeUndefined();
  });

  it('geplanter Ausfall (US-209): hält die Aufgabe an, verlängert sich, zieht keine neue Ausfallzeit', () => {
    // TTF 1000 s Betriebszeit; Aufgabe 300 s; geplanter Ausfall bei t = 100 für 50 s, verlängert auf 120 s
    const { sim, bd, done } = harness({ mtbfS: c(1000), mttrS: c(10) }, 300, 10_000);
    sim.run(100);
    bd.forceDown(50);
    sim.run(130);
    bd.forceDown(90); // bis t = 220
    sim.run(1000);
    expect(done[0]).toBe(300 + 120);
    expect(bd.forced).toBe(2);
    expect(bd.failures).toBe(0);
    expect(bd.downS).toBe(120);
  });
});
