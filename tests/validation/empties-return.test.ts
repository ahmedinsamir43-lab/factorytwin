import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { DET_TOL, c, kpi, must, newModel, relErr } from './support/factory-reference';
import {
  constValue,
  forkliftType,
  gltMinimal,
  loadDemoV1,
  ringDistance,
} from './support/logistics-reference';

/**
 * Leergut-Rückverladung (US-210, A-36), Prüflauf 9.
 *
 * Deterministischer Minimalfall: GLT-Bereitstellung BF-020 im Doppelspiel (Leergut nach EMP-1,
 * Auftrag k bei k · 600 s, k ≥ 2, Leergut-Abgabe bei k · 600 + 246,7 s), dazu ein LKW mit
 * Rückverladung aus EMP-1 (Torzuschlag 0, Entladung 60 s je LE, Beladung 45 s je Spiel, 1 Stapler
 * je Tor).
 * Standzeit = Anfahrt + n · Entladung + Rückverladung; das Tor bleibt bis zur letzten
 * zurückverladenen LT belegt, d. h. bis deren Abgabe auf dem Shuttle abgeschlossen ist (wie V-10
 * für die Entladung); ohne Leergut am Platz keine Rückverladung (keine Torblockade).
 *
 * Erhaltung (Demo v1): geleerte GLT an den Bereitstellflächen = Leergut an den Flächen + auf
 * Staplern + am Leergutplatz + auf Shuttles verladen.
 */

const TRUCK_LOAD_S = 45;

function withTruck(arrivalS: number, units: number): Scenario {
  const s = gltMinimal();
  const dock = must(
    s.layout.objects.find((o) => o.id === 'DOCK-1'),
    'DOCK-1',
  );
  if (dock.type !== 'dock') throw new Error('Dock erwartet');
  dock.truckOverheadS = c(0);
  dock.unloadTimePerUnitS = c(60);
  dock.forkliftsPerDoor = 1;
  dock.emptiesFromId = 'EMP-1';
  // Beladezeit je Leergutspiel im Auflieger (A-57, seit logistik-reviewer Durchlauf 6 eigene Größe)
  dock.emptiesLoadTimeS = c(TRUCK_LOAD_S);
  dock.emptiesPerTrip = 1;
  // Lagerkapazität ohne Wirkung (sonst wartet die Einlagerung im Minimalfall, A-30)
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
        startS: arrivalS,
        periodS: 86_400,
        delayS: c(0),
        load: [{ partNo: '81-3001', units, containersPerUnit: 1 }],
      },
    ],
  };
  s.control = { forkliftDispatch: 'fcfs' };
  return s;
}

describe('Rückverladung am Tor (deterministisch)', () => {
  it('Standzeit = Anfahrt + Entladung + Rückverladung (1 LE, 4 Leergut am Platz)', () => {
    // Ankunft 3270: Stapler steht nach Auftrag 5 am Leergutplatz, 4 Leergut am Platz.
    const s = withTruck(3270, 1);
    const vt = forkliftType(s);
    const tl = constValue(vt.loadTimePerLtS, 'Aufnahme');
    const tu = TRUCK_LOAD_S; // Abgabe im Auflieger (A-57)
    const d = ringDistance(s, 'EMP-1', 'DOCK-1');
    expect(d).toBe(21);
    const expected =
      d / vt.speedEmptyMps + 60 + d / vt.speedEmptyMps + tl + d / vt.speedLoadedMps + tu;
    const r = newModel(s).run();
    expect(kpi(r, 'empties.loadedOutLT')).toBe(1);
    expect(relErr(kpi(r, 'inbound.dwellMeanMin') * 60, expected)).toBeLessThan(DET_TOL);
  });

  it('ohne Leergut am Platz: keine Rückverladung, Tor frei nach der Entladung', () => {
    // Ankunft 900: noch keine Leergut-Abgabe; Stapler steht am Lager (Anfahrt 58 m).
    const s = withTruck(900, 1);
    const vt = forkliftType(s);
    const r = newModel(s).run();
    expect(kpi(r, 'empties.loadedOutLT')).toBe(0);
    const expected = ringDistance(s, 'STO-1', 'DOCK-1') / vt.speedEmptyMps + 60;
    expect(relErr(kpi(r, 'inbound.dwellMeanMin') * 60, expected)).toBeLessThan(DET_TOL);
  });

  it.each([
    { arrivalS: 3270, units: 3, stock: 4, out: 3 },
    { arrivalS: 1470, units: 3, stock: 1, out: 1 },
  ])(
    'Rückverladung bis zur entladenen Menge: $units LE, $stock Leergut ⇒ $out',
    ({ arrivalS, units, out }) => {
      const r = newModel(withTruck(arrivalS, units)).run();
      expect(kpi(r, 'empties.loadedOutLT')).toBe(out);
    },
  );
});

