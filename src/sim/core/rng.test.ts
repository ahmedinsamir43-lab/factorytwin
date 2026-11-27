import { describe, expect, it } from 'vitest';
import { RngStreams, Xoshiro128ss, hashString, splitMix32 } from './rng';

describe('Xoshiro128ss', () => {
  it('entspricht den Referenzwerten für den Zustand (1, 2, 3, 4)', () => {
    // Referenz: unabhängige Python-Implementierung des Algorithmus nach Blackman und Vigna.
    const rng = new Xoshiro128ss(1, 2, 3, 4);
    const out = Array.from({ length: 8 }, () => rng.nextUint32());
    expect(out).toEqual([
      11520, 0, 5927040, 70819200, 2031721883, 1637235492, 1287239034, 3734860849,
    ]);
  });

  it('gleicher Seed ⇒ gleiche Folge; anderer Seed ⇒ andere Folge', () => {
    const a = Xoshiro128ss.fromSeed(42);
    const b = Xoshiro128ss.fromSeed(42);
    const c = Xoshiro128ss.fromSeed(43);
    const seqA = Array.from({ length: 100 }, () => a.nextFloat());
    expect(Array.from({ length: 100 }, () => b.nextFloat())).toEqual(seqA);
    expect(Array.from({ length: 100 }, () => c.nextFloat())).not.toEqual(seqA);
  });

  it('nextFloat liegt in [0, 1), nextOpen01 in (0, 1); Mittelwert ≈ 1/2', () => {
    const rng = Xoshiro128ss.fromSeed(7);
    const n = 100_000;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const f = rng.nextFloat();
      const o = rng.nextOpen01();
      expect(f >= 0 && f < 1).toBe(true);
      expect(o > 0 && o < 1).toBe(true);
      sum += f;
    }
    // 99-%-KI für den Mittelwert: 1/2 ± 2,576 · √(1/12 / n)
    expect(Math.abs(sum / n - 0.5)).toBeLessThan(2.576 * Math.sqrt(1 / 12 / n));
  });

  it('weist den Nullzustand zurück', () => {
    expect(() => new Xoshiro128ss(0, 0, 0, 0)).toThrow(RangeError);
  });

  it('splitMix32 und hashString sind deterministisch', () => {
    const g1 = splitMix32(123);
    const g2 = splitMix32(123);
    expect([g1(), g1()]).toEqual([g2(), g2()]);
    expect(hashString('ST-030')).toBe(hashString('ST-030'));
    expect(hashString('ST-030')).not.toBe(hashString('ST-031'));
  });
});

describe('RngStreams', () => {
  it('Strom einer Quelle ist unabhängig von Anlagereihenfolge und anderen Quellen (CRN)', () => {
    const s1 = new RngStreams(2026);
    const s2 = new RngStreams(2026);
    s2.stream('RZ-1').nextFloat(); // andere Quelle zuerst angelegt und verwendet
    const x1 = Array.from({ length: 20 }, () => s1.stream('ST-030').nextFloat());
    const x2 = Array.from({ length: 20 }, () => s2.stream('ST-030').nextFloat());
    expect(x2).toEqual(x1);
  });

  it('Quellen und Replikationen erhalten verschiedene Ströme', () => {
    const r0 = new RngStreams(1, 0);
    const r1 = new RngStreams(1, 1);
    const a = r0.stream('A').nextFloat();
    expect(r0.stream('B').nextFloat()).not.toBe(a);
    expect(r1.stream('A').nextFloat()).not.toBe(a);
    expect(r0.stream('A')).toBe(r0.stream('A'));
  });

  it('prüft Seed und Replikationsnummer', () => {
    expect(() => new RngStreams(1.5)).toThrow(RangeError);
    expect(() => new RngStreams(1, -1)).toThrow(RangeError);
  });
});
