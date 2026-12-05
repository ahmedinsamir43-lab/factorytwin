import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import {
  DET_TOL,
  ci95,
  contains,
  deterministicScenario,
  fmt,
  kanbanLoops,
  kpi,
  loadDemo,
  must,
  newModel,
  observeTours,
  relErr,
  runWithEvalConsumption,
  setCards,
} from './support/factory-reference';

/**
 * Referenzfall Routenzug-Umlaufzeit (docs/demo-szenario.md, Abschn. 6.2):
 *   T_Umlauf = L / v + n_Halte · t_Halt + Σ t_Umschlag,
 *   Σ t_Umschlag = n_voll · (t_auf,Bahnhof + t_ab,Linie) + n_leer · (t_auf,Linie + t_ab,Bahnhof).
 * Konvention H-5: Sobald Voll- oder Leergut an Bord ist, fährt der Zug mit v_beladen; das gilt
 * auf dem ganzen Umlauf, wenn mindestens ein Vollgut-KLT geladen und am ersten Halt Leergut
 * aufgenommen wird.
 *
 * (a) Deterministisch mit fester Liefermenge je Umlauf (nur Gleichteile, konstante Zeiten,
 *     Füllmengen so gewählt, dass je 30-min-Zyklus = 25 Einheiten ganzzahlig viele KLT leer
 *     werden): exakter Vergleich, rel. 1e-9.
 * (b) Demo-Szenario: je Umlauf exakt mit den beobachteten Mengen; Mittelwert über
 *     Replikationen gegen die Formel mit dem mittleren KLT-Durchsatz im 95-%-KI.
 */

const L = 140;
const N_STOPS = 6;

/** Füllmengen mit ganzzahligem KLT-Bedarf je 25 Einheiten. */
const FIXED_QTY = {
  // Clips: 20/Einheit ⇒ 500 je Zyklus ⇒ 1 KLT
  '07-0950': 500,
  // Schrauben: 6/4/2/4 je Einheit an ST-020/030/040/060 ⇒ 150/100/50/100 ⇒ 3/2/1/2 KLT
  '07-0812': 50,
  // Luftdüsen: 1/Einheit ⇒ 25 ⇒ 5 KLT
  '81-7001': 5,
} as const;

/** Regelkreise großzügig dimensioniert (3 Zyklen Bedarf, mindestens 2), keine Fehlteile. */
function fixedDeliveryScenario(tune?: (s: Scenario) => void): Scenario {
  const s = deterministicScenario({ qtyPerContainer: FIXED_QTY, runLengthS: 86_400 });
  for (const loop of kanbanLoops(s)) {
    if (loop.demandPerH === 0) continue;
    const perCycle = (loop.demandPerH * 0.5) / loop.qtyPerContainer;
    setCards(loop, Math.max(2, 3 * perCycle));
  }
  tune?.(s);
  return s;
}

function kltPerCycle(s: Scenario): number {
  const route = must(s.tuggerRoutes[0], 'Route');
  return kanbanLoops(s).reduce(
    (a, l) => a + (l.demandPerH * route.cycle.intervalS) / 3600 / l.qtyPerContainer,
    0,
  );
}

