import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import { relErr, simulateGg1, type Gg1Params } from './support/gg1-model';

/**
 * Deterministischer Referenzfall D/D/1 (konstante Zwischenankunftszeit a, konstante Bedienzeit s).
 * Prüft Uhr, Event-Queue (inkl. Gleichzeitigkeit) und Statistik ohne Zufallseinfluss.
 *
 * Analytisch für s ≤ a: ρ = s/a, W = s, Wq = 0, L = s/a, Lq = 0, Ausbringung = 1/a.
 * Analytisch für s > a (Überlast): ρ = 1, Ausbringung = 1/max(a, s) = 1/s.
 * Bewertung mit relativer Toleranz 1e-9 (für den Erwartungswert 0 wird exakt 0 verlangt).
 *
 * Die Fenstergrenzen sind so gelegt, dass sie nicht mit Ereigniszeitpunkten zusammenfallen
 * (außer im Fall a = s, der die Gleichzeitigkeit gezielt prüft). Hinweis: Dies ist der
 * Einstationenfall; die deterministische Fließlinie (US-108) ist noch nicht prüfbar.
 */
const TOL = 1e-9;

interface Expected {
  readonly rho: number;
  readonly L?: number;
  readonly Lq?: number;
  readonly W?: number;
  readonly Wq?: number;
  readonly lambdaHat: number;
  readonly throughput: number;
  readonly finalInSystem?: number;
}

interface DdCase {
  readonly name: string;
  readonly a: number;
  readonly s: number;
  readonly warmUp: number;
  readonly runLength: number;
  readonly expected: Expected;
}

const cases: readonly DdCase[] = [
  {
    name: 'a = 10, s = 8 (ρ = 0,8, dyadisch exakt darstellbar)',
    a: 10,
    s: 8,
    warmUp: 1_005,
    runLength: 10_000,
    expected: { rho: 0.8, L: 0.8, Lq: 0, W: 8, Wq: 0, lambdaHat: 0.1, throughput: 0.1 },
  },
  {
    name: 'a = 0,1, s = 0,07 (ρ = 0,7, nicht exakt darstellbar, 11 000 Ankünfte)',
    a: 0.1,
    s: 0.07,
    warmUp: 100.05,
    runLength: 1_000,
    expected: { rho: 0.7, L: 0.7, Lq: 0, W: 0.07, Wq: 0, lambdaHat: 10, throughput: 10 },
  },
  {
    name: 'a = s = 10 (ρ = 1, Ankunft und Abgang gleichzeitig)',
    a: 10,
    s: 10,
    warmUp: 1_005,
    runLength: 10_000,
    expected: { rho: 1, L: 1, Lq: 0, W: 10, Wq: 0, lambdaHat: 0.1, throughput: 0.1 },
  },
  {
    // Ankünfte bei 8k bis 11 005: 1 376; Abgänge bei 10k bis 11 005: 1 100 ⇒ Bestand 276.
    name: 'a = 8, s = 10 (Überlast, Ausbringung = 1/max(a, s))',
    a: 8,
    s: 10,
    warmUp: 1_005,
    runLength: 10_000,
    expected: { rho: 1, lambdaHat: 1 / 8, throughput: 1 / 10, finalInSystem: 276 },
  },
];

describe.each(cases)('D/D/1 $name', (c) => {
  const params: Gg1Params = {
    interarrival: { kind: 'const', value: c.a },
    service: { kind: 'const', value: c.s },
    warmUp: c.warmUp,
    runLength: c.runLength,
  };
  const result = simulateGg1(new RngStreams(1), params);

  it.each(Object.keys(c.expected) as (keyof Expected)[])(
    '%s stimmt mit relativer Toleranz 1e-9',
    (key) => {
      const exp = c.expected[key];
      if (exp === undefined) throw new Error(`Erwartungswert ${key} fehlt`);
      const act = result[key];
      console.info(
        `[D/D/1 a=${c.a}, s=${c.s}] ${key}: erwartet ${exp}, simuliert ${act}, ` +
          `rel. Fehler ${relErr(act, exp).toExponential(2)}`,
      );
      if (exp === 0) expect(act).toBe(0);
      else expect(relErr(act, exp)).toBeLessThanOrEqual(TOL);
    },
  );

  it('Ergebnis hängt nicht vom Seed ab (konstante Verteilungen)', () => {
    const other = simulateGg1(new RngStreams(987654321, 3), params);
    expect(other.logHash).toBe(result.logHash);
    expect(other.rho).toBe(result.rho);
    expect(other.L).toBe(result.L);
  });
});
