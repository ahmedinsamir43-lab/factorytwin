import { describe, expect, it } from 'vitest';
import { clusterMarks } from './disruption-marks';

describe('Störereignis-Marken auf der Zeitleiste (Befund H-neu-2)', () => {
  it('fasst Marken unter 2 % der Laufzeit zusammen, entfernte bleiben einzeln', () => {
    const marks = [
      { at: 1000, text: 'a' },
      { at: 2000, text: 'b' },
      { at: 50_000, text: 'c' },
    ];
    const g = clusterMarks(marks, 86_400);
    expect(g.map((x) => x.map((m) => m.text))).toEqual([['a', 'b'], ['c']]);
  });

  it('ohne Marken keine Gruppen', () => {
    expect(clusterMarks([], 100)).toEqual([]);
  });
});
