import { describe, expect, it } from 'vitest';
import type { Dist } from '../../src/domain/schema/dist';
import { moments, sample } from '../../src/sim/core/distributions';
import type { RngStreams } from '../../src/sim/core/rng';
import { confidenceInterval, tQuantile } from '../../src/sim/experiment/confidence';
import { runReplications } from '../../src/sim/experiment/replications';
import { relErr } from './support/gg1-model';

/**
 * Statistische Auswertung: Genauigkeit der t-Quantile und Überdeckungswahrscheinlichkeit des
 * 95-%-Konfidenzintervalls aus runReplications.
 */

/**
 * Verteilungsfunktion der t-Verteilung in geschlossener Form für ganzzahlige Freiheitsgrade
 * (Abramowitz/Stegun 1964, Gl. 26.7.3 und 26.7.4), als unabhängige Referenz.
 */
function tCdfClosedForm(t: number, nu: number): number {
  const theta = Math.atan(t / Math.sqrt(nu));
  const c2 = Math.cos(theta) ** 2;
  let a: number;
  if (nu % 2 === 1) {
    let sum = 0;
    if (nu > 1) {
      let term = Math.cos(theta);
      sum = term;
      for (let k = 3; k <= nu - 2; k += 2) {
        term *= ((k - 1) / k) * c2;
        sum += term;
      }
    }
    a = (2 / Math.PI) * (theta + Math.sin(theta) * sum);
  } else {
    let term = 1;
    let sum = 1;
    for (let k = 2; k <= nu - 2; k += 2) {
      term *= ((k - 1) / k) * c2;
      sum += term;
    }
    a = Math.sin(theta) * sum;
  }
  return 0.5 * (1 + a);
}

function tQuantileReference(p: number, nu: number): number {
  let lo = 0;
  let hi = 1;
  while (tCdfClosedForm(hi, nu) < p) hi *= 2;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    if (tCdfClosedForm(mid, nu) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

describe('t-Quantile gegen geschlossene Form (rel. Toleranz 1e-9)', () => {
  it('Referenzimplementierung ist plausibel: ν = 1 ⇒ tan(π(p − ½)), ν = 2 geschlossen', () => {
    expect(relErr(tQuantileReference(0.975, 1), Math.tan(Math.PI * 0.475))).toBeLessThan(1e-14);
    const p = 0.975;
    const t2 = (2 * p - 1) / Math.sqrt(2 * p * (1 - p));
    expect(relErr(tQuantileReference(p, 2), t2)).toBeLessThan(1e-14);
  });

  it('tQuantile(p, ν) für p ∈ {0,95; 0,975; 0,995}, ν = 1 … 60', () => {
    let worst = { err: 0, p: 0, nu: 0 };
    for (const p of [0.95, 0.975, 0.995]) {
      for (let nu = 1; nu <= 60; nu++) {
        const err = relErr(tQuantile(p, nu), tQuantileReference(p, nu));
        if (err > worst.err) worst = { err, p, nu };
      }
    }
    console.info(
      `[t-Quantil] größter rel. Fehler ${worst.err.toExponential(2)} bei p = ${worst.p}, ν = ${worst.nu}`,
    );
    expect(worst.err).toBeLessThanOrEqual(1e-9);
  });

  it('Halbweite des 95-%-KI für n = 10 (rel. Toleranz 1e-9)', () => {
    const values = [3.1, 2.7, 4.4, 3.9, 2.2, 3.3, 5.0, 2.9, 3.6, 4.1];
    const n = values.length;
    const mean = values.reduce((s, v) => s + v, 0) / n;
    const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
    const expected = (tQuantileReference(0.975, n - 1) * sd) / Math.sqrt(n);
    const ci = confidenceInterval(values);
    expect(relErr(ci.mean, mean)).toBeLessThanOrEqual(1e-9);
    expect(relErr(ci.halfWidth, expected)).toBeLessThanOrEqual(1e-9);
  });
});

/** Zweiseitiger exakter Annahmebereich [kLo, kHi] der Binomialverteilung B(n, p) zum Niveau α. */
function binomialAcceptance(n: number, p: number, alpha: number): [number, number] {
  const logFact: number[] = [0];
  for (let i = 1; i <= n; i++) logFact.push((logFact[i - 1] ?? 0) + Math.log(i));
  const pmf = (k: number) =>
    Math.exp(
      (logFact[n] ?? 0) -
        (logFact[k] ?? 0) -
        (logFact[n - k] ?? 0) +
        k * Math.log(p) +
        (n - k) * Math.log(1 - p),
    );
  let lo = 0;
  let cum = 0;
  while (cum + pmf(lo) <= alpha / 2) cum += pmf(lo++);
  let hi = n;
  cum = 0;
  while (cum + pmf(hi) <= alpha / 2) cum += pmf(hi--);
  return [lo, hi];
}

describe('Überdeckung des 95-%-KI aus runReplications', () => {
  const EXPERIMENTS = 2_000;
  const REPLICATIONS = 10;
  const ALPHA = 0.001;

  interface CoverageCase {
    readonly name: string;
    readonly dist: Dist;
    /** Stichprobenumfang je Replikation; Replikationsergebnis = Stichprobenmittel. */
    readonly samplesPerReplication: number;
    readonly seedBase: number;
  }
  const coverageCases: readonly CoverageCase[] = [
    {
      name: 'Normalverteilung N(5; 2²) (gestutzt bei ±10σ), Replikationsergebnis = 1 Ziehung',
      dist: { kind: 'normalTrunc', mean: 5, sd: 2, min: -15, max: 25 },
      samplesPerReplication: 1,
      seedBase: 100_000,
    },
    {
      name: 'Exponentialverteilung (Mittelwert 2), Replikationsergebnis = Mittel aus 50 Ziehungen',
      dist: { kind: 'exponential', mean: 2 },
      samplesPerReplication: 50,
      seedBase: 200_000,
    },
  ];

  it.each(coverageCases)('$name', (c) => {
    const trueMean = moments(c.dist).mean;
    const run = (streams: RngStreams) => {
      const rng = streams.stream('x');
      let sum = 0;
      for (let i = 0; i < c.samplesPerReplication; i++) sum += sample(c.dist, rng);
      return { x: sum / c.samplesPerReplication };
    };
    let covered = 0;
    for (let e = 0; e < EXPERIMENTS; e++) {
      const ci = runReplications(run, { seed: c.seedBase + e, replications: REPLICATIONS }).summary
        .x;
      if (!ci) throw new Error('KI fehlt');
      if (ci.low <= trueMean && trueMean <= ci.high) covered++;
    }
    const [kLo, kHi] = binomialAcceptance(EXPERIMENTS, 0.95, ALPHA);
    console.info(
      `[KI-Überdeckung] ${c.name}: ${covered}/${EXPERIMENTS} = ${(covered / EXPERIMENTS).toFixed(4)}, ` +
        `Annahmebereich [${kLo}; ${kHi}] (α = ${ALPHA})`,
    );
    expect(covered).toBeGreaterThanOrEqual(kLo);
    expect(covered).toBeLessThanOrEqual(kHi);
  });
});
