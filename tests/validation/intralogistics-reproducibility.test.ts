import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { scenarioSchema } from '../../src/domain/schema/scenario';
import {
  ci95,
  contains,
  fmt,
  kpi,
  loadDemo,
  newModel,
  runModel,
} from './support/factory-reference';
import { forkliftType, inboundMinimal, loadDemoV1 } from './support/logistics-reference';

/**
 * Reproduzierbarkeit, getrennte Zufallszahlenströme und Regression (Prüflauf 6).
 *
 * - Gleicher Seed ⇒ identischer Protokoll-Hash (Demo v1 mit Staplern und LKW).
 * - Anderer Seed ⇒ anderer Hash, Kennzahlen statistisch verträglich (2 × 10 Replikationen).
 * - CRN: Die LKW-Ankünfte (Strom inbound/<Fenster>) hängen nicht von Flotte oder Umschlagzeiten
 *   der Stapler ab.
 * - Regression: Das M1-Referenzszenario v0 liefert mit dem M2-Kern dieselben Protokoll-Hashes
 *   wie der M1-Kern (Commit d56b7ea) mit nachgebildeter Korrektur V-12 (siehe unten).
 */

describe('Reproduzierbarkeit Demo v1', () => {
  it.each([2026, 7, 4711])(
    'Seed %i: zwei Läufe ⇒ identischer Hash und identische Kennzahlen',
    (seed) => {
      const s = loadDemoV1();
      const a = runModel(s, seed, 0);
      const b = runModel(s, seed, 0);
      expect(b.eventLogHash).toBe(a.eventLogHash);
      expect(b.kpis).toEqual(a.kpis);
    },
  );

  it('anderer Seed ⇒ anderer Hash, Staplerauslastung und Ausbringung statistisch verträglich', () => {
    const s = loadDemoV1();
    const hashes = new Set<string>();
    const dUtil: number[] = [];
    const dThr: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const ra = runModel(s, 2026, rep);
      const rb = runModel(s, 4711, rep);
      hashes.add(ra.eventLogHash);
      hashes.add(rb.eventLogHash);
      dUtil.push(kpi(rb, 'forklift.utilization') - kpi(ra, 'forklift.utilization'));
      dThr.push(kpi(rb, 'throughputPerH') - kpi(ra, 'throughputPerH'));
    }
    const cu = ci95(dUtil);
    const ct = ci95(dThr);
    console.info(
      `[Repro v1] Differenz Auslastung ${fmt(cu, 5)}, Ausbringung ${fmt(ct, 3)} /h; ` +
        `${String(hashes.size)} verschiedene Hashes von 20`,
    );
    expect(hashes.size).toBe(20);
    expect(contains(cu, 0)).toBe(true);
    expect(contains(ct, 0)).toBe(true);
  });
});

describe('Getrennte Zufallszahlenströme (CRN)', () => {
  function arrivals(s: Scenario, seed: number): number[] {
    const m = newModel(s, seed, 0);
    const out: number[] = [];
    let n = 0;
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      const k = m.kpis()['inbound.trucks'] ?? 0;
      if (k > n) out.push(m.sim.now);
      n = k;
    }
    return out;
  }
  const base = (forklifts: number) =>
    inboundMinimal({
      doors: 1,
      arrivals: [1800, 2400],
      periodS: 3600,
      units: 4,
      forklifts,
      runLengthS: 12 * 3600,
      delayS: { kind: 'triangular', min: -600, mode: 0, max: 1800 },
    });

  it('LKW-Ankünfte unabhängig von Staplerzahl und stochastischen Umschlagzeiten', () => {
    const ref = arrivals(base(1), 99);
    expect(ref.length).toBeGreaterThan(20);
    const more = base(3);
    const slow = base(2);
    forkliftType(slow).loadTimePerLtS = { kind: 'triangular', min: 10, mode: 25, max: 60 };
    forkliftType(slow).unloadTimePerLtS = { kind: 'exponential', mean: 20 };
    expect(arrivals(more, 99)).toEqual(ref);
    expect(arrivals(slow, 99)).toEqual(ref);
    expect(arrivals(base(1), 100)).not.toEqual(ref);
  });

  it('Schema: Fahrzeug- und Zeitfenster-IDs sind eindeutig (sonst gemeinsame Ströme)', () => {
    const dupVehicle = structuredClone(loadDemoV1());
    const v = dupVehicle.fleet[2];
    if (v) v.id = 'STA-1';
    const dupWindow = structuredClone(loadDemoV1());
    const w = dupWindow.inbound?.windows[1];
    if (w) w.id = 'LKW-00';
    expect(scenarioSchema.safeParse(dupVehicle).success).toBe(false);
    expect(scenarioSchema.safeParse(dupWindow).success).toBe(false);
  });
});

describe('Regression M1 → M2 (Referenzszenario v0)', () => {
  // Referenzhashes des M2-Kerns (Commit f045278) auf scenarios/reference/demo-cockpit-v0.json.
  // Begründung der Änderung gegenüber M1 (366f0834, 27bcd6ca, de174410, 5fc6db08): Korrektur V-12
  // (Kartenanlage vor dem ersten Takt). Prüflauf 7 hat einen M1-Kern (d56b7ea) nachgebildet, der
  // sich nur in dieser Korrektur unterscheidet; er liefert auf v0 in 36 von 36 Läufen (3 Varianten,
  // 4 Seeds, 3 Replikationen) dieselben Hashes und Kennzahlen wie der M2-Kern (Abweichung nur
  // tugger.utilization im Rundungsrauschen < 1e-15). Die Logik der Prüfläufe 1 bis 5 gilt damit
  // bis auf den Regelkreis LR-010/07-0950 fort.
  it.each([
    [2026, 0, 'c997c713'],
    [2026, 1, '72c7a52b'],
    [2026, 9, '752bf7b9'],
    [4711, 0, '13cc73d4'],
  ] as const)('Seed %i, Rep. %i: Hash %s (M1 mit Korrektur V-12)', (seed, rep, hash) => {
    expect(runModel(loadDemo(), seed, rep).eventLogHash).toBe(hash);
  });
});
