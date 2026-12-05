import { describe, expect, it } from 'vitest';
import { kpi, must, newModel } from './support/factory-reference';
import { loadDemoV1 } from './support/logistics-reference';

/**
 * Zeitreihen und Stillstandszuordnung für das Dashboard (US-301, A-59).
 * 1. Die Abtastung ist rückwirkungsfrei: gleiches Ereignisprotokoll und gleiche Kennzahlen mit und
 *    ohne Beobachter.
 * 2. Jeder Rasterwert ist exakt der Zustand nach dem letzten Ereignis mit t ≤ g (Einzelschritt-
 *    Beobachtung über den Snapshot der Linienregale).
 * 3. Stillstand je Station und Ursache summiert sich exakt zu den Ursachenkennzahlen.
 */
describe('Zeitreihen sind rückwirkungsfrei', () => {
  it.each([0, 1])('Demo v1, Rep. %i: Ereignisprotokoll und Kennzahlen identisch', (rep) => {
    const a = newModel(loadDemoV1(), 2026, rep);
    const b = newModel(loadDemoV1(), 2026, rep);
    b.sim.setAdvanceListener(undefined);
    const ra = a.run();
    const rb = b.run();
    expect(ra.eventLogHash).toBe(rb.eventLogHash);
    expect(ra.kpis).toEqual(rb.kpis);
  });
});

describe('Rasterwerte = Zustand nach dem letzten Ereignis mit t ≤ g', () => {
  it('Demo v1, Rep. 0: Linienregale (volle LT) an allen Rasterpunkten exakt', () => {
    const s = loadDemoV1();
    s.experiment = { ...s.experiment, runLengthS: 6 * 3600 };
    const m = newModel(s, 2026, 0);
    const racks = new Set(s.layout.objects.filter((o) => o.type === 'lineRack').map((o) => o.id));
    const level = () => {
      const out = new Map<string, number>();
      for (const sl of m.snapshot().slots) {
        const obj = sl.key.slice(0, sl.key.indexOf('/'));
        if (racks.has(obj)) out.set(obj, (out.get(obj) ?? 0) + sl.fullLT);
      }
      return out;
    };
    // Zustandsverlauf nach jedem Ereignis: (Zeit, Bestände)
    const trace: { t: number; v: Map<string, number> }[] = [{ t: 0, v: level() }];
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      trace.push({ t: m.sim.now, v: level() });
    }
    const r = m.results();
    const { t, values } = r.series;
    expect(t.length).toBeGreaterThan(100);
    expect(t[t.length - 1]).toBe(m.endTime);
    let checked = 0;
    t.forEach((g, i) => {
      let k = 0;
      while (k + 1 < trace.length && must(trace[k + 1], 'Spur').t <= g) k++;
      const expected = must(trace[k], 'Spur').v;
      for (const id of racks) {
        expect(values[`slots:${id}`]?.[i], `${id} bei t=${String(g)}`).toBe(expected.get(id));
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(500);
  });

  it('Demo v1: Reihen für Linie, Regale, Supermarkt, Lager und Leergut; Raster gleichabständig', () => {
    const r = newModel(loadDemoV1(), 2026, 0).run();
    const keys = Object.keys(r.series.values);
    for (const prefix of ['wip:', 'slots:', 'storage:', 'empties:'])
      expect(
        keys.some((k) => k.startsWith(prefix)),
        prefix,
      ).toBe(true);
    const { t, intervalS } = r.series;
    for (let i = 1; i < t.length - 1; i++)
      expect(must(t[i], 't') - must(t[i - 1], 't')).toBe(intervalS);
    for (const v of Object.values(r.series.values)) {
      expect(v.length).toBe(t.length);
      expect(v.every((x) => Number.isFinite(x) && x >= 0)).toBe(true);
    }
  });
});

describe('Stillstand je Station und Ursache (Pareto)', () => {
  it.each([0, 1, 2])('Demo v1, Rep. %i: Summen gleich den Ursachenkennzahlen', (rep) => {
    const r = newModel(loadDemoV1(), 2026, rep).run();
    const sum = (cause: string, f: 'seconds' | 'count') =>
      r.stopsByStation.filter((x) => x.cause === cause).reduce((a, x) => a + x[f], 0);
    expect(sum('missingPart', 'seconds') / 60).toBeCloseTo(kpi(r, 'stopMissingPartMin'), 9);
    expect(sum('overrun', 'seconds') / 60).toBeCloseTo(kpi(r, 'stopOverrunMin'), 9);
    expect(sum('failure', 'seconds') / 60).toBeCloseTo(kpi(r, 'stopFailureMin'), 9);
    expect(sum('staffing', 'seconds') / 60).toBeCloseTo(kpi(r, 'stopStaffingMin'), 9);
    expect(sum('missingPart', 'count')).toBe(kpi(r, 'stopsMissingPart'));
    expect(sum('failure', 'count')).toBe(kpi(r, 'stopsFailure'));
    expect(r.stopsByStation.length).toBeGreaterThan(0);
  });
});
