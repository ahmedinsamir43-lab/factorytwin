import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import type { ConfidenceInterval } from '../../src/sim/experiment/confidence';
import { runReplications } from '../../src/sim/experiment/replications';
import { formatCi, relErr, simulateGg1, type Gg1Params } from './support/gg1-model';

/**
 * Validierung am Warteschlangensystem M/M/1 (VDI 3633, analytischer Referenzfall).
 *
 * Analytisch (λ < μ): ρ = λ/μ, L = ρ/(1−ρ), W = 1/(μ−λ), Lq = ρ²/(1−ρ), Wq = ρ/(μ−λ).
 * Auswertung: R = 20 unabhängige Replikationen, verworfene Einschwingphase, 95-%-KI über die
 * Replikationsmittelwerte mit t-Verteilung (src/sim/experiment/confidence.ts).
 * Bestanden, wenn der analytische Wert im KI liegt. Seeds sind vorab fest gewählt.
 */

interface LoadCase {
  readonly name: string;
  readonly lambda: number;
  readonly mu: number;
  readonly warmUp: number;
  readonly runLength: number;
  readonly seed: number;
}

const cases: readonly LoadCase[] = [
  { name: 'ρ = 0,5', lambda: 0.5, mu: 1, warmUp: 1_000, runLength: 10_000, seed: 20261128 },
  { name: 'ρ = 0,8', lambda: 0.8, mu: 1, warmUp: 2_000, runLength: 20_000, seed: 20261129 },
];
const REPLICATIONS = 20;

function mm1Params(c: LoadCase): Gg1Params {
  return {
    interarrival: { kind: 'exponential', mean: 1 / c.lambda },
    service: { kind: 'exponential', mean: 1 / c.mu },
    warmUp: c.warmUp,
    runLength: c.runLength,
  };
}

function analytic(lambda: number, mu: number) {
  const rho = lambda / mu;
  return {
    rho,
    L: rho / (1 - rho),
    W: 1 / (mu - lambda),
    Lq: (rho * rho) / (1 - rho),
    Wq: rho / (mu - lambda),
    lambdaHat: lambda,
    throughput: lambda,
  };
}

function contains(ci: ConfidenceInterval, value: number): boolean {
  return ci.low <= value && value <= ci.high;
}

describe.each(cases)('M/M/1 $name (λ = $lambda, μ = $mu)', (c) => {
  const experiment = runReplications(
    (streams: RngStreams) => {
      const r = simulateGg1(streams, mm1Params(c));
      return {
        rho: r.rho,
        L: r.L,
        Lq: r.Lq,
        W: r.W,
        Wq: r.Wq,
        lambdaHat: r.lambdaHat,
        throughput: r.throughput,
        littleL: r.L - r.lambdaHat * r.W,
        littleLq: r.Lq - r.lambdaHat * r.Wq,
        littleRho: r.rho - r.lambdaHat * r.S,
      };
    },
    { seed: c.seed, replications: REPLICATIONS },
  );
  const expected = analytic(c.lambda, c.mu);

  it.each(Object.keys(expected) as (keyof typeof expected)[])(
    'analytischer Wert von %s liegt im 95-%-KI',
    (key) => {
      const ci = experiment.summary[key];
      if (!ci) throw new Error(`Kennzahl ${key} fehlt`);
      console.info(
        `[M/M/1 ${c.name}] ${key}: erwartet ${expected[key].toFixed(4)}, ` +
          `simuliert ${formatCi(ci)} (n = ${ci.n})`,
      );
      expect(ci.n).toBeGreaterThanOrEqual(10);
      expect(ci.level).toBe(0.95);
      expect(contains(ci, expected[key])).toBe(true);
    },
  );

  it("Little's Law L = λ·W, Lq = λ·Wq, ρ = λ·E[S]: Differenz-KI enthält 0", () => {
    for (const key of ['littleL', 'littleLq', 'littleRho'] as const) {
      const ci = experiment.summary[key];
      if (!ci) throw new Error(`Kennzahl ${key} fehlt`);
      console.info(`[M/M/1 ${c.name}] ${key} (L̂ − λ̂·Ŵ): ${formatCi(ci, 5)}`);
      expect(contains(ci, 0)).toBe(true);
    }
  });
});

describe("Little's Law auf dem Stichprobenpfad (M/M/1 ρ = 0,8, leerlaufend, rel. Toleranz 1e-9)", () => {
  // Startet leer und läuft leer ⇒ ∫N(t)dt = Σ Verweilzeiten exakt, also L̄ = λ̂·W̄ ohne Randterm.
  // Gleiches gilt für Warteschlange (Lq = λ̂·Wq) und Station (ρ = λ̂·S̄).
  it.each([1, 2, 3])('Replikation %i', (replication) => {
    const params: Gg1Params = {
      interarrival: { kind: 'exponential', mean: 1 / 0.8 },
      service: { kind: 'exponential', mean: 1 },
      warmUp: 0,
      runLength: 20_000,
      drain: true,
    };
    const r = simulateGg1(new RngStreams(4242, replication), params);
    expect(r.finalInSystem).toBe(0);
    expect(r.arrivals).toBe(r.departures);
    console.info(
      `[Little Pfad r=${replication}] n=${r.arrivals}, L̄=${r.L.toFixed(6)}, λ̂·W̄=${(r.lambdaHat * r.W).toFixed(6)}, ` +
        `rel. Fehler L=${relErr(r.lambdaHat * r.W, r.L).toExponential(2)}, ` +
        `Lq=${relErr(r.lambdaHat * r.Wq, r.Lq).toExponential(2)}, ρ=${relErr(r.lambdaHat * r.S, r.rho).toExponential(2)}`,
    );
    expect(relErr(r.lambdaHat * r.W, r.L)).toBeLessThanOrEqual(1e-9);
    expect(relErr(r.lambdaHat * r.Wq, r.Lq)).toBeLessThanOrEqual(1e-9);
    expect(relErr(r.lambdaHat * r.S, r.rho)).toBeLessThanOrEqual(1e-9);
  });
});