interface EmptiesView {
  readonly logistics: {
    readonly empties: ReadonlyMap<string, { readonly stock: number }>;
    readonly forklifts: readonly {
      readonly carryingEmpty: number;
      readonly order: { readonly kind: string } | undefined;
    }[];
  };
  readonly slots: ReadonlyMap<
    string,
    {
      readonly qtyPerContainer: number;
      readonly consumedPcs: number;
      readonly openPcs: number;
      readonly emptyLT: number;
    }
  >;
}

describe('Erhaltung der GLT-Ladungsträger bis zum Shuttle (Demo v1)', () => {
  it.each([0, 1])(
    'Rep. %i: geleert = an Flächen + auf Staplern + Leergutplatz + verladen',
    (rep) => {
      const s = structuredClone(loadDemoV1());
      s.experiment = { ...s.experiment, warmUpS: 0 };
      const glt = s.supply.flatMap((p) =>
        p.kind === 'reorderPoint' && p.emptiesToId ? [`${p.pointOfUseId}/${p.partNo}`] : [],
      );
      const m = newModel(s, 2026, rep);
      const v = m as unknown as EmptiesView;
      const emp = must(v.logistics.empties.get('EMP-1'), 'EMP-1');
      let bad = 0;
      let checks = 0;
      while (!m.finished) {
        m.advance(Number.POSITIVE_INFINITY, 20);
        let emptied = 0;
        let atSlots = 0;
        for (const key of glt) {
          const sl = must(v.slots.get(key), key);
          const partial = sl.openPcs > 0 ? sl.qtyPerContainer - sl.openPcs : 0;
          emptied += (sl.consumedPcs - partial) / sl.qtyPerContainer;
          atSlots += sl.emptyLT;
        }
        let onForklifts = 0;
        for (const f of v.logistics.forklifts)
          if (f.order?.kind === 'replenish' || f.order?.kind === 'emptiesOut')
            onForklifts += f.carryingEmpty;
        const k = m.kpis();
        const out = k['empties.loadedOutLT'] ?? 0;
        if (emptied !== atSlots + onForklifts + emp.stock + out) bad++;
        checks++;
      }
      const r = m.results();
      expect(bad).toBe(0);
      expect(checks).toBeGreaterThan(100);
      expect(kpi(r, 'empties.loadedOutLT')).toBeGreaterThan(0);
    },
  );
});

/*
 * Torbelegung (Prüflauf 10, nach Behebung V-23): Ein zweiter LKW am selben Tor (1 Tor) dockt genau
 * dann an, wenn die letzte Leergut-Abgabe des ersten abgeschlossen ist. Im Demo v1 gilt zu jedem
 * Zeitpunkt: laufende Leergutaufträge eines LKW (Warteschlange + Stapler) = emptiesInFlight ≤
 * Stapler je Tor; bei der Torfreigabe ist keine Abgabe für diesen LKW mehr offen.
 */
