import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { DET_TOL, c, kpi, must, newModel, relErr } from './support/factory-reference';
import {
  constValue,
  forkliftType,
  inboundMinimal,
  ringDistance,
  storageHandling,
} from './support/logistics-reference';

/**
 * Referenzfall Wareneingang nach A-35 (US-201, Prüflauf 7), deterministisch, rel. Toleranz 1e-9.
 *
 * Ablauf je LKW mit n LE: Andocken (Tor frei, FCFS) → Torzuschlag O → je Tor höchstens
 * `forkliftsPerDoor` Stapler entladen je LE in der Zeit u in die WE-Zone → das Tor wird mit der
 * letzten entladenen LE frei. Je LE folgt ein Einlagerauftrag Tor → Lager.
 *
 *   Anfahrt Lager → Tor          e  = Ld / v_leer
 *   Einlagerung ab Tor           s1 = t_auf + Ld / v_beladen + t_ab + t_Lager
 *   Einlagerung mit Rückfahrt    sk = e + s1
 *   Liegezeit (1 Stapler)        O + e + n · u
 *
 * Vorrang (A-32): Entladen und Einlagern gehören zur selben Klasse; bei 'fcfs' wie bei
 * 'linePriority' bedient der Stapler sie in Auftragsreihenfolge. Störungen sind entfernt.
 */

function params(s: Scenario, u = 60) {
  const vt = forkliftType(s);
  const Ld = ringDistance(s, 'DOCK-1', 'STO-1');
  const tl = constValue(vt.loadTimePerLtS, 'Aufnahmezeit');
  const tu = constValue(vt.unloadTimePerLtS, 'Abgabezeit');
  const h = constValue(storageHandling(s), 'Lagerzuschlag');
  const e = Ld / vt.speedEmptyMps;
  const s1 = tl + Ld / vt.speedLoadedMps + tu + h;
  return { Ld, e, u, s1, sk: e + s1 };
}

