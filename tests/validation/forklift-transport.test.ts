import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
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
  ringDistance,
  storageHandling,
} from './support/logistics-reference';

/**
 * Referenzfall Staplertransport (US-202, Prüflauf 6), deterministisch mit rel. Toleranz 1e-9:
 *
 *   t_Fahrt = Weg / v (v_beladen, sobald Voll- oder Leergut an Bord ist, sonst v_leer)
 *   Auftrag GLT-Bereitstellung im Doppelspiel (Lager STO-1 → BF-020, Leergut → EMP-1):
 *     [Leerfahrt EMP-1 → STO-1]  L3 / v_leer
 *     Aufnehmen im Lager         t_auf + t_Lager
 *     Lastfahrt STO-1 → BF-020   L1 / v_beladen
 *     Abgeben + Leergut aufnehmen t_ab + t_auf
 *     Leergutfahrt BF-020 → EMP-1 L2 / v_beladen
 *     Leergut abgeben            t_ab
 *
 * Weglängen L1, L2, L3 werden unabhängig vom Routing aus der Ringgeometrie bestimmt.
 * Takt 600 s > Auftragsumlauf ⇒ keine Warteschlange. Auslösung bei IP < s (V-13): Mit
 * Anfangsbestand 3 GLT, s = 2 und 1 Stück je GLT fällt IP mit der 2. Einheit an ST-020 auf 1;
 * danach löst jede Einheit genau einen Auftrag aus, Auftrag k zum Zeitpunkt k · Takt, k ≥ 2.
 * Störungen (US-205) sind in den Minimalfällen entfernt.
 */

interface Phase {
  readonly state: string;
  readonly start: number;
  readonly end: number;
  readonly full: number;
  readonly empty: number;
}

/** Zustandsphasen eines Fahrzeugs (aufeinanderfolgende gleiche Zustände zusammengefasst). */
function observePhases(m: FactoryModel, vehicleId: string): Phase[] {
  const look = () =>
    must(
      m.snapshot().vehicles.find((v) => v.id === vehicleId),
      vehicleId,
    );
  const phases: Phase[] = [];
  let v = look();
  let cur = { state: v.state, start: m.sim.now, full: v.fullOnBoard, empty: v.emptyOnBoard };
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    v = look();
    if (v.state !== cur.state) {
      phases.push({ ...cur, end: m.sim.now });
      cur = { state: v.state, start: m.sim.now, full: v.fullOnBoard, empty: v.emptyOnBoard };
    }
  }
  phases.push({ ...cur, end: m.sim.now });
  return phases;
}