describe('(a) Umlaufzeit deterministisch mit fester Liefermenge je Umlauf', () => {
  const variants: readonly {
    name: string;
    tune?: (s: Scenario) => void;
  }[] = [
    { name: 'Demo-Fahrzeug (1,4 m/s, 30 s/Halt, 10 s/KLT)' },
    {
      name: 'geänderte Fahrzeugparameter (1,2/2,0 m/s, 45 s/Halt, 12 s auf, 8 s ab)',
      tune: (s) => {
        const vt = must(s.catalog.vehicleTypes[0], 'Fahrzeugtyp');
        vt.speedLoadedMps = 1.2;
        vt.speedEmptyMps = 2.0;
        vt.stopOverheadS = { kind: 'const', value: 45 };
        vt.loadTimePerLtS = { kind: 'const', value: 12 };
        vt.unloadTimePerLtS = { kind: 'const', value: 8 };
      },
    },
    {
      name: 'Fahrplanversatz 777 s',
      tune: (s) => {
        must(s.tuggerRoutes[0], 'Route').cycle.offsetS = 777;
      },
    },
  ];

  it.each(variants)('$name: jeder Umlauf und Mittelwert exakt', ({ tune }) => {
    const s = fixedDeliveryScenario(tune);
    const vt = must(s.catalog.vehicleTypes[0], 'Fahrzeugtyp');
    const k = (d: { kind: string; value?: number }) => must(d.value, 'konstante Zeit');
    const n = kltPerCycle(s);
    expect(n).toBe(14);
    const tStop = k(vt.stopOverheadS);
    const tLoad = k(vt.loadTimePerLtS);
    const tUnload = k(vt.unloadTimePerLtS);
    // Vollgut: Bahnhof auf, Linie ab; Leergut: Linie auf, Bahnhof ab
    const expected = L / vt.speedLoadedMps + N_STOPS * tStop + n * (tLoad + tUnload) * 2;

    const m = newModel(s);
    const tours = observeTours(m);
    const r = m.results();
    const evalTours = tours.filter((t) => t.end >= s.experiment.warmUpS);
    expect(evalTours.length).toBe(kpi(r, 'tugger.tours'));
    let worst = 0;
    for (const t of evalTours) {
      expect([t.full, t.empty]).toEqual([n, n]);
      expect(t.emptyM).toBe(0);
      worst = Math.max(worst, relErr(t.end - t.start, expected));
    }
    const mean = kpi(r, 'tugger.tourTimeMeanMin') * 60;
    const interval = must(s.tuggerRoutes[0], 'Route').cycle.intervalS;
    console.info(
      `[Umlauf det.] erwartet ${expected.toFixed(6)} s, Mittel ${mean.toFixed(9)} s ` +
        `(${evalTours.length} Umläufe, größter rel. Fehler je Umlauf ${worst.toExponential(2)})`,
    );
    expect(worst).toBeLessThanOrEqual(DET_TOL);
    expect(relErr(mean, expected)).toBeLessThanOrEqual(DET_TOL);
    expect(relErr(kpi(r, 'tugger.utilization'), expected / interval)).toBeLessThanOrEqual(DET_TOL);
    expect(relErr(kpi(r, 'tugger.loadFactorMean'), n / vt.capacity.amount)).toBeLessThanOrEqual(
      DET_TOL,
    );
    expect(kpi(r, 'tugger.emptyRunShare')).toBe(0);
    expect(relErr(kpi(r, 'tugger.distanceKm'), (evalTours.length * L) / 1000)).toBeLessThanOrEqual(
      DET_TOL,
    );
    expect(kpi(r, 'tugger.lateDepartures')).toBe(0);
    expect(kpi(r, 'stopShare')).toBe(0);
  });
});

/** Demo-Szenario; optional Airbag LL mit Sollkartenzahl 13 statt 10 (S-1 behoben). */
function demoScenario(cardsAirbagLL: number, runLengthS: number): Scenario {
  const s = structuredClone(loadDemo());
  setCards(
    must(
      kanbanLoops(s).find((l) => l.key === 'LR-040/81-5001-L'),
      'Airbag LL',
    ),
    cardsAirbagLL,
  );
  s.experiment.runLengthS = runLengthS;
  return s;
}

