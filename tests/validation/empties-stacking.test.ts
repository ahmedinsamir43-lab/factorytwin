import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { scenarioSchema } from '../../src/domain/schema/scenario';
import { DET_TOL, c, kpi, must, newModel, relErr } from './support/factory-reference';
import {
  constValue,
  forkliftType,
  gltMinimal,
  loadDemoV1,
  ringDistance,
  storageHandling,
} from './support/logistics-reference';

/**
 * Leergut-Rückverladung in Stapeln (A-57, `dock.emptiesPerTrip`), Prüflauf 11.
 *
 * Deterministischer Fall (rel. Toleranz 1e-9): GLT-Minimalfall mit Takt 3600 s, ein Stapler,
 * FCFS, Torzuschlag 0, Entladung 60 s je LE, 1 Stapler je Tor. LKW mit u LE um 26 400 s; am
 * Leergutplatz stehen dann 6 Leer-GLT (≥ u), der Stapler steht leer am Leergutplatz; der nächste
 * Linienauftrag entsteht erst um 28 800 s. Zurückverladen werden n = u Leer-GLT in m = ⌈u/k⌉
 * Spielen mit je einer Aufnahme und einer Abgabe.
 *
 * Auftragsreihenfolge (FCFS): Einlagerungen E_1 … E_{u−1}, dann Leergutspiel 1 (wird mit der
 * letzten entladenen LE vor E_u freigegeben), dann E_u, danach Leergutspiel 2, … (Spiel j + 1
 * wird erst am Ende der Abgabe von Spiel j freigegeben, V-23). Mit
 *   e0 = d / v_leer (Leergutplatz → Tor),  s1 = t_auf + L / v_bel + t_ab + t_Lager,
 *   sk = L / v_leer + s1,  A = Lager → Leergutplatz leer + t_auf + d / v_bel + t_LKW,
 *   B = d / v_leer + t_auf + d / v_bel + t_LKW
 * (t_ab Abgabe am Lager, t_LKW Beladezeit je Spiel im Auflieger, `dock.emptiesLoadTimeS`, A-57)
 * gilt für die Standzeit:
 *   m = 1:  e0 + 60 u + s1 + (u − 2) · sk + A
 *   m ≥ 2:  e0 + 60 u + s1 + (u − 2) · sk + A + s1 + A + (m − 2) · B
 *
 * Erhaltung und Torbelegung im Demo v1 mit Stapelfaktor 3 und 5; Standard 1 ohne Feld liefert
 * dasselbe Ereignisprotokoll wie das Feld = 1 (Abgleich mit efe1876~1 außerhalb der Suite).
 */

const ARRIVAL = 7 * 3600 + 1200;
/** Beladezeit je Leergutspiel im Auflieger (A-57). */
const TRUCK_LOAD_S = 45;

function stackCase(units: number, k: number | undefined): Scenario {
  const s = gltMinimal({ runLengthS: 12 * 3600 });
  must(s.lines[0], 'Linie').taktTimeS = 3600;
  const dock = must(
    s.layout.objects.find((o) => o.id === 'DOCK-1'),
    'DOCK-1',
  );
  if (dock.type !== 'dock') throw new Error('Dock erwartet');
  dock.truckOverheadS = c(0);
  dock.unloadTimePerUnitS = c(60);
  dock.forkliftsPerDoor = 1;
  dock.emptiesFromId = 'EMP-1';
  dock.emptiesLoadTimeS = c(TRUCK_LOAD_S);
  if (k === undefined) delete dock.emptiesPerTrip;
  else dock.emptiesPerTrip = k;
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
        startS: ARRIVAL,
        periodS: 86_400,
        delayS: c(0),
        load: [{ partNo: '81-3001', units, containersPerUnit: 1 }],
      },
    ],
  };
  s.control = { forkliftDispatch: 'fcfs' };
  return s;
}

function expectedDwell(s: Scenario, u: number, k: number): number {
  const vt = forkliftType(s);
  const tl = constValue(vt.loadTimePerLtS, 'Aufnahme');
  const tu = constValue(vt.unloadTimePerLtS, 'Abgabe');
  const h = constValue(storageHandling(s), 'Lagerzuschlag');
  const d = ringDistance(s, 'EMP-1', 'DOCK-1');
  const L = ringDistance(s, 'DOCK-1', 'STO-1');
  const se = ringDistance(s, 'STO-1', 'EMP-1');
  const ve = vt.speedEmptyMps;
  const vl = vt.speedLoadedMps;
  const e0 = d / ve;
  const s1 = tl + L / vl + tu + h;
  const sk = L / ve + s1;
  const A = se / ve + tl + d / vl + TRUCK_LOAD_S;
  const B = d / ve + tl + d / vl + TRUCK_LOAD_S;
  const m = Math.ceil(u / k);
  const first = e0 + 60 * u + s1 + (u - 2) * sk + A;
  return m === 1 ? first : first + s1 + A + (m - 2) * B;
}

