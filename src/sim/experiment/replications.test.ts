import { describe, expect, it } from 'vitest';
import { sample } from '../core/distributions';
import type { RngStreams } from '../core/rng';
import { Simulator } from '../core/simulator';
import { StatsRegistry, Tally, TimeWeighted } from '../core/stats';
import { runReplications, type ReplicationRun } from './replications';

/**
 * Integrationstest der Kernbausteine (Uhr, Zufallszahlen, Verteilungen, Statistik, Einschwingphase,
 * Replikationen) am M/M/1-System. Die formale Validierung erfolgt durch sim-validator unter
 * tests/validation/.
 */
type Ev = { kind: 'arrival' } | { kind: 'departure' } | { kind: 'warmUpEnd' };

function mm1(lambda: number, mu: number, warmUp: number, runLength: number) {
  return (streams: RngStreams) => {
    const sim = new Simulator<Ev>({ describe: (e) => ({ type: e.kind, entityId: 'S1' }) });
    const stats = new StatsRegistry();
    const sojourn = stats.register(new Tally());
    const inSystem = stats.register(new TimeWeighted(0, 0));
    const arrivals = streams.stream('arrivals');
    const service = streams.stream('service');
    const queue: number[] = [];
    let completed = 0;
    sim.setHandler((ev, s) => {
      switch (ev.payload.kind) {
        case 'arrival':
          queue.push(s.now);
          inSystem.add(s.now, 1);
          if (queue.length === 1)
            s.schedule(sample({ kind: 'exponential', mean: 1 / mu }, service), {
              kind: 'departure',
            });
          s.schedule(sample({ kind: 'exponential', mean: 1 / lambda }, arrivals), {
            kind: 'arrival',
          });
          break;
        case 'departure': {
          const tIn = queue.shift() ?? Number.NaN;
          sojourn.add(s.now - tIn);
          inSystem.add(s.now, -1);
          completed++;
          if (queue.length > 0)
            s.schedule(sample({ kind: 'exponential', mean: 1 / mu }, service), {
              kind: 'departure',
            });
          break;
        }
        case 'warmUpEnd':
          stats.resetAll(s.now);
          completed = 0;
          break;
      }
    });
    sim.scheduleAt(0, { kind: 'arrival' });
    sim.scheduleAt(warmUp, { kind: 'warmUpEnd' }, -1);
    sim.run(warmUp + runLength);
    return {
      W: sojourn.mean,
      L: inSystem.mean(sim.now),
      TH: completed / runLength,
      hash: Number.parseInt(sim.logHash, 16),
    };
  };
}

describe('Replikationen mit Einschwingphase (M/M/1, λ = 0,8/min, μ = 1/min)', () => {
  const lambda = 0.8;
  const mu = 1;
  const exp = runReplications(mm1(lambda, mu, 1_000, 20_000), { seed: 20261127, replications: 20 });

  it('analytische Werte liegen im 95-%-KI: W = 1/(μ−λ) = 5 min, L = ρ/(1−ρ) = 4, TH = λ', () => {
    const { W, L, TH } = exp.summary;
    if (!W || !L || !TH) throw new Error('Kennzahl fehlt');
    for (const [k, ci] of Object.entries({ W, L, TH })) {
      console.info(
        `M/M/1 ${k}: ${ci.mean.toFixed(4)} [${ci.low.toFixed(4)}; ${ci.high.toFixed(4)}]`,
      );
    }
    expect(W.low).toBeLessThanOrEqual(5);
    expect(W.high).toBeGreaterThanOrEqual(5);
    expect(L.low).toBeLessThanOrEqual(4);
    expect(L.high).toBeGreaterThanOrEqual(4);
    expect(TH.low).toBeLessThanOrEqual(lambda);
    expect(TH.high).toBeGreaterThanOrEqual(lambda);
  });

  it('gleicher Seed ⇒ identische Ergebnisse und Protokoll-Hashes; anderer Seed ⇒ andere', () => {
    const again = runReplications(mm1(lambda, mu, 1_000, 20_000), {
      seed: 20261127,
      replications: 2,
    });
    expect(again.runs[0]).toEqual(exp.runs[0]);
    expect(again.runs[1]).toEqual(exp.runs[1]);
    expect(exp.runs[0]?.hash).not.toBe(exp.runs[1]?.hash);
  });

  it('prüft Konfiguration und Vollständigkeit der Kennzahlen', () => {
    const empty: Record<string, number> = {};
    const incomplete: ReplicationRun = (_s, r) => (r === 0 ? { x: 1 } : empty);
    expect(() => runReplications(() => ({ x: 1 }), { seed: 1, replications: 1 })).toThrow(
      RangeError,
    );
    expect(() =>
      runReplications(incomplete, {
        seed: 1,
        replications: 2,
      }),
    ).toThrow(/fehlt/);
  });
});