describe('(b) Umlaufzeit im Demo-Szenario', () => {
  const s = demoScenario(10, 86_400);
  const vt = must(s.catalog.vehicleTypes[0], 'Fahrzeugtyp');

  it('je Umlauf exakt: T = L_bel/v_bel + L_leer/v_leer + 6 · 30 s + 10 s · 2 · (n_voll + n_leer)', () => {
    let worst = 0;
    let count = 0;
    let fullyLoaded = 0;
    for (let rep = 0; rep < 3; rep++) {
      const m = newModel(s, 2026, rep);
      const tours = observeTours(m);
      for (const t of tours) {
        const expected =
          t.loadedM / vt.speedLoadedMps +
          t.emptyM / vt.speedEmptyMps +
          N_STOPS * 30 +
          10 * 2 * (t.full + t.empty);
        expect(t.loadedM + t.emptyM).toBe(L);
        worst = Math.max(worst, relErr(t.end - t.start, expected));
        count++;
        if (t.full > 0 && t.emptyM === 0) fullyLoaded++;
      }
      expect(kpi(m.results(), 'tugger.lateDepartures')).toBe(0);
    }
    console.info(
      `[Umlauf Demo] ${count} Umläufe, größter rel. Fehler ${worst.toExponential(2)}, ` +
        `davon ${fullyLoaded} vollständig beladen gefahren`,
    );
    expect(worst).toBeLessThanOrEqual(DET_TOL);
    // Nur die ersten beiden Umläufe je Lauf (noch kein Vollgut kommissioniert) fahren teilweise leer
    expect(fullyLoaded).toBeGreaterThanOrEqual(count - 2 * 3);
  });

  /**
   * Mittelwert gegen die Formel der Doku mit dem mittleren KLT-Durchsatz:
   *   T̄ = L/v_bel + 6 · 30 s + 10 s · 4 · n̄,  n̄ = KLT-Durchsatz je Zyklus (Vollgut = Leergut).
   * n̄ wird je Replikation aus dem Verbrauch im Auswertungszeitraum bestimmt (Σ Stück / Füllmenge).
   * Testanlage (Befund V-3 in der Erstfassung): Die Gleichteile erzeugen einen deterministisch
   * periodischen KLT-Anfall (Periode 5 h, z. B. Schrauben ST-040: 1 KLT je 250 Einheiten), dessen
   * Phase in allen Replikationen gleich ist, weil die Linie bei t = 0 startet. Die Umläufe im
   * Fenster tragen die Mengen eines um bis zu einen Zyklus versetzten Fensters; der Randeffekt
   * mittelt sich über die Replikationen deshalb nicht heraus. Die Erstfassung mit festem warmUp
   * ergab beim 13-Karten-Fall eine Differenz von 0,215 [0,081; 0,349] s (5 Tage) bzw.
   * 0,034 [0,011; 0,058] s (20 Tage), also mit 1/T abklingend; je Umlauf gilt die Formel exakt
   * (Test oben). Der Beginn des Auswertungsfensters wird daher je Replikation um r · 30 min
   * (r = 0 … 9, zwei volle Perioden) gestaffelt, damit die Phasenlage gleichverteilt ist.
   * Lauflänge 5 Tage, 10 Replikationen, Seed vorab fest gewählt (Szenario-Seed 2026).
   */
  it.each([
    { cards: 10, label: 'Basisfall (S-1, 10 Karten)' },
    { cards: 13, label: 'Sollkartenzahl (13 Karten)' },
  ])(
    '$label: Mittel der Umlaufzeit = Formel mit mittlerem KLT-Durchsatz (95-%-KI)',
    ({ cards }) => {
      const tours: number[] = [];
      const diffs: number[] = [];
      const formulas: number[] = [];
      for (let rep = 0; rep < 10; rep++) {
        const sc = demoScenario(cards, 5 * 86_400);
        sc.experiment.warmUpS = 3 * 3600 + rep * 1800;
        const loops = kanbanLoops(sc);
        const { result, consumed, evalHours } = runWithEvalConsumption(sc, 2026, rep);
        // KLT-Durchsatz im Auswertungszeitraum (Stück / Füllmenge), umgerechnet auf einen Zyklus
        const kltEval = loops.reduce(
          (a, l) => a + (consumed.get(l.key) ?? Number.NaN) / l.qtyPerContainer,
          0,
        );
        const nPerCycle = (kltEval / evalHours) * (1800 / 3600);
        const formula = L / vt.speedLoadedMps + N_STOPS * 30 + 10 * 4 * nPerCycle;
        const t = kpi(result, 'tugger.tourTimeMeanMin') * 60;
        tours.push(t);
        formulas.push(formula);
        diffs.push(t - formula);
      }
      const ciT = ci95(tours);
      const ciF = ci95(formulas);
      const ciD = ci95(diffs);
      console.info(
        `[Umlauf Demo ${cards} Karten] T̄ = ${fmt(ciT, 2)} s; Formel mit gemessenem KLT-Durchsatz ` +
          `${fmt(ciF, 2)} s; Differenz ${fmt(ciD, 3)} s; Doku-Wert bei 50 Einheiten/h 3296/3 = ` +
          `${(3296 / 3).toFixed(2)} s`,
      );
      expect(contains(ciD, 0)).toBe(true);
      // Der Doku-Wert 3 296/3 s setzt 50 Einheiten/h voraus; mit Linienverlusten (Fehlteile,
      // Überzug) ist der KLT-Durchsatz kleiner und die mittlere Umlaufzeit liegt darunter.
      expect(ciT.high).toBeLessThan(3296 / 3);
    },
  );
});