describe('Torbelegung bei Rückverladung', () => {
  it('zweiter LKW am selben Tor wartet bis zum Abschluss der letzten Leergut-Abgabe', () => {
    // LKW A wie oben (Ankunft 3270, Standzeit 158,353 s); LKW B kommt um 3300 an.
    const s = withTruck(3270, 1);
    const dock = must(
      s.layout.objects.find((o) => o.id === 'DOCK-1'),
      'DOCK-1',
    );
    if (dock.type !== 'dock') throw new Error('Dock erwartet');
    dock.doors = 1;
    const inbound = must(s.inbound, 'Wareneingang');
    const a = must(inbound.windows[0], 'LKW-E');
    inbound.windows.push({ ...a, id: 'LKW-F', startS: 3300 });
    const vt = forkliftType(s);
    const tl = constValue(vt.loadTimePerLtS, 'Aufnahme');
    const tu = TRUCK_LOAD_S; // Abgabe im Auflieger (A-57)
    const d = ringDistance(s, 'EMP-1', 'DOCK-1');
    const dwellA =
      d / vt.speedEmptyMps + 60 + d / vt.speedEmptyMps + tl + d / vt.speedLoadedMps + tu;
    const waitB = 3270 + dwellA - 3300;
    const r = newModel(s).run();
    expect(kpi(r, 'inbound.trucks')).toBe(2);
    expect(relErr(kpi(r, 'inbound.dockWaitMeanMin') * 60, waitB / 2)).toBeLessThan(DET_TOL);
  });
});

interface DockOrderView {
  readonly kind: string;
  readonly truck?: TruckView | undefined;
}
interface TruckView {
  readonly id: number;
  readonly window: number;
  readonly emptiesInFlight: number;
}
interface DockView {
  readonly logistics: {
    readonly queue: readonly DockOrderView[];
    readonly trucks: ReadonlyMap<number, TruckView>;
    readonly docks: ReadonlyMap<string, { readonly inUse: number; readonly doors: number }>;
    readonly forklifts: readonly {
      readonly order: DockOrderView | undefined;
      readonly plan: readonly unknown[];
      readonly loadedOnto: { readonly truck: TruckView } | undefined;
    }[];
    releaseTruck: (truck: TruckView) => void;
  };
}

describe('Torbelegung bei Rückverladung (Demo v1)', () => {
  it.each([0, 1])('Rep. %i: höchstens Stapler je Tor, Freigabe erst nach letzter Abgabe', (rep) => {
    const s = structuredClone(loadDemoV1());
    s.experiment = { ...s.experiment, warmUpS: 0 };
    const dock = must(
      s.layout.objects.find((o) => o.type === 'dock'),
      'Dock',
    );
    const perDoor = dock.forkliftsPerDoor ?? 1;
    const m = newModel(s, 2026, rep);
    const lg = (m as unknown as DockView).logistics;
    if (!('queue' in lg) || typeof lg.releaseTruck !== 'function')
      throw new Error('Interne Struktur der Intralogistik hat sich geändert (White-box-Zugriff)');
    const openFor = (t: TruckView) =>
      lg.forklifts.filter(
        (f) =>
          f.order?.kind === 'emptiesOut' &&
          f.order.truck === t &&
          (f.plan.length > 0 || f.loadedOnto !== undefined),
      ).length;
    let releases = 0;
    let earlyRelease = 0;
    const release = lg.releaseTruck;
    lg.releaseTruck = (t: TruckView) => {
      releases++;
      const queued = lg.queue.filter((o) => o.kind === 'emptiesOut' && o.truck === t).length;
      if (t.emptiesInFlight !== 0 || queued > 0 || openFor(t) > 0) earlyRelease++;
      release.call(lg, t);
    };
    let bad = 0;
    let checks = 0;
    let maxInFlight = 0;
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 20);
      for (const t of lg.trucks.values()) {
        const queued = lg.queue.filter((o) => o.kind === 'emptiesOut' && o.truck === t).length;
        const onForklifts = lg.forklifts.filter(
          (f) => f.order?.kind === 'emptiesOut' && f.order.truck === t,
        ).length;
        if (queued + onForklifts !== t.emptiesInFlight || t.emptiesInFlight > perDoor) bad++;
        maxInFlight = Math.max(maxInFlight, t.emptiesInFlight);
      }
      for (const d of lg.docks.values()) if (d.inUse > d.doors || d.inUse < 0) bad++;
      checks++;
    }
    const r = m.results();
    expect(bad).toBe(0);
    expect(earlyRelease).toBe(0);
    expect(checks).toBeGreaterThan(100);
    expect(releases).toBeGreaterThan(10);
    expect(maxInFlight).toBe(perDoor);
    expect(kpi(r, 'empties.loadedOutLT')).toBeGreaterThan(0);
  });
});
