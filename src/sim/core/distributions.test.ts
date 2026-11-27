import { describe, expect, it } from 'vitest';
import { distSchema, type Dist } from '../../domain/schema/dist';
import { moments, quantile, sample } from './distributions';
import { RngStreams } from './rng';

const N = 100_000;
const Z99 = 2.576;

/** Prüft Stichprobenmittel und -varianz gegen die analytischen Werte im 99-%-Konfidenzintervall. */
function checkMoments(dist: Dist, sourceId: string) {
  const parsed = distSchema.parse(dist);
  const rng = new RngStreams(20261127).stream(sourceId);
  const xs = new Float64Array(N);
  for (let i = 0; i < N; i++) xs[i] = sample(parsed, rng);
  let mean = 0;
  for (const x of xs) mean += x;
  mean /= N;
  let m2 = 0;
  let m4 = 0;
  for (const x of xs) {
    const d = x - mean;
    m2 += d * d;
    m4 += d ** 4;
  }
  const s2 = m2 / (N - 1);
  m4 /= N;
  const th = moments(parsed);
  expect(Math.abs(mean - th.mean)).toBeLessThanOrEqual(Z99 * Math.sqrt(th.variance / N));
  // Standardfehler der Stichprobenvarianz ≈ √((μ₄ − σ⁴) / n)
  expect(Math.abs(s2 - th.variance)).toBeLessThanOrEqual(Z99 * Math.sqrt((m4 - s2 * s2) / N));
  return xs;
}

describe('Verteilungen (Inversionsverfahren)', () => {
  it('Gleichverteilung', () => {
    checkMoments({ kind: 'uniform', min: 2, max: 5 }, 'u');
  });

  it('Dreiecksverteilung (asymmetrisch, wie Bearbeitungszeit 0,80/0,90/1,02 · 72 s)', () => {
    const xs = checkMoments({ kind: 'triangular', min: 57.6, mode: 64.8, max: 73.44 }, 't');
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(57.6);
    expect(Math.max(...xs)).toBeLessThanOrEqual(73.44);
  });

  it('Exponentialverteilung', () => {
    checkMoments({ kind: 'exponential', mean: 600 }, 'e');
  });

  it('gestutzte Normalverteilung (symmetrisch und einseitig im Ausläufer)', () => {
    checkMoments({ kind: 'normalTrunc', mean: 60, sd: 6, min: 45, max: 75 }, 'n1');
    const xs = checkMoments({ kind: 'normalTrunc', mean: 0, sd: 1, min: 2, max: 4 }, 'n2');
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...xs)).toBeLessThanOrEqual(4);
  });

  it('Lognormalverteilung über Mittelwert und Variationskoeffizient', () => {
    checkMoments({ kind: 'lognormal', mean: 600, cv: 0.5 }, 'l1');
  });

  it('gestutzte Lognormalverteilung', () => {
    const xs = checkMoments({ kind: 'lognormal', mean: 600, cv: 1, min: 120, max: 1800 }, 'l2');
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(120);
    expect(Math.max(...xs)).toBeLessThanOrEqual(1800);
    checkMoments({ kind: 'lognormal', mean: 10, cv: 0.3, max: 12 }, 'l3');
  });

  it('stetige empirische Verteilung', () => {
    checkMoments(
      {
        kind: 'empirical',
        points: [
          { value: 0, cumProb: 0 },
          { value: 10, cumProb: 0.5 },
          { value: 12, cumProb: 0.5 },
          { value: 30, cumProb: 1 },
        ],
      },
      'emp',
    );
  });

  it('konstante Verteilung', () => {
    const d: Dist = { kind: 'const', value: 72 };
    expect(sample(d, new RngStreams(1).stream('c'))).toBe(72);
    expect(moments(d)).toEqual({ mean: 72, variance: 0 });
  });

  it('Quantilfunktionen sind monoton steigend in u (Voraussetzung für CRN)', () => {
    const dists: Dist[] = [
      { kind: 'triangular', min: 1, mode: 2, max: 4 },
      { kind: 'normalTrunc', mean: 0, sd: 1, min: 2, max: 4 },
      { kind: 'lognormal', mean: 5, cv: 0.8, min: 1, max: 20 },
      { kind: 'exponential', mean: 3 },
    ];
    for (const d of dists) {
      let prev = Number.NEGATIVE_INFINITY;
      for (let u = 0.001; u < 1; u += 0.001) {
        const x = quantile(d, u);
        expect(x).toBeGreaterThanOrEqual(prev);
        prev = x;
      }
    }
  });
});

describe('Verteilungsschema', () => {
  it('weist unzulässige Parameter mit Pfad zurück', () => {
    const bad: unknown[] = [
      { kind: 'uniform', min: 5, max: 5 },
      { kind: 'triangular', min: 1, mode: 5, max: 4 },
      { kind: 'exponential', mean: 0 },
      { kind: 'normalTrunc', mean: 0, sd: -1, min: 0, max: 1 },
      { kind: 'lognormal', mean: 1, cv: 0.5, min: 3, max: 2 },
      { kind: 'lognormal', mean: 1, cv: 0.5, max: -1 },
      {
        kind: 'empirical',
        points: [
          { value: 0, cumProb: 0.1 },
          { value: 1, cumProb: 0.9 },
        ],
      },
      {
        kind: 'empirical',
        points: [
          { value: 1, cumProb: 0 },
          { value: 1, cumProb: 0.5 },
          { value: 0, cumProb: 1 },
        ],
      },
      { kind: 'const', value: Number.NaN },
      { kind: 'gamma', shape: 2 },
    ];
    for (const b of bad) expect(distSchema.safeParse(b).success).toBe(false);
    const r = distSchema.safeParse({ kind: 'triangular', min: 1, mode: 5, max: 4 });
    expect(r.success ? [] : r.error.issues.map((i) => i.path.join('.'))).toContain('mode');
  });
});
