import { describe, expect, it } from 'vitest';
import { ciDigits, formatHours, parseReplications, parseWarmUpH, spread } from './experiment-input';

describe('Eingaben des Replikationsversuchs (US-302)', () => {
  it('Replikationen: ganze Zahl zwischen 5 und 100', () => {
    expect(parseReplications('10')).toBe(10);
    expect(parseReplications(' 5 ')).toBe(5);
    expect(parseReplications('100')).toBe(100);
    expect(parseReplications('4')).toBeUndefined();
    expect(parseReplications('101')).toBeUndefined();
    expect(parseReplications('2,5')).toBeUndefined();
    expect(parseReplications('1e1')).toBeUndefined();
    expect(parseReplications('')).toBeUndefined();
  });

  it('Einschwingphase: 0 bis 48 h im 0,25-h-Raster, Komma und Punkt, Ergebnis in Sekunden', () => {
    expect(parseWarmUpH('3.5')).toBe(12600);
    expect(parseWarmUpH('3,5')).toBe(12600);
    expect(parseWarmUpH('1,5')).toBe(5400);
    expect(parseWarmUpH('0')).toBe(0);
    expect(parseWarmUpH('48')).toBe(172800);
    expect(parseWarmUpH('0,25')).toBe(900);
    expect(parseWarmUpH('0.3')).toBeUndefined();
    expect(parseWarmUpH('-1')).toBeUndefined();
    expect(parseWarmUpH('49')).toBeUndefined();
    expect(parseWarmUpH('1.000,5')).toBeUndefined();
    expect(parseWarmUpH('')).toBeUndefined();
  });

  it('Stunden im Format der Sprache', () => {
    expect(formatHours(3.5, 'de')).toBe('3,5');
    expect(formatHours(3.5, 'en')).toBe('3.5');
    expect(formatHours(0.25, 'de')).toBe('0,25');
    expect(formatHours(24, 'de')).toBe('24');
  });

  it('Nachkommastellen nach zwei signifikanten Stellen der Halbweite', () => {
    expect(ciDigits(0.38, 1)).toBe(2);
    expect(ciDigits(21.3, 0)).toBe(0);
    expect(ciDigits(3.9, 0)).toBe(1);
    expect(ciDigits(0, 2)).toBe(2);
    expect(ciDigits(0.0001, 1)).toBe(3);
    expect(ciDigits(8.9e-16, 2, 7)).toBe(2);
  });

  it('Streuung: Minimum, Maximum, Läufe mit Wert > 0', () => {
    const runs = [0, 3, 0, 7].map((v, i) => ({
      replication: i,
      kpis: { a: v },
      eventLogHash: '',
      eventCount: 0,
    }));
    expect(spread(runs, 'a')).toEqual({ min: 0, max: 7, positive: 2, n: 4 });
  });
});
