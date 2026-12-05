import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { StateTimer, StatsRegistry, Tally, TimeWeighted } from './stats';

describe('Tally', () => {
  it('Mittelwert und Varianz nach Welford stimmen mit der Zweipass-Rechnung überein', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: -1e6, max: 1e6, noNaN: true }), { minLength: 2, maxLength: 200 }),
        (xs) => {
          const t = new Tally();
          xs.forEach((x) => {
            t.add(x);
          });
          const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
          const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1);
          expect(t.mean).toBeCloseTo(mean, 6);
          expect(Math.abs(t.variance - variance)).toBeLessThanOrEqual(
            1e-9 * Math.max(1, variance) + 1e-6,
          );
          // ±0 sind als Kennzahl gleichwertig; Math.min(0, -0) liefert -0, der Tally je nach
          // Reihenfolge +0. Die Addition von 0 normiert -0 auf +0, alle übrigen Werte bleiben bitgleich.
          expect(t.min + 0).toBe(Math.min(...xs) + 0);
          expect(t.max + 0).toBe(Math.max(...xs) + 0);
          expect(t.count).toBe(xs.length);
        },
      ),
    );
  });

  it('liefert NaN ohne ausreichende Beobachtungen und lässt sich zurücksetzen', () => {
    const t = new Tally();
    expect(t.mean).toBeNaN();
    expect(t.min).toBeNaN();
    expect(t.max).toBeNaN();
    t.add(3);
    expect(t.variance).toBeNaN();
    t.add(5);
    expect(t.sd).toBeCloseTo(Math.SQRT2, 12);
    t.reset();
    expect(t.count).toBe(0);
    expect(() => {
      t.add(Number.NaN);
    }).toThrow(RangeError);
  });
});

describe('TimeWeighted', () => {
  it('berechnet den zeitgewichteten Mittelwert eines Bestandsverlaufs', () => {
    // Bestand 2 für 10 s, 5 für 20 s, 0 für 10 s ⇒ (20 + 100 + 0) / 40 = 3
    const tw = new TimeWeighted(0, 2);
    tw.update(10, 5);
    tw.add(30, -5);
    expect(tw.mean(40)).toBe(3);
    expect(tw.integral(40)).toBe(120);
    expect(tw.min).toBe(0);
    expect(tw.max).toBe(5);
    expect(tw.current).toBe(0);
  });

  it('Reset verwirft die Historie, behält aber den aktuellen Wert', () => {
    const tw = new TimeWeighted(0, 4);
    tw.update(100, 10);
    tw.reset(200);
    expect(tw.mean(200)).toBe(10);
    tw.update(300, 0);
    expect(tw.mean(400)).toBe(5);
    expect(tw.min).toBe(0);
  });

  it('verhindert Rückwärtszeit', () => {
    const tw = new TimeWeighted(10);
    expect(() => {
      tw.update(5, 1);
    }).toThrow(RangeError);
    expect(() => tw.integral(5)).toThrow(RangeError);
    expect(() => {
      tw.reset(5);
    }).toThrow(RangeError);
  });
});

describe('StateTimer', () => {
  it('summiert Verweildauern je Zustand; Summe = Beobachtungsdauer', () => {
    const st = new StateTimer<'working' | 'missingPart' | 'down'>(0, 'working');
    st.set(60, 'missingPart');
    st.set(90, 'working');
    st.set(150, 'down');
    const d = st.durations(200);
    expect(d.get('working')).toBe(120);
    expect(d.get('missingPart')).toBe(30);
    expect(d.get('down')).toBe(50);
    expect([...d.values()].reduce((a, b) => a + b, 0)).toBe(200);
    expect(st.current).toBe('down');
  });

  it('Reset zum Ende der Einschwingphase', () => {
    const st = new StateTimer<'a' | 'b'>(0, 'a');
    st.set(10, 'b');
    st.reset(50);
    st.set(70, 'a');
    const d = st.durations(100);
    expect(d.get('b')).toBe(20);
    expect(d.get('a')).toBe(30);
    expect(() => {
      st.set(60, 'b');
    }).toThrow(RangeError);
    expect(() => st.durations(60)).toThrow(RangeError);
    expect(() => {
      st.reset(60);
    }).toThrow(RangeError);
  });
});

describe('StatsRegistry', () => {
  it('setzt alle registrierten Statistiken zurück', () => {
    const reg = new StatsRegistry();
    const t = reg.register(new Tally());
    const tw = reg.register(new TimeWeighted(0, 1));
    t.add(1);
    tw.update(10, 3);
    reg.resetAll(10);
    expect(t.count).toBe(0);
    expect(tw.mean(20)).toBe(3);
  });
});