/** Aufträge zwischen Leerlaufphasen. */
function cycles(phases: readonly Phase[]): Phase[][] {
  const out: Phase[][] = [];
  let cur: Phase[] = [];
  for (const p of phases) {
    if (p.state === 'idle') {
      if (cur.length > 0) out.push(cur);
      cur = [];
    } else cur.push(p);
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

function params(s: Scenario) {
  const vt = forkliftType(s);
  const tl = constValue(vt.loadTimePerLtS, 'Aufnahmezeit');
  const tu = constValue(vt.unloadTimePerLtS, 'Abgabezeit');
  const h = constValue(storageHandling(s), 'Lagerzuschlag');
  const L1 = ringDistance(s, 'STO-1', 'BF-020');
  const L2 = ringDistance(s, 'BF-020', 'EMP-1');
  const L3 = ringDistance(s, 'EMP-1', 'STO-1');
  const vL = vt.speedLoadedMps;
  const vE = vt.speedEmptyMps;
  const lead1 = tl + h + L1 / vL;
  const cycle1 = lead1 + tu + tl + L2 / vL + tu;
  return { tl, tu, h, L1, L2, L3, vL, vE, lead1, cycle1, cycle: L3 / vE + cycle1 };
}

const T = 600;
/** Erster auslösender Auftrag: IP < s (V-13) mit Anfangsbestand 3, s = 2 ⇒ 2. Einheit an ST-020. */
const FIRST_K = 2;
/** Aufträge mit k · T < R (das Laufende hat Vorrang vor gleichzeitigen Ereignissen). */
const ordersIn = (R: number) => Math.ceil(R / T) - FIRST_K;

describe('Staplertransport deterministisch (Doppelspiel, ein Stapler)', () => {
  it('Weglängen aus der Ringgeometrie (Vorbedingung der Herleitung)', () => {
    const p = params(gltMinimal());
    // Ring x ∈ [5; 75], y ∈ [10; 48]; STO-1 (8|10), BF-020 (29|48), EMP-1 (45|10), DOCK-1 (66|10)
    expect([p.L1, p.L2, p.L3]).toEqual([65, 102, 37]);
    expect(ringDistance(gltMinimal(), 'DOCK-1', 'STO-1')).toBe(58);
  });

  it('jede Teilstrecke und jeder Umschlag je Auftrag exakt; Auslösung bei k · Takt', () => {
    const s = gltMinimal();
    const p = params(s);
    const phases = observePhases(newModel(s), 'STA-1');
    const cs = cycles(phases);
    const n = ordersIn(s.experiment.runLengthS);
    expect(cs).toHaveLength(n);
    let worst = 0;
    cs.forEach((c, i) => {
      const expected: [string, number][] = [
        ...(i === 0 ? [] : [['travelEmpty', p.L3 / p.vE] as [string, number]]),
        ['handling', p.tl + p.h],
        ['travelLoaded', p.L1 / p.vL],
        ['handling', p.tu + p.tl],
        ['travelLoaded', p.L2 / p.vL],
        ['handling', p.tu],
      ];
      expect(c.map((x) => x.state)).toEqual(expected.map((x) => x[0]));
      c.forEach((x, j) => {
        const err = relErr(x.end - x.start, must(expected[j], 'Phase')[1]);
        worst = Math.max(worst, err);
        expect(err).toBeLessThan(DET_TOL);
      });
      expect(relErr(must(c[0], 'Phase').start, (i + FIRST_K) * T)).toBeLessThan(DET_TOL);
    });
    console.info(
      `[Stapler det.] ${String(n)} Aufträge, Umlauf ${p.cycle.toFixed(6)} s, ` +
        `größter rel. Fehler je Phase ${worst.toExponential(2)}`,
    );
  });

  it('Kennzahlen über den Lauf (warmUp = 0) exakt', () => {
    const s = gltMinimal();
    const p = params(s);
    const r = newModel(s).run();
    const n = ordersIn(s.experiment.runLengthS);
    const st = must(r.tuggerStates['STA-1'], 'Zustände STA-1');
    const exp = {
      handling: n * (p.tl + p.h + p.tu + p.tl + p.tu),
      travelLoaded: (n * (p.L1 + p.L2)) / p.vL,
      travelEmpty: ((n - 1) * p.L3) / p.vE,
    };
    for (const [k, v] of Object.entries(exp))
      expect(relErr(st[k] ?? Number.NaN, v)).toBeLessThan(DET_TOL);
    const dist = (n * (p.L1 + p.L2) + (n - 1) * p.L3) / 1000;
    expect(relErr(kpi(r, 'forklift.distanceKm'), dist)).toBeLessThan(DET_TOL);
    const lead = (p.lead1 + (n - 1) * (p.L3 / p.vE + p.lead1)) / n / 60;
    expect(relErr(kpi(r, 'forklift.orderLeadTimeMeanMin'), lead)).toBeLessThan(DET_TOL);
    expect(kpi(r, 'empties.deliveredLT')).toBe(n);
    expect(relErr(kpi(r, 'forklift.ordersPerH'), n / 4)).toBeLessThan(DET_TOL);
  });

  it('Warm-up-Reset: nur Aufträge im Auswertungszeitraum [W; W + R) zählen', () => {
    const W = 6 * T;
    const R = 24 * T;
    const s = gltMinimal({ warmUpS: W, runLengthS: R });
    const p = params(s);
    const r = newModel(s).run();
    // Aufträge k = 6 … 29 liegen mit allen Teilschritten im Fenster (Umlauf < Takt).
    const n = R / T;
    expect(relErr(kpi(r, 'forklift.ordersPerH'), n / (R / 3600))).toBeLessThan(DET_TOL);
    expect(kpi(r, 'empties.deliveredLT')).toBe(n);
    expect(relErr(kpi(r, 'forklift.distanceKm'), (n * (p.L1 + p.L2 + p.L3)) / 1000)).toBeLessThan(
      DET_TOL,
    );
    expect(
      relErr(kpi(r, 'forklift.orderLeadTimeMeanMin'), (p.L3 / p.vE + p.lead1) / 60),
    ).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'forklift.utilization'), (n * p.cycle) / R)).toBeLessThan(DET_TOL);
  });

  it('Snapshot: Leergut an Bord wird als Leergut gemeldet, nicht als Vollgut', () => {
    const s = gltMinimal({ runLengthS: 2 * 3600 });
    const cs = cycles(observePhases(newModel(s), 'STA-1'));
    for (const c of cs) {
      const legs = c.filter((x) => x.state === 'travelLoaded');
      expect(legs.map((x) => [x.full, x.empty])).toEqual([
        [1, 0],
        [0, 1],
      ]);
    }
  });
});

