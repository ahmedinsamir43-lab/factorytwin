import { describe, expect, it } from 'vitest';
import demoJson from '../../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../../domain/schema/scenario';
import { runReplication } from './batch';
import { comparePaired } from './compare';
import { pairedDifference } from './confidence';

const demo = scenarioSchema.parse(demoJson);
const short = { ...demo, experiment: { ...demo.experiment, warmUpS: 7200, runLengthS: 21600 } };

const rep = (replication: number, kpis: Record<string, number>) => ({
  replication,
  kpis,
  eventLogHash: '',
  eventCount: 0,
});

describe('Variantenvergleich mit gepaartem KI (US-303)', () => {
  it('entspricht pairedDifference und paart über die Replikationsnummer', () => {
    const a = [rep(0, { x: 10 }), rep(1, { x: 12 }), rep(2, { x: 11 })];
    // B in anderer Reihenfolge geliefert
    const b = [rep(2, { x: 13 }), rep(0, { x: 11 }), rep(1, { x: 14 })];
    const c = comparePaired(a, b)['x'];
    expect(c?.diff).toEqual(pairedDifference([10, 12, 11], [11, 14, 13]));
    expect(c?.meanA).toBeCloseTo(11);
    expect(c?.meanB).toBeCloseTo(38 / 3);
    expect(c?.rel).toBeCloseTo((38 / 3 - 11) / 11);
    expect(c?.relHalfWidth).toBeCloseTo((c?.diff.halfWidth ?? 0) / 11);
  });

  it('relativ undefiniert bei Mittel A = 0; nicht endliche Kennzahlen entfallen', () => {
    const a = [rep(0, { x: 0, y: 1 }), rep(1, { x: 0, y: Number.NaN })];
    const b = [rep(0, { x: 1, y: 1 }), rep(1, { x: 2, y: 1 })];
    const c = comparePaired(a, b);
    expect(c['x']?.rel).toBeUndefined();
    expect(c['y']).toBeUndefined();
  });

  it('verschiedene Replikationsnummern sind ein Fehler', () => {
    expect(() => comparePaired([rep(0, {}), rep(1, {})], [rep(0, {}), rep(2, {})])).toThrow(
      RangeError,
    );
  });

  it('Selbstvergleich: Differenz 0, nicht signifikant', () => {
    const a = [0, 1, 2, 3].map((r) => runReplication(short, 2026, r));
    const c = comparePaired(a, a);
    expect(c['throughputPerH']?.diff.mean).toBe(0);
    expect(c['throughputPerH']?.diff.significant).toBe(false);
  });

  it('gemeinsame Zufallszahlen senken die Varianz der Differenz (Durchlaufzeit, Ausbringung)', () => {
    // B: geänderte Staplerdisposition; A und B mit identischen (seed, r)
    const b = { ...short, control: { ...short.control, forkliftDispatch: 'fcfs' as const } };
    const ra = [0, 1, 2, 3, 4, 5].map((r) => runReplication(short, 2026, r));
    const rb = [0, 1, 2, 3, 4, 5].map((r) => runReplication(b, 2026, r));
    const c = comparePaired(ra, rb);
    // Nur Rauchtest: im Demo berührt die Disposition die Linie kaum. Der Nachweis mit Engpass und
    // F-Test steht in tests/validation/variant-comparison.test.ts (Prüflauf 16, H-18).
    for (const key of ['throughputPerH', 'leadTimeMeanMin']) {
      const ratio = c[key]?.varianceRatio;
      expect(ratio).toBeDefined();
      expect(ratio ?? 1).toBeLessThan(1);
    }
  });

  it('lehnt doppelte Replikationsnummern in A ab (H-15)', () => {
    const r0 = runReplication(short, 2026, 0);
    const r1 = runReplication(short, 2026, 1);
    const r2 = runReplication(short, 2026, 2);
    expect(() => comparePaired([r0, r0, r1], [r0, r1, r2])).toThrow(RangeError);
  });
});
