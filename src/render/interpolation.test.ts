import { describe, expect, it } from 'vitest';
import { estimateSimTime, formatSimClock, positionAt } from './interpolation';

describe('Interpolation', () => {
  it('schätzt die Simulationszeit aus Wanduhr und Zeitraffer, begrenzt auf zwei Bilder', () => {
    expect(estimateSimTime(100, 1000, 1020, 50, true)).toBeCloseTo(101, 9);
    expect(estimateSimTime(100, 1000, 5000, 50, true)).toBeCloseTo(103.3, 9);
    expect(estimateSimTime(100, 1000, 5000, 50, false)).toBe(100);
  });

  it('interpoliert linear auf dem Segment und klemmt an den Enden', () => {
    const m = { x0: 0, y0: 0, x1: 10, y1: 0, t0: 0, t1: 10 };
    expect(positionAt(m, 5, { x: 0, y: 0 })).toEqual({ x: 5, y: 0, angle: 0 });
    expect(positionAt(m, 20, { x: 0, y: 0 }).x).toBe(10);
    expect(positionAt(m, -5, { x: 0, y: 0 }).x).toBe(0);
    expect(positionAt(undefined, 5, { x: 3, y: 4 })).toEqual({ x: 3, y: 4, angle: 0 });
    expect(positionAt({ ...m, t1: 0 }, 0, { x: 0, y: 0 }).x).toBe(10);
  });

  it('formatiert die Simulationsuhr ab Montag 06:00', () => {
    expect(formatSimClock(0)).toBe('Tag 1, 06:00');
    expect(formatSimClock(18 * 3600 + 90)).toBe('Tag 2, 00:01');
  });
});