describe('Disposition: nächstgelegenes freies Fahrzeug', () => {
  it.each([
    { near: 'STA-2', far: 'STA-1', homes: ['AP-DOCK-1', 'AP-STO-1'] },
    { near: 'STA-1', far: 'STA-2', homes: ['AP-STO-1', 'AP-DOCK-1'] },
  ])(
    '$near steht näher am Lager und fährt alle Aufträge; $far bleibt frei',
    ({ near, far, homes }) => {
      const s = gltMinimal({
        fleet: [
          { id: 'STA-1', home: must(homes[0], 'Heimat') },
          { id: 'STA-2', home: must(homes[1], 'Heimat') },
        ],
      });
      // Nach jedem Auftrag steht der eingesetzte Stapler am Leergutplatz, 37 m < 58 m vom Lager.
      expect(ringDistance(s, 'EMP-1', 'STO-1')).toBeLessThan(ringDistance(s, 'DOCK-1', 'STO-1'));
      const r = newModel(s).run();
      const p = params(s);
      const n = ordersIn(s.experiment.runLengthS);
      const idle = must(r.tuggerStates[far], far);
      expect(Object.keys(idle)).toEqual(['idle']);
      expect(relErr(idle['idle'] ?? Number.NaN, s.experiment.runLengthS)).toBeLessThan(DET_TOL);
      const busy = must(r.tuggerStates[near], near);
      expect(
        relErr(busy['handling'] ?? Number.NaN, n * (p.tl + p.h + p.tu + p.tl + p.tu)),
      ).toBeLessThan(DET_TOL);
    },
  );
});

describe('Staplertransport stochastisch (10 Replikationen, Einschwingphase verworfen)', () => {
  it('Auftragsdurchlaufzeit und Auslastung: Erwartungswert im 95-%-KI', () => {
    // Dreieck(10; 20; 30) s Aufnahme, Dreieck(30; 45; 60) s Lagerzuschlag: Erwartung wie im
    // deterministischen Fall; längster Umlauf < Takt ⇒ keine Warteschlange, Erwartung exakt linear.
    const s = gltMinimal({
      warmUpS: 6 * T,
      runLengthS: 24 * T,
      loadTime: { kind: 'triangular', min: 10, mode: 20, max: 30 },
      storageHandlingTime: { kind: 'triangular', min: 30, mode: 45, max: 60 },
    });
    // Erwartung mit den Mittelwerten 20 s und 45 s der beiden Dreiecksverteilungen
    const det = params(gltMinimal({ loadTime: c(20), storageHandlingTime: c(45) }));
    const lead: number[] = [];
    const util: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const r = newModel(s, 2026, rep).run();
      lead.push(kpi(r, 'forklift.orderLeadTimeMeanMin') * 60);
      util.push(kpi(r, 'forklift.utilization'));
    }
    const ciLead = ci95(lead);
    const ciUtil = ci95(util);
    const expLead = det.L3 / det.vE + det.lead1;
    const expUtil = (24 * det.cycle) / (24 * T);
    console.info(
      `[Stapler stoch.] Durchlaufzeit erwartet ${expLead.toFixed(3)} s, KI ${fmt(ciLead, 3)}; ` +
        `Auslastung erwartet ${expUtil.toFixed(5)}, KI ${fmt(ciUtil, 5)}`,
    );
    expect(contains(ciLead, expLead)).toBe(true);
    expect(contains(ciUtil, expUtil)).toBe(true);
  });
});
