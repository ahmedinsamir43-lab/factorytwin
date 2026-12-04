import { describe, expect, it } from 'vitest';
import { parseReplications, parseWarmUpH } from './experiment-input';

describe('Eingaben des Replikationsversuchs (US-302)', () => {
  it('Replikationen: ganze Zahl zwischen 2 und 100', () => {
    expect(parseReplications('10')).toBe(10);
    expect(parseReplications('2')).toBe(2);
    expect(parseReplications('100')).toBe(100);
    expect(parseReplications('1')).toBeUndefined();
    expect(parseReplications('101')).toBeUndefined();
    expect(parseReplications('2,5')).toBeUndefined();
    expect(parseReplications('')).toBeUndefined();
  });

  it('Einschwingphase: 0 bis 48 h im 0,25-h-Raster, Ergebnis in Sekunden', () => {
    expect(parseWarmUpH('3.5')).toBe(12600);
    expect(parseWarmUpH('3,5')).toBe(12600);
    expect(parseWarmUpH('0')).toBe(0);
    expect(parseWarmUpH('48')).toBe(172800);
    expect(parseWarmUpH('0.25')).toBe(900);
    expect(parseWarmUpH('0.3')).toBeUndefined();
    expect(parseWarmUpH('-1')).toBeUndefined();
    expect(parseWarmUpH('49')).toBeUndefined();
    expect(parseWarmUpH('')).toBeUndefined();
  });
});