describe('Tore und LKW (A-35)', () => {
  it('ausreichend Tore: keine Wartezeit am Tor', () => {
    const s = inboundMinimal({ doors: 2, arrivals: [1000, 1010], units: 3 });
    const r = newModel(s).run();
    expect(kpi(r, 'inbound.trucks')).toBe(2);
    expect(kpi(r, 'inbound.dockWaitMeanMin')).toBe(0);
  });

  it('ein Tor: Abfertigung in Ankunftsreihenfolge (FCFS), unabhängig vom Freigabezeitpunkt', () => {
    // Drei LKW mit verschiedenen Sachnummern; C kommt nach B an, darf aber erst nach B entladen
    // werden. Beobachtet wird die Reihenfolge der Lagerzugänge (öffentliche Bilanz je Platz).
    const parts = ['81-3001', '81-1001-L', '81-8001-L'];
    const s = inboundMinimal({ doors: 1, arrivals: [1000, 1010, 1020], units: 3, partNos: parts });
    const m = newModel(s);
    const firstReceipt = new Map<string, number>();
    const lastReceipt = new Map<string, number>();
    const before = new Map(m.results().conservation.map((x) => [x.slotKey, x.receivedPcs]));
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      for (const x of m.results().conservation) {
        if (!x.slotKey.startsWith('STO-1/')) continue;
        if (x.receivedPcs !== before.get(x.slotKey)) {
          if (!firstReceipt.has(x.slotKey)) firstReceipt.set(x.slotKey, m.sim.now);
          lastReceipt.set(x.slotKey, m.sim.now);
          before.set(x.slotKey, x.receivedPcs);
        }
      }
    }
    const at = (map: Map<string, number>, pn: string) => must(map.get(`STO-1/${pn}`), pn);
    for (let i = 1; i < parts.length; i++) {
      const prev = must(parts[i - 1], 'Teil');
      const cur = must(parts[i], 'Teil');
      expect(at(lastReceipt, prev)).toBeLessThan(at(firstReceipt, cur));
    }
  });

  it('Liegezeit = Torzuschlag + Anfahrt + n · Entladezeit je LE (Tor frei nach letzter LE)', () => {
    const s = inboundMinimal({ doors: 1, arrivals: [1000], units: 3, truckOverheadS: c(600) });
    const p = params(s);
    const r = newModel(s).run();
    expect(kpi(r, 'inbound.trucks')).toBe(1);
    expect(relErr(kpi(r, 'inbound.dwellMeanMin') * 60, 600 + p.e + 3 * p.u)).toBeLessThan(DET_TOL);
  });

  it('höchstens forkliftsPerDoor Stapler je Tor', () => {
    const n = 4;
    const one = inboundMinimal({ doors: 1, arrivals: [1000], units: n, forklifts: 2 });
    const two = inboundMinimal({
      doors: 1,
      arrivals: [1000],
      units: n,
      forklifts: 2,
      forkliftsPerDoor: 2,
    });
    const p = params(one);
    expect(
      relErr(kpi(newModel(one).run(), 'inbound.dwellMeanMin') * 60, p.e + n * p.u),
    ).toBeLessThan(DET_TOL);
    expect(
      relErr(kpi(newModel(two).run(), 'inbound.dwellMeanMin') * 60, p.e + (n / 2) * p.u),
    ).toBeLessThan(DET_TOL);
  });

  it('Einlagerung beginnt am Tor: keine Leerfahrt Lager → Tor nach dem Entladen', () => {
    // 1 Stapler, 1 LKW mit 3 LE: Anfahrt zum Tor, 3 × Einlagerung, dazwischen 2 Rückfahrten.
    const s = inboundMinimal({ doors: 1, arrivals: [1000], units: 3 });
    const p = params(s);
    const r = newModel(s).run();
    expect(relErr(kpi(r, 'forklift.distanceKm'), (6 * p.Ld) / 1000)).toBeLessThan(DET_TOL);
  });

  it('ein Tor, drei LKW: Wartezeit und Liegezeit analytisch', () => {
    const n = 3;
    const arrivals = [1000, 1010, 1020];
    const s = inboundMinimal({ doors: 1, arrivals, units: n });
    const p = params(s);
    // A dockt sofort. Mit der letzten LE von A dockt B; der Stapler lagert zuerst die n LE von A
    // ein (ältere Aufträge), dann entlädt er B. Ebenso C nach B.
    const a0 = must(arrivals[0], 'Ankunft');
    const truck = p.e + n * p.u;
    const store = p.s1 + (n - 1) * p.sk;
    const leaveA = a0 + truck;
    const leaveB = leaveA + store + truck;
    const leaveC = leaveB + store + truck;
    const docked = [a0, leaveA, leaveB];
    const left = [leaveA, leaveB, leaveC];
    const wait = docked.reduce((acc, d, i) => acc + d - must(arrivals[i], 'Ankunft'), 0) / 3;
    const dwell = left.reduce((acc, l, i) => acc + l - must(docked[i], 'Andocken'), 0) / 3;
    const r = newModel(s).run();
    console.info(
      `[Tor] erwartet Wartezeit ${wait.toFixed(4)} s, Liegezeit ${dwell.toFixed(4)} s; ` +
        `simuliert ${(kpi(r, 'inbound.dockWaitMeanMin') * 60).toFixed(4)} s bzw. ` +
        `${(kpi(r, 'inbound.dwellMeanMin') * 60).toFixed(4)} s`,
    );
    expect(relErr(kpi(r, 'inbound.dockWaitMeanMin') * 60, wait)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'inbound.dwellMeanMin') * 60, dwell)).toBeLessThan(DET_TOL);
  });

  it('Lagerkapazität in LE wirkt: Einlagerung nur bis zur Kapazität, Rest bleibt in der WE-Zone', () => {
    // Belegung zu Beginn: Summe der vollen LT (1 LT je LE); Kapazität lässt genau 1 LE zu.
    const base = inboundMinimal({ doors: 1, arrivals: [1000], units: 3 });
    const sto = must(
      base.layout.objects.find((o) => o.id === 'STO-1'),
      'STO-1',
    );
    if (sto.type !== 'storage') throw new Error('Lager erwartet');
    const occupied = sto.slots.reduce((a, x) => a + x.initialFullLT, 0);
    const s = inboundMinimal({ doors: 1, arrivals: [1000], units: 3, capacityLE: occupied + 1 });
    const r = newModel(s).run();
    const rec = must(
      r.conservation.find((x) => x.slotKey === 'STO-1/81-3001'),
      'Lagerplatz',
    );
    const qty = must(
      s.parts.find((x) => x.partNo === '81-3001'),
      'Teil',
    ).qtyPerContainer;
    expect(rec.receivedPcs).toBe(qty);
    expect(kpi(r, 'inbound.stagingMaxLE')).toBe(3);
    expect(kpi(r, 'storage.fillMax')).toBe(1);
  });

  it('Warm-up-Reset: LKW und Aufträge nur aus dem Auswertungszeitraum', () => {
    // Ankünfte 1800 + 3600 k; Fenster [7200; 21600) ⇒ k = 2 … 5, je 3 LE vollständig im Fenster.
    const s = inboundMinimal({
      doors: 2,
      arrivals: [1800],
      periodS: 3600,
      units: 3,
      warmUpS: 7200,
      runLengthS: 14_400,
    });
    const r = newModel(s).run();
    expect(kpi(r, 'inbound.trucks')).toBe(4);
    expect(relErr(kpi(r, 'forklift.ordersPerH'), 12 / 4)).toBeLessThan(DET_TOL);
    expect(kpi(r, 'inbound.dockWaitMeanMin')).toBe(0);
    const p = params(s);
    expect(relErr(kpi(r, 'inbound.dwellMeanMin') * 60, p.e + 3 * p.u)).toBeLessThan(DET_TOL);
  });
});
