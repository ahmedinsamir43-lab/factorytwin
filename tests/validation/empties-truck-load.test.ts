import { describe, expect, it } from 'vitest';
import type { Dist } from '../../src/domain/schema/dist';
import type { Scenario } from '../../src/domain/schema/scenario';
import {
  DET_TOL,
  c,
  ci95,
  contains,
  fmt,
  kpi,
  must,
  newModel,
  relErr,
} from './support/factory-reference';
import {
  constValue,
  forkliftType,
  gltMinimal,
  loadDemoV1,
  ringDistance,
} from './support/logistics-reference';

/**
 * Beladezeit je Leergutspiel im Auflieger (A-57, `dock.emptiesLoadTimeS`), Prüflauf 12.
 *
 * Deterministisch (rel. Toleranz 1e-9), Minimalfall wie empties-return.test.ts (LKW um 3270 s mit
 * 1 LE, 4 Leer-GLT am Platz, Stapler am Leergutplatz): Standzeit
 *   d / v_leer + u_LE + d / v_leer + t_auf + d / v_bel + t_LKW
 * mit u_LE = Entladezeit je LE des Docks und t_LKW = `emptiesLoadTimeS`; ohne Feld gilt
 * t_LKW = `unloadTimePerUnitS` des Docks, ohne beide 60 s (Standard).
 *
 * Stochastisch (Demo v1, triangular(35, 45, 70), Erwartungswert 50 s): je Replikation Mittel der
 * gezogenen Beladezeiten, 10 Replikationen, 95-%-KI enthält 50; jede Ziehung in [35; 70].
 */

function withTruck(opts: { unload?: Dist; truckLoad?: Dist }): Scenario {
  const s = gltMinimal();
  const dock = must(
    s.layout.objects.find((o) => o.id === 'DOCK-1'),
    'DOCK-1',
  );
  if (dock.type !== 'dock') throw new Error('Dock erwartet');
  dock.truckOverheadS = c(0);
  if (opts.unload) dock.unloadTimePerUnitS = opts.unload;
  else delete dock.unloadTimePerUnitS;
  if (opts.truckLoad) dock.emptiesLoadTimeS = opts.truckLoad;
  else delete dock.emptiesLoadTimeS;
  dock.forkliftsPerDoor = 1;
  dock.emptiesFromId = 'EMP-1';
  dock.emptiesPerTrip = 1;
  const sto = must(
    s.layout.objects.find((o) => o.id === 'STO-1'),
    'STO-1',
  );
  if (sto.type === 'storage') sto.capacityLT = 100_000;
  s.inbound = {
    callOff: 'fixed',
    windows: [
      {
        id: 'LKW-E',
        dockId: 'DOCK-1',
        storageId: 'STO-1',
        startS: 3270,
        periodS: 86_400,
        delayS: c(0),
        load: [{ partNo: '81-3001', units: 1, containersPerUnit: 1 }],
      },
    ],
  };
  s.control = { forkliftDispatch: 'fcfs' };
  return s;
}

function dwell(s: Scenario, unloadLE: number, truckLoad: number): number {
  const vt = forkliftType(s);
  const tl = constValue(vt.loadTimePerLtS, 'Aufnahme');
  const d = ringDistance(s, 'EMP-1', 'DOCK-1');
  return (
    d / vt.speedEmptyMps + unloadLE + d / vt.speedEmptyMps + tl + d / vt.speedLoadedMps + truckLoad
  );
}

describe('Beladezeit im Auflieger (deterministisch)', () => {
  it.each([
    { name: 'Feld gesetzt (45 s), Entladung 60 s', unload: 60, truckLoad: 45, expectLoad: 45 },
    { name: 'Feld gesetzt (90 s), Entladung 60 s', unload: 60, truckLoad: 90, expectLoad: 90 },
    {
      name: 'ohne Feld: wie Entladezeit des Docks (75 s)',
      unload: 75,
      truckLoad: undefined,
      expectLoad: 75,
    },
    {
      name: 'ohne Feld und ohne Entladezeit: 60 s',
      unload: undefined,
      truckLoad: undefined,
      expectLoad: 60,
    },
  ])('$name', ({ unload, truckLoad, expectLoad }) => {
    const s = withTruck({
      ...(unload !== undefined ? { unload: c(unload) } : {}),
      ...(truckLoad !== undefined ? { truckLoad: c(truckLoad) } : {}),
    });
    const r = newModel(s).run();
    expect(kpi(r, 'empties.loadedOutLT')).toBe(1);
    const expected = dwell(s, unload ?? 60, expectLoad);
    expect(relErr(kpi(r, 'inbound.dwellMeanMin') * 60, expected)).toBeLessThan(DET_TOL);
  });

  it('Abgabe am Lager und an der Linie bleibt die Abgabezeit des Staplers', () => {
    // Auftrag 2 im GLT-Minimalfall ohne LKW: Umschlagzeiten des Staplers unverändert
    const a = newModel(withTruck({ unload: c(60), truckLoad: c(45) })).run();
    const b = newModel(withTruck({ unload: c(60), truckLoad: c(90) })).run();
    expect(kpi(a, 'empties.deliveredLT')).toBe(kpi(b, 'empties.deliveredLT'));
    const ha = must(a.tuggerStates['STA-1'], 'STA-1')['handling'] ?? 0;
    const hb = must(b.tuggerStates['STA-1'], 'STA-1')['handling'] ?? 0;
    // einzige Differenz: ein Leergutspiel mit 90 statt 45 s Beladezeit
    expect(relErr(hb - ha, 45)).toBeLessThan(DET_TOL);
  });
});

interface DurView {
  readonly logistics: {
    dur: (f: unknown, d: Dist | undefined) => number;
    readonly docks: ReadonlyMap<string, { readonly emptiesLoadTime: Dist }>;
  };
}

describe('Beladezeit im Auflieger, Demo v1 triangular(35, 45, 70)', () => {
  it('10 Replikationen: Mittel der Ziehungen im 95-%-KI um 50 s, alle Ziehungen in [35; 70]', () => {
    const s = structuredClone(loadDemoV1());
    const dock = must(
      s.layout.objects.find((o) => o.type === 'dock'),
      'Dock',
    );
    expect(dock.emptiesLoadTimeS).toEqual({ kind: 'triangular', min: 35, mode: 45, max: 70 });
    const means: number[] = [];
    let outside = 0;
    let trips = 0;
    for (let rep = 0; rep < 10; rep++) {
      const m = newModel(s, 2026, rep);
      const lg = (m as unknown as DurView).logistics;
      if (typeof lg.dur !== 'function')
        throw new Error('Interne Struktur der Intralogistik hat sich geändert (White-box-Zugriff)');
      const target = must(lg.docks.get(dock.id), dock.id).emptiesLoadTime;
      const orig = lg.dur;
      const draws: number[] = [];
      lg.dur = (f: unknown, d: Dist | undefined) => {
        const x = orig.call(lg, f, d);
        if (d === target) draws.push(x);
        return x;
      };
      const r = m.run();
      outside += draws.filter((x) => x < 35 || x > 70).length;
      trips += draws.length;
      expect(draws.length).toBeGreaterThan(0);
      expect(kpi(r, 'empties.loadedOutLT')).toBeGreaterThan(0);
      means.push(draws.reduce((a, x) => a + x, 0) / draws.length);
    }
    const ci = ci95(means);
    console.info(
      `[Beladezeit Auflieger] ${String(trips)} Spiele, Mittel ${fmt(ci, 2)} s (erw. 50)`,
    );
    expect(outside).toBe(0);
    expect(contains(ci, 50)).toBe(true);
  });
});
