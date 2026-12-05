import { describe, expect, it } from 'vitest';
import type { Disruption, Scenario } from '../../src/domain/schema/scenario';
import { scenarioSchema } from '../../src/domain/schema/scenario';
import { DET_TOL, c, kpi, must, newModel, relErr } from './support/factory-reference';
import { gltMinimal, inboundMinimal, referenceBase } from './support/logistics-reference';

/**
 * Geplante Störereignisse (US-209), Prüflauf 9, deterministisch mit rel. Toleranz 1e-9.
 *
 * Linie ohne Material, Takt 72 s, Bearbeitung 60 s; Station i trägt ab Takt i eine Einheit, ohne
 * Stillstand gilt τ_j = 72 · j. ST-030 (Index 2) bearbeitet im Takt j die Betriebszeit
 * [(j − 2) · 60; (j − 1) · 60). Erwartungswerte sind unten je Fall hergeleitet.
 */

function lineCase(opts: {
  failure?: { mtbf: number; mttr: number };
  disruptions: Disruption[];
  runLengthS: number;
}): Scenario {
  const s = referenceBase();
  s.bom = [];
  const line = must(s.lines[0], 'Linie');
  for (const st of line.stations) st.processTimeS = c(60);
  if (opts.failure)
    must(line.stations[2], 'ST-030').failure = {
      mtbfS: c(opts.failure.mtbf),
      mttrS: c(opts.failure.mttr),
    };
  s.disruptions = opts.disruptions;
  s.experiment = { ...s.experiment, warmUpS: 0, runLengthS: opts.runLengthS };
  return s;
}

const down = (r: { stationStates: Readonly<Record<string, Readonly<Record<string, number>>>> }) =>
  must(r.stationStates['ST-030'], 'ST-030')['down'] ?? 0;

describe('Stationsausfall (stationDown): preempt-resume', () => {
  it('Ausfall 300 s mitten in der Bearbeitung: Stillstand 288 s mit Ursache Störung', () => {
    // Takt 13: τ = 936, Bearbeitung bis 996; Ausfall ab 950 bis 1250, Rest 46 s ⇒ fertig 1296;
    // fällig 1008 ⇒ Stillstand 288 s.
    const s = lineCase({
      disruptions: [{ kind: 'stationDown', stationId: 'ST-030', atS: 950, durationS: 300 }],
      runLengthS: 2000,
    });
    expect(scenarioSchema.safeParse(s).success).toBe(true);
    const r = newModel(s).run();
    expect(kpi(r, 'disruptions.applied')).toBe(1);
    expect(kpi(r, 'stopsFailure')).toBe(1);
    expect(relErr(kpi(r, 'stopFailureMin') * 60, 288)).toBeLessThan(DET_TOL);
    expect(relErr(down(r), 300)).toBeLessThan(DET_TOL);
  });

  it('Verlängerung einer laufenden Störung bis zum Ende des geplanten Ausfalls', () => {
    // Ausfall m = 1 bei Betriebszeit 617,3 s: Takt 12 (τ = 864), Versatz 17,3 s ⇒ 881,3 s,
    // Reparatur bis 1001,3. Geplanter Ausfall 900 + 200 = 1100 verlängert; Rest 42,7 s ⇒ fertig
    // 1142,7; fällig 936 ⇒ Stillstand 206,7 s; Ausfallzeit 1100 − 881,3 = 218,7 s.
    const s = lineCase({
      failure: { mtbf: 617.3, mttr: 120 },
      disruptions: [{ kind: 'stationDown', stationId: 'ST-030', atS: 900, durationS: 200 }],
      runLengthS: 1500,
    });
    const r = newModel(s).run();
    expect(kpi(r, 'stopsFailure')).toBe(1);
    expect(relErr(kpi(r, 'stopFailureMin') * 60, 206.7)).toBeLessThan(DET_TOL);
    expect(relErr(down(r), 218.7)).toBeLessThan(DET_TOL);
  });

  it('Ausfalluhr wird durch den geplanten Ausfall nicht neu gezogen', () => {
    // Geplant 300–400 in Takt 4 (τ = 288, Betriebszeit 132 s): fertig 448, fällig 360 ⇒ 88 s.
    // Danach τ_j = 448 + 72 · (j − 5). Störung bei Betriebszeit 617,3 s (nicht 132 + 617,3):
    // Takt 12, τ = 952 ⇒ Ausfall 969,3 bis 1089,3, fertig 1132, fällig 1024 ⇒ 108 s.
    const s = lineCase({
      failure: { mtbf: 617.3, mttr: 120 },
      disruptions: [{ kind: 'stationDown', stationId: 'ST-030', atS: 300, durationS: 100 }],
      runLengthS: 1500,
    });
    const r = newModel(s).run();
    expect(kpi(r, 'stopsFailure')).toBe(2);
    expect(relErr(kpi(r, 'stopFailureMin') * 60, 88 + 108)).toBeLessThan(DET_TOL);
    expect(relErr(down(r), 100 + 120)).toBeLessThan(DET_TOL);
  });
});

describe('Fahrzeugausfall (vehicleDown): preempt-resume', () => {
  it('Ausfall während eines Auftrags und im Leerlauf: Arbeit unverändert, Ausfallzeit exakt', () => {
    const base = gltMinimal();
    const s = gltMinimal();
    // Auftrag 5 beginnt bei 3000 (Lastaufnahme 3018,5–3108,5); Leerlauf ab ≈ 3266,7 bis 3600.
    s.disruptions = [
      { kind: 'vehicleDown', vehicleId: 'STA-1', atS: 3050, durationS: 120 },
      { kind: 'vehicleDown', vehicleId: 'STA-1', atS: 3400, durationS: 50 },
    ];
    const a = newModel(base).run();
    const b = newModel(s).run();
    const sa = must(a.tuggerStates['STA-1'], 'STA-1');
    const sb = must(b.tuggerStates['STA-1'], 'STA-1');
    for (const k of ['travelLoaded', 'travelEmpty', 'handling'])
      expect(relErr(sb[k] ?? 0, sa[k] ?? 0)).toBeLessThan(DET_TOL);
    expect(relErr(sb['down'] ?? 0, 170)).toBeLessThan(DET_TOL);
    expect(kpi(b, 'forklift.distanceKm')).toBe(kpi(a, 'forklift.distanceKm'));
    expect(kpi(b, 'disruptions.applied')).toBe(2);
  });
});

describe('Lieferverzug (supplierDelay)', () => {
  it('verschiebt genau die betroffene Ankunft', () => {
    const arrivals = (s: Scenario) => {
      const m = newModel(s);
      const out: number[] = [];
      let n = 0;
      while (!m.finished) {
        m.advance(Number.POSITIVE_INFINITY, 1);
        const k = m.kpis()['inbound.trucks'] ?? 0;
        if (k > n) out.push(m.sim.now);
        n = k;
      }
      return out;
    };
    const s = inboundMinimal({
      doors: 2,
      arrivals: [1800],
      periodS: 3600,
      units: 1,
      runLengthS: 6 * 3600,
    });
    const id = must(s.inbound?.windows[0], 'Zeitfenster').id;
    s.disruptions = [
      { kind: 'supplierDelay', inboundWindowId: id, occurrence: 3, extraDelayS: 900 },
    ];
    expect(arrivals(s)).toEqual([1800, 5400, 9900, 12_600, 16_200, 19_800]);
  });
});
