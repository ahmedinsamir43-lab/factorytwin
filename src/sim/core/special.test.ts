import { describe, expect, it } from 'vitest';
import { normalCdf, normalPdf, normalQuantile } from './special';

// Referenzwerte: Python statistics.NormalDist (Standardbibliothek).
const quantiles: [number, number][] = [
  [1e-9, -5.9978070150076865],
  [0.001, -3.090232306167813],
  [0.02425, -1.9729610513118845],
  [0.1, -1.2815515655446008],
  [0.5, 0],
  [0.9, 1.2815515655446008],
  [0.975, 1.9599639845400536],
  [0.999999, 4.753424308817089],
];
const cdfs: [number, number][] = [
  [-6, 9.865876449133282e-10],
  [-1.96, 0.024997895148220428],
  [0, 0.5],
  [0.5, 0.6914624612740131],
  [1.96, 0.9750021048517796],
  [4, 0.9999683287581669],
];

describe('Standardnormalverteilung', () => {
  it('normalQuantile: relativer Fehler < 1,2e-9 (Acklam)', () => {
    for (const [p, x] of quantiles) {
      const y = normalQuantile(p);
      expect(Math.abs(y - x)).toBeLessThanOrEqual(1.2e-9 * Math.max(1, Math.abs(x)));
    }
  });

  it('normalCdf: relativer Fehler < 1,2e-7 (erfc nach Numerical Recipes)', () => {
    for (const [x, p] of cdfs) {
      expect(Math.abs(normalCdf(x) - p)).toBeLessThanOrEqual(1.2e-7 * p);
    }
    expect(normalCdf(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(normalCdf(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('normalPdf(0) = 1/√(2π)', () => {
    expect(normalPdf(0)).toBeCloseTo(1 / Math.sqrt(2 * Math.PI), 15);
  });

  it('normalQuantile weist p ∉ (0, 1) zurück', () => {
    expect(() => normalQuantile(0)).toThrow(RangeError);
    expect(() => normalQuantile(1)).toThrow(RangeError);
  });
});