describe('Standzeit mit Stapelfaktor (deterministisch)', () => {
  it('Vorbedingung: 6 Leer-GLT am Platz, Stapler frei am Leergutplatz bei Ankunft', () => {
    const m = newModel(stackCase(1, 1));
    const v = m as unknown as {
      logistics: {
        empties: ReadonlyMap<string, { stock: number }>;
        forklifts: readonly { atAp: string; order: unknown }[];
      };
    };
    m.advance(ARRIVAL - 1e-6);
    expect(v.logistics.empties.get('EMP-1')?.stock).toBe(6);
    const f = must(v.logistics.forklifts[0], 'STA-1');
    expect([f.atAp, f.order]).toEqual(['AP-EMP-1', undefined]);
  });

  it.each([
    { u: 2, k: 1 },
    { u: 3, k: 1 },
    { u: 3, k: 2 },
    { u: 3, k: 3 },
    { u: 4, k: 2 },
    { u: 5, k: 2 },
    { u: 5, k: 3 },
    { u: 5, k: 5 },
    { u: 3, k: 5 },
  ])('u = $u LE, Stapel k = $k: ⌈u/k⌉ Spiele, Standzeit exakt', ({ u, k }) => {
    const s = stackCase(u, k);
    expect(scenarioSchema.safeParse(s).success).toBe(true);
    const r = newModel(s).run();
    expect(kpi(r, 'empties.loadedOutLT')).toBe(u);
    expect(relErr(kpi(r, 'inbound.dwellMeanMin') * 60, expectedDwell(s, u, k))).toBeLessThan(
      DET_TOL,
    );
  });

  it('ohne Feld = Stapelfaktor 1: gleiches Ereignisprotokoll und gleiche Standzeit', () => {
    const a = newModel(stackCase(3, undefined)).run();
    const b = newModel(stackCase(3, 1)).run();
    expect(a.eventLogHash).toBe(b.eventLogHash);
    expect(kpi(a, 'inbound.dwellMeanMin')).toBe(kpi(b, 'inbound.dwellMeanMin'));
  });

  it('Schema: Stapelfaktor 0 wird abgewiesen', () => {
    const s = stackCase(3, 0);
    expect(scenarioSchema.safeParse(s).success).toBe(false);
  });
});

interface StackView {
  readonly logistics: {
    readonly empties: ReadonlyMap<string, { readonly stock: number; readonly reserved: number }>;
    readonly queue: readonly {
      readonly kind: string;
      readonly qtyLT: number;
      readonly truck?: unknown;
    }[];
    readonly trucks: ReadonlyMap<number, { readonly emptiesInFlight: number }>;
    readonly forklifts: readonly {
      readonly carryingEmpty: number;
      readonly order: { readonly kind: string; readonly qtyLT: number } | undefined;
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

describe('Erhaltung und Torbelegung mit Stapelfaktor (Demo v1)', () => {
  it.each([
    { k: 2, rep: 0 },
    { k: 3, rep: 0 },
    { k: 5, rep: 1 },
  ])(
    'k = $k, Rep. $rep: geleert = Flächen + Stapler + Platz + verladen; Spiele ≤ k; reserviert ≤ Bestand',
    ({ k, rep }) => {
      const s = structuredClone(loadDemoV1());
      s.experiment = { ...s.experiment, warmUpS: 0 };
      const dock = must(
        s.layout.objects.find((o) => o.type === 'dock'),
        'Dock',
      );
      dock.emptiesPerTrip = k;
      const perDoor = dock.forkliftsPerDoor ?? 1;
      const glt = s.supply.flatMap((p) =>
        p.kind === 'reorderPoint' && p.emptiesToId ? [`${p.pointOfUseId}/${p.partNo}`] : [],
      );
      const m = newModel(s, 2026, rep);
      const v = m as unknown as StackView;
      if (!('queue' in v.logistics))
        throw new Error('Interne Struktur der Intralogistik hat sich geändert (White-box-Zugriff)');
      const emp = must(v.logistics.empties.get('EMP-1'), 'EMP-1');
      let bad = 0;
      let checks = 0;
      let maxQty = 0;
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
        for (const f of v.logistics.forklifts) {
          if (f.order?.kind === 'replenish' || f.order?.kind === 'emptiesOut')
            onForklifts += f.carryingEmpty;
          if (f.order?.kind === 'emptiesOut') {
            maxQty = Math.max(maxQty, f.order.qtyLT);
            if (f.order.qtyLT > k || f.carryingEmpty > f.order.qtyLT) bad++;
          }
        }
        for (const o of v.logistics.queue) if (o.kind === 'emptiesOut' && o.qtyLT > k) bad++;
        for (const t of v.logistics.trucks.values()) if (t.emptiesInFlight > perDoor) bad++;
        if (emp.reserved > emp.stock || emp.reserved < 0) bad++;
        const out = m.kpis()['empties.loadedOutLT'] ?? 0;
        if (emptied !== atSlots + onForklifts + emp.stock + out) bad++;
        checks++;
      }
      const r = m.results();
      expect(bad).toBe(0);
      expect(checks).toBeGreaterThan(100);
      expect(maxQty).toBe(k);
      expect(kpi(r, 'empties.loadedOutLT')).toBeGreaterThan(0);
    },
  );

  it('Reproduzierbarkeit mit Stapelfaktor 3: gleicher Seed ⇒ gleiches Ereignisprotokoll', () => {
    const s = structuredClone(loadDemoV1());
    const dock = must(
      s.layout.objects.find((o) => o.type === 'dock'),
      'Dock',
    );
    dock.emptiesPerTrip = 3;
    const a = newModel(s, 2026, 3).run();
    const b = newModel(structuredClone(s), 2026, 3).run();
    const other = newModel(structuredClone(s), 2026, 4).run();
    expect(a.eventLogHash).toBe(b.eventLogHash);
    expect(other.eventLogHash).not.toBe(a.eventLogHash);
  });
});
