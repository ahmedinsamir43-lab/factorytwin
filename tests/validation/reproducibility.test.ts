import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import { confidenceInterval, pairedDifference } from '../../src/sim/experiment/confidence';
import { runReplications } from '../../src/sim/experiment/replications';
import { formatCi, simulateGg1, type Gg1Params } from './support/gg1-model';

/**
 * Reproduzierbarkeit (ADR-0004): gleicher Seed und gleiches Szenario ⇒ identisches
 * Ereignisprotokoll (vollständig und als Hash) und identische Kennzahlen. Anderer Seed ⇒ anderes
 * Protokoll, aber statistisch verträgliche Ergebnisse.
 */
const params: Gg1Params = {
  interarrival: { kind: 'exponential', mean: 2 },
  service: { kind: 'exponential', mean: 1 },
  warmUp: 1_000,
  runLength: 10_000,
};

type LogEntry = readonly [number, string, number, number];

function runWithLog(streams: RngStreams) {
  const log: LogEntry[] = [];
  const result = simulateGg1(streams, params, (ev) => {
    log.push([ev.time, ev.payload.kind, ev.priority, ev.seq]);
  });
  return { result, log };
}

describe('Reproduzierbarkeit bei identischem Seed', () => {
  it('identisches vollständiges Ereignisprotokoll, identischer Hash, identische Kennzahlen', () => {
    const a = runWithLog(new RngStreams(777, 0));
    const b = runWithLog(new RngStreams(777, 0));
    console.info(
      `[Repro] Seed 777: ${a.log.length} Ereignisse, Hash ${a.result.logHash} / ${b.result.logHash}`,
    );
    expect(a.log.length).toBeGreaterThan(10_000);
    expect(b.log).toEqual(a.log);
    expect(b.result.logHash).toBe(a.result.logHash);
    expect(b.result).toEqual(a.result);
  });

  it('unabhängig von der Reihenfolge, in der die Zufallszahlenströme angelegt werden', () => {
    const reversed = new RngStreams(777, 0);
    reversed.stream('service');
    reversed.stream('unbenutzt');
    reversed.stream('arrivals');
    const a = runWithLog(new RngStreams(777, 0));
    const b = runWithLog(reversed);
    expect(b.result.logHash).toBe(a.result.logHash);
    expect(b.log).toEqual(a.log);
  });

  it('runReplications liefert bei gleichem Seed identische Replikationsergebnisse', () => {
    const run = (s: RngStreams) => {
      const r = simulateGg1(s, params);
      return { W: r.W, L: r.L, hash: r.hash };
    };
    const first = runReplications(run, { seed: 31415, replications: 5 });
    const second = runReplications(run, { seed: 31415, replications: 5 });
    expect(second.runs).toEqual(first.runs);
    expect(new Set(first.runs.map((r) => r.hash)).size).toBe(5);
  });
});

describe('Anderer Seed ⇒ anderes Protokoll, statistisch verträgliche Ergebnisse', () => {
  const R = 10;
  const run = (s: RngStreams) => {
    const r = simulateGg1(s, params);
    return { W: r.W, L: r.L, rho: r.rho, hash: r.hash };
  };
  const expA = runReplications(run, { seed: 1001, replications: R });
  const expB = runReplications(run, { seed: 2002, replications: R });

  it('Ereignisprotokoll-Hashes unterscheiden sich paarweise', () => {
    const hashesA = expA.runs.map((r) => r.hash);
    const hashesB = expB.runs.map((r) => r.hash);
    expect(new Set([...hashesA, ...hashesB]).size).toBe(2 * R);
  });

  it.each(['W', 'L', 'rho'] as const)(
    '%s: Differenz-KI (Seed 2002 − Seed 1001) enthält 0',
    (key) => {
      const a = expA.runs.map((r) => r[key] ?? Number.NaN);
      const b = expB.runs.map((r) => r[key] ?? Number.NaN);
      // Die Replikationen beider Seeds sind unabhängig; die Paarbildung ist daher zulässig
      // (die Differenzen sind u. i. v.), wenn auch ohne Varianzreduktion.
      const diff = pairedDifference(a, b);
      const ciA = confidenceInterval(a);
      const ciB = confidenceInterval(b);
      console.info(
        `[Repro] ${key}: Seed 1001 ${formatCi(ciA)}, Seed 2002 ${formatCi(ciB)}, ` +
          `Differenz ${formatCi(diff)}`,
      );
      // Geprüft wird nur die Verträglichkeit der Seeds untereinander. Die Lage der KI zum
      // analytischen Wert prüft mm1.test.ts (20 Replikationen). Eine frühere Fassung prüfte hier
      // zusätzlich je Seed die absolute Lage (9 gleichzeitige 95-%-KI ohne Niveauanpassung); das
      // war fehlerhaft angelegt und ist in docs/validierung.md, Befund V-1, dokumentiert.
      expect(diff.significant).toBe(false);
    },
  );
});
