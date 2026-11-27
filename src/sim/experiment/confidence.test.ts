import { describe, expect, it } from 'vitest';
import { confidenceInterval, pairedDifference, tCdf, tQuantile } from './confidence';

// Tabellenwerte der t-Verteilung (z. B. Law 2015, Tabelle T.1), sechs Nachkommastellen.
const table: [number, number, number][] = [
  [0.975, 1, 12.706205],
  [0.975, 2, 4.302653],
  [0.975, 4, 2.776445],
  [0.975, 9, 2.262157],
  [0.975, 29, 2.04523],
  [0.975, 100, 1.983972],
  [0.995, 9, 3.249836],
  [0.95, 19, 1.729133],
];

describe('t-Verteilung', () => {
  it('Quantile entsprechen Tabellenwerten (Toleranz 1e-6)', () => {
    for (const [p, df, t] of table) expect(Math.abs(tQuantile(p, df) - t)).toBeLessThan(1e-6);
  });

  it('Symmetrie und Verteilungsfunktion', () => {
    expect(tQuantile(0.025, 9)).toBeCloseTo(-tQuantile(0.975, 9), 12);
    expect(tCdf(0, 5)).toBeCloseTo(0.5, 14);
    expect(tCdf(2.262157, 9)).toBeCloseTo(0.975, 6);
    expect(tCdf(-2.262157, 9)).toBeCloseTo(0.025, 6);
  });

  it('weist unzulässige Parameter zurück', () => {
    expect(() => tQuantile(1, 5)).toThrow(RangeError);
    expect(() => tQuantile(0.5, 0)).toThrow(RangeError);
  });
});

describe('Konfidenzintervalle', () => {
  it('95-%-KI für ein bekanntes Beispiel', () => {
    const ci = confidenceInterval([10, 12, 11, 13, 9, 10, 12, 11, 10, 12]);
    expect(ci.mean).toBe(11);
    expect(ci.sd).toBeCloseTo(Math.sqrt(14 / 9), 12);
    expect(ci.halfWidth).toBeCloseTo(2.262157 * Math.sqrt(14 / 9 / 10), 5);
    expect(ci.low).toBeLessThan(ci.mean);
    expect(ci.level).toBe(0.95);
  });

  it('gepaarte Differenz erkennt eine systematische Verbesserung', () => {
    const a = [10, 12, 11, 13, 9, 10, 12, 11, 10, 12];
    const b = a.map((x, i) => x + 1 + (i % 2 === 0 ? 0.1 : -0.1));
    const d = pairedDifference(a, b);
    expect(d.mean).toBeCloseTo(1, 12);
    expect(d.significant).toBe(true);
    expect(
      pairedDifference(
        a,
        a.map((x, i) => x + (i % 2 === 0 ? 0.5 : -0.5)),
      ).significant,
    ).toBe(false);
  });

  it('prüft Eingaben', () => {
    expect(() => confidenceInterval([1])).toThrow(RangeError);
    expect(() => confidenceInterval([1, 2], 1)).toThrow(RangeError);
    expect(() => pairedDifference([1, 2], [1])).toThrow(RangeError);
  });
});
