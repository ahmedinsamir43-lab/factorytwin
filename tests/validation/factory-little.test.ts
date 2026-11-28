import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import {
  ci95,
  contains,
  fmt,
  kpi,
  lineOnly,
  loadDemo,
  must,
  runModel,
} from './support/factory-reference';

/**
 * Little's Law L = λ · W für die gesamte Linie und analytische Warteschlangenfälle im
 * Fabrikmodell (asynchroner Modus, US-108).
 *
 * - M/M/1 als einstationige asynchrone Linie mit exponentieller Einlastung und Bearbeitung:
 *   ρ = λ/μ, L = ρ/(1 − ρ), W = 1/(μ − λ).
 * - Tandem zweier M/M/1-Stationen mit (praktisch) unbegrenztem Zwischenpuffer (Jackson-Netz):
 *   L = Σ ρ_i/(1 − ρ_i), W = Σ 1/(μ_i − λ), ρ_i = λ/μ_i.
 * - Stochastisches Demo-Szenario (synchron, Fehlteile, Überzug): L − λ̂ · Ŵ.
 *
 * Statistik: 20 bzw. 10 Replikationen, verworfene Einschwingphase, 95-%-KI (t-Verteilung)
 * über die Replikationsmittel; bestanden, wenn der analytische Wert im KI liegt. Seeds vorab
 * fest gewählt. Little auf Pfadebene: Abweichung L − λ̂Ŵ nur durch Randeffekte, Mittel 0.
 *
 * Befund V-10 (Testanlage, wie V-1): Die Erstfassung prüfte in den Warteschlangenfällen
 * zusätzlich L − λ̂Ŵ = 0 im KI, also sechs 95-%-Intervalle je Test ohne Niveauanpassung. Beim
 * Tandem lag L − λ̂Ŵ bei 0,00039 [0,00002; 0,00076]. Dieselbe Seed-Folge mit 200 Replikationen
 * ergibt −0,00015 [−0,00053; 0,00024], ein zweiter Seed 0,00003 [−0,00028; 0,00035]; von
 * zehn 20er-Blöcken schließt einer 0 aus (nominal 5 %). Die Warteschlangenfälle prüfen daher nur
 * ihren Gegenstand (analytische Werte); Little für die Linie prüft der Demo-Fall unten. Seed und
 * Niveau unverändert, der Wert wird weiter ausgegeben.
 */

interface Case {
  readonly name: string;
  readonly means: readonly number[];
  readonly buffers: readonly number[];
  readonly seed: number;
}

const LAMBDA = 1 / 90;

const cases: readonly Case[] = [
  { name: 'M/M/1 ρ = 0,8', means: [72], buffers: [], seed: 20261201 },
  {
    name: 'Tandem M/M/1 → M/M/1, ρ = 0,5 / 0,8',
    means: [45, 72],
    buffers: [100_000],
    seed: 20261202,
  },
];

function queueScenario(c: Case): Scenario {
  return lineOnly(
    c.means.map(() => 0),
    'asynchronous',
    {
      interArrival: { kind: 'exponential', mean: 1 / LAMBDA },
      processTimes: c.means.map((mean) => ({ kind: 'exponential', mean })),
      buffers: c.buffers,
      warmUpS: 200_000,
      runLengthS: 2_000_000,
    },
  );
}

describe('Analytische Warteschlangen im Fabrikmodell (20 Replikationen)', () => {
  it.each(cases)('$name: ρ_i, L, W, Ausbringung und Little im 95-%-KI', (c) => {
    const s = queueScenario(c);
    const ids = must(s.lines[0], 'Linie').stations.map((st) => st.id);
    const rho = c.means.map((m) => LAMBDA * m);
    const expected = {
      L: rho.reduce((a, r) => a + r / (1 - r), 0),
      W: c.means.reduce((a, m) => a + 1 / (1 / m - LAMBDA), 0),
      TH: LAMBDA * 3600,
    };
    const obs = {
      L: [] as number[],
      W: [] as number[],
      TH: [] as number[],
      little: [] as number[],
    };
    const util: number[][] = ids.map(() => []);
    for (let rep = 0; rep < 20; rep++) {
      const r = runModel(s, c.seed, rep);
      const L = kpi(r, 'wipMean');
      const W = kpi(r, 'leadTimeMeanMin') * 60;
      const th = kpi(r, 'throughputPerH');
      obs.L.push(L);
      obs.W.push(W);
      obs.TH.push(th);
      obs.little.push(L - (th / 3600) * W);
      ids.forEach((id, i) =>
        util[i]?.push((r.stationStates[id]?.working ?? 0) / s.experiment.runLengthS),
      );
    }
    const ci = {
      L: ci95(obs.L),
      W: ci95(obs.W),
      TH: ci95(obs.TH),
      little: ci95(obs.little),
      util: util.map((u) => ci95(u)),
    };
    console.info(
      `[${c.name}] L = ${fmt(ci.L)} (erw. ${expected.L}); W = ${fmt(ci.W, 2)} s (erw. ${expected.W}); ` +
        `TH = ${fmt(ci.TH)} /h (erw. ${expected.TH}); ρ = ${ci.util.map((u) => fmt(u)).join(' / ')} ` +
        `(erw. ${rho.join(' / ')}); L − λ̂Ŵ = ${fmt(ci.little, 5)}`,
    );
    expect(contains(ci.L, expected.L)).toBe(true);
    expect(contains(ci.W, expected.W)).toBe(true);
    expect(contains(ci.TH, expected.TH)).toBe(true);
    ci.util.forEach((u, i) => {
      expect(contains(u, rho[i] ?? Number.NaN)).toBe(true);
    });
    // Little auf Pfadebene: nur Randeffekte der Größenordnung L · W / T (siehe V-10)
    expect(Math.abs(ci.little.mean)).toBeLessThan(
      (expected.L * expected.W) / s.experiment.runLengthS,
    );
  });
});

describe("Little's Law für die Linie im stochastischen Demo-Szenario (10 Replikationen)", () => {
  it.each([
    { name: 'Basisfall (S-1)', cards: 10 },
    { name: 'Sollkartenzahl Airbag LL', cards: 13 },
  ])('$name: L − λ̂ · Ŵ = 0 im 95-%-KI', ({ cards }) => {
    const s = loadDemo();
    for (const o of s.layout.objects)
      if (o.type === 'lineRack')
        for (const sl of o.slots) if (sl.partNo === '81-5001-L') sl.initialFullLT = cards;
    for (const p of s.supply) if (p.kind === 'kanban' && p.partNo === '81-5001-L') p.cards = cards;
    const diff: number[] = [];
    const rel: number[] = [];
    const L: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const r = runModel(s, 2026, rep);
      const l = kpi(r, 'wipMean');
      const lw = (kpi(r, 'throughputPerH') / 3600) * kpi(r, 'leadTimeMeanMin') * 60;
      L.push(l);
      diff.push(l - lw);
      rel.push(kpi(r, 'littleDeviation'));
      // Kennzahl littleDeviation = (L − λ̂Ŵ)/L, unabhängig nachgerechnet
      expect(Math.abs(kpi(r, 'littleDeviation') - (l - lw) / l)).toBeLessThanOrEqual(1e-12);
    }
    const ciD = ci95(diff);
    const ciR = ci95(rel);
    console.info(
      `[Little Demo ${cards} Karten] L = ${fmt(ci95(L))}; L − λ̂Ŵ = ${fmt(ciD, 5)}; ` +
        `relativ ${fmt(ciR, 6)}`,
    );
    expect(contains(ciD, 0)).toBe(true);
    expect(contains(ciR, 0)).toBe(true);
  });
});
