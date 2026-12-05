import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import {
  DET_TOL,
  c,
  ci95,
  contains,
  fmt,
  kpi,
  must,
  newModel,
  relErr,
  runModel,
} from './support/factory-reference';
import { loadDemoV1, referenceBase } from './support/logistics-reference';

/**
 * Durchlaufzeit ab Einsteuern und Little's Law für Linien mit JIS-Perlenkette (Befund K-neu-1),
 * Prüflauf 10.
 *
 * Mit JIS wird jede Einheit L = ⌈Abrufvorlauf / Takt⌉ Takte vor dem Einsteuern abgerufen. Der
 * Umlaufbestand L_WIP zählt ab dem Einsteuern in die erste Station; die Durchlaufzeit W muss ab
 * demselben Zeitpunkt zählen, sonst ist W um L · Takt zu groß und L = λ · W verletzt.
 *
 * - Deterministisch (rel. Toleranz 1e-9): getaktete Linie, n Stationen, Bearbeitung < Takt, kein
 *   Fehlteil ⇒ W = n · Takt, L_WIP = n, λ = 1 / Takt, Little exakt.
 *   Vor der Korrektur (4a8f885): W = (n + L) · Takt = 124,8 min statt 8,4 min.
 * - Stochastisch (Demo v1 und Demo v1 mit Vertauschung/Falschteil): 10 Replikationen mit
 *   Einschwingphase des Szenarios, 95-%-KI (t-Verteilung) über L − λ̂ · Ŵ enthält 0; außerdem
 *   Ŵ ≥ n · Takt je Replikation (getaktete Linie kann nicht schneller sein).
 */

describe('Durchlaufzeit ab Einsteuern (deterministisch, JIS aktiv)', () => {
  it('W = n · Takt, L = n, λ = 1/Takt, Little exakt', () => {
    const s = referenceBase();
    s.bom = s.bom.filter((b) => b.partNo.startsWith('81-200'));
    const line = must(s.lines[0], 'Linie');
    for (const st of line.stations) st.processTimeS = c(60);
    const T = line.taktTimeS;
    const n = line.stations.length;
    const p = must(
      s.supply.find((x) => x.kind === 'jis'),
      'JIS-Politik',
    );
    p.swapProbability = 0;
    p.wrongPartProbability = 0;
    p.supplierTransitS = c(5400);
    // Schlupf ≥ 15 min (siehe jis-sequence.test.ts): L = n_Gestell − 1 + ⌈(Transfer + 900)/Takt⌉
    const lookahead = 9 + Math.ceil((5400 + 900) / T);
    p.callOffLeadTimeS = lookahead * T;
    s.experiment = { ...s.experiment, warmUpS: 3 * 3600, runLengthS: 12 * 3600 };
    const r = newModel(s).run();
    expect(lookahead).toBeGreaterThan(1);
    expect(kpi(r, 'jis.racksDelivered')).toBeGreaterThan(0);
    expect(kpi(r, 'jis.missingPositionEvents')).toBe(0);
    expect(kpi(r, 'stopMissingPartMin')).toBe(0);
    expect(relErr(kpi(r, 'leadTimeMeanMin') * 60, n * T)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'wipMean'), n)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'throughputPerH'), 3600 / T)).toBeLessThan(DET_TOL);
    expect(Math.abs(kpi(r, 'littleDeviation'))).toBeLessThan(DET_TOL);
  });
});

function demoVariant(opts: { swap?: number; wrong?: number; leadS?: number }): Scenario {
  const s = structuredClone(loadDemoV1());
  const p = must(
    s.supply.find((x) => x.kind === 'jis'),
    'JIS-Politik',
  );
  if (opts.swap !== undefined) p.swapProbability = opts.swap;
  if (opts.wrong !== undefined) p.wrongPartProbability = opts.wrong;
  if (opts.leadS !== undefined) p.callOffLeadTimeS = opts.leadS;
  return s;
}

describe("Little's Law für Linien mit JIS (10 Replikationen, 95-%-KI)", () => {
  it.each([
    { name: 'Demo v1', swap: undefined, wrong: undefined, leadS: undefined },
    {
      name: 'Demo v1, Vertauschung 5 %, Falschteil 1 %, Vorlauf 100 min',
      swap: 0.05,
      wrong: 0.01,
      leadS: 6000,
    },
  ])('$name: L − λ̂ · Ŵ = 0 im KI, Ŵ ≥ n · Takt', ({ swap, wrong, leadS }) => {
    const s = demoVariant({ swap, wrong, leadS });
    const line = must(s.lines[0], 'Linie');
    const minW = line.stations.length * line.taktTimeS;
    expect(s.experiment.warmUpS).toBeGreaterThan(0);
    const diff: number[] = [];
    const rel: number[] = [];
    const W: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const r = runModel(s, 2026, rep);
      const L = kpi(r, 'wipMean');
      const w = kpi(r, 'leadTimeMeanMin') * 60;
      const lw = (kpi(r, 'throughputPerH') / 3600) * w;
      W.push(w);
      diff.push(L - lw);
      rel.push(kpi(r, 'littleDeviation'));
      expect(Math.abs(kpi(r, 'littleDeviation') - (L - lw) / L)).toBeLessThanOrEqual(1e-12);
      expect(w).toBeGreaterThanOrEqual(minW - 1e-9);
    }
    const ciD = ci95(diff);
    const ciR = ci95(rel);
    console.info(
      `[Little JIS ${String(swap)}/${String(wrong)}] W = ${fmt(ci95(W), 2)} s; ` +
        `L − λ̂Ŵ = ${fmt(ciD, 5)}; relativ ${fmt(ciR, 6)}`,
    );
    expect(contains(ciD, 0)).toBe(true);
    expect(contains(ciR, 0)).toBe(true);
  });
});
