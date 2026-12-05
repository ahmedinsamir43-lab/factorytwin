import { describe, expect, it } from 'vitest';
import { SeriesRecorder, seriesInterval } from './series';

describe('Zeitreihen (US-301)', () => {
  it('Rasterweite: ganze Minuten, höchstens ≈ 600 Punkte, mindestens 60 s', () => {
    expect(seriesInterval(3600)).toBe(60);
    expect(seriesInterval(86_400)).toBe(180);
    expect(seriesInterval(7 * 86_400)).toBe(1020);
    expect((7 * 86_400) / seriesInterval(7 * 86_400)).toBeLessThanOrEqual(600);
  });

  it('belegt Rasterpunkte vor dem Vorrücken mit dem alten Zustand (rechtsstetig)', () => {
    let v = 1;
    const r = new SeriesRecorder(10, () => [['x', v]]);
    r.advanceTo(0); // kein Punkt < 0
    v = 2; // Ereignis bei t = 0
    r.advanceTo(25); // Punkte 0, 10, 20 mit Wert 2
    v = 5; // Ereignis bei t = 25
    r.advanceTo(30); // kein Punkt < 30 offen
    v = 7; // Ereignis bei t = 30 → Punkt 30 erst beim nächsten Vorrücken
    r.finish(34);
    const res = r.result();
    expect(res.t).toEqual([0, 10, 20, 30, 34]);
    expect(res.values['x']).toEqual([2, 2, 2, 7, 7]);
  });

  it('später hinzukommende und wegfallende Reihen werden mit NaN aufgefüllt', () => {
    let keys: [string, number][] = [['a', 1]];
    const r = new SeriesRecorder(10, () => keys);
    r.advanceTo(11);
    keys = [['b', 2]];
    r.finish(20);
    const res = r.result();
    expect(res.t).toEqual([0, 10, 20]);
    expect(res.values['a']).toEqual([1, 1, Number.NaN]);
    expect(res.values['b']).toEqual([Number.NaN, Number.NaN, 2]);
  });
});
