import { describe, expect, it } from 'vitest';
import { clusterMarks } from './disruption-marks';

describe('Störereignis-Marken auf der Zeitleiste (Befund H-neu-2)', () => {
  it('fasst Marken unter dem Mindestabstand zusammen, entfernte bleiben einzeln', () => {
    const marks = [
      { at: 1000, text: 'a' },
      { at: 2000, text: 'b' },
      { at: 50_000, text: 'c' },
    ];
    const g = clusterMarks(marks, 86_400, 0.02);
    expect(g.map((x) => x.map((m) => m.text))).toEqual([['a', 'b'], ['c']]);
  });

  it('Kette dicht aufeinanderfolgender Marken bildet eine Gruppe (Abstand zum letzten Element)', () => {
    const marks = [0, 1000, 2000, 3000].map((at) => ({ at, text: String(at) }));
    expect(clusterMarks(marks, 86_400, 0.015)).toHaveLength(1);
  });

  it('ohne Marken keine Gruppen', () => {
    expect(clusterMarks([], 100, 0.02)).toEqual([]);
  });
});
