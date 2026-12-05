import { describe, expect, it } from 'vitest';
import type { Dist } from '../../src/domain/schema/dist';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { RunResult } from '../../src/sim/model/factory-model';
import {
  DET_TOL,
  c,
  ci95,
  contains,
  fmt,
  kpi,
  lineOnly,
  loadDemo,
  must,
  newModel,
  relErr,
  runModel,
} from './support/factory-reference';
import { loadDemoV1, referenceBase, withoutCalendar } from './support/logistics-reference';

/**
 * Stationsauslastung `stationUtilization` als Kennzahl des Simulationskerns (US-306, Prüflauf 19).
 *
 * Gegenstand: `FactoryModel.kpis()` liefert das ungewichtete Mittel über alle Stationen aller
 * Linien des Zeitanteils „working“ am Stationszustandstimer (zurückgesetzt bei Ende der
 * Einschwingphase). Referenzen:
 * - Konsistenz mit `RunResult.stationStates` und mit `snapshot().kpis` während des Laufs,
 *   Wertebereich [0, 1];
 * - deterministische Takt- und Ankunftsrekursionen (rel. 1e-9), unabhängig vom Modellcode;
 * - asynchrone Linie unter Unterlast: Auslastung_i = λ · E[t_i], auch mit Störungen
 *   (preempt-resume, A-07), 10 Replikationen, 95-%-KI mit t-Verteilung;
 * - Bezugszeit nach A-11 und ADR-0014: Auslastung bezogen auf die verfügbare Zeit, ohne Pausen,
 *   schichtfreie Zeit und Zeiten ohne Besetzung. Störungen bleiben im Nenner, zählen aber nicht
 *   als „arbeitet“. Ohne Kalender und Personal stimmt das mit dem Anteil an der Auswertungszeit
 *   überein.
 */

const H = 3600;

/** Zeitanteil „working“ an der gesamten Zustandszeit je Station (Rechnung des Kennzahlenbereichs bis ac14697). */
function calendarShares(r: RunResult): number[] {
  return Object.values(r.stationStates).map((st) => {
    const total = Object.values(st).reduce((a, b) => a + b, 0);
    return total > 0 ? (st['working'] ?? 0) / total : 0;
  });
}

/** Zeitanteil „working“ an der verfügbaren Zeit (A-11): ohne break, offShift, unstaffed. */
function availableShares(r: RunResult): number[] {
  const unavailable = new Set(['break', 'offShift', 'unstaffed']);
  return Object.values(r.stationStates).map((st) => {
    let avail = 0;
    for (const [k, v] of Object.entries(st)) if (!unavailable.has(k)) avail += v;
    return avail > 0 ? (st['working'] ?? 0) / avail : 0;
  });
}

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Zwei Linien: Demo v1 ohne Material (7 Stationen, Takt 72 s, t = 60 s) und L-2 (Takt 90 s, t = 45/81 s). */
function twoLines(warmUpS = 3600, runLengthS = 100 * 360): Scenario {
  const s = referenceBase();
  s.bom = [];
  const l0 = must(s.lines[0], 'Linie');
  for (const st of l0.stations) st.processTimeS = c(60);
  const l1 = structuredClone(l0);
  l1.id = 'L-2';
  l1.taktTimeS = 90;
  l1.stations = [
    { ...structuredClone(must(l0.stations[0], 'ST-010')), id: 'X-010', processTimeS: c(45) },
    { ...structuredClone(must(l0.stations[1], 'ST-020')), id: 'X-020', processTimeS: c(81) },
  ];
  s.lines.push(l1);
  s.experiment = { ...s.experiment, warmUpS, runLengthS };
  return s;
}

/** Demo v1 mit Personalmangel in der Nachtschicht (6 statt 7 Werker:innen). */
function nightShortage(): Scenario {
  const s = loadDemoV1();
  must(s.personnel, 'Personal').staffing.push({
    shiftTypeId: 'N',
    weekday: '*',
    headcount: { assembler: 6 },
  });
  return s;
}

/** Asynchrone Linie, Poisson-Ankünfte, exponentielle Bearbeitungszeiten, optional Störung an Station 2. */
function asyncUnderload(failure: boolean): Scenario {
  const ex = (m: number): Dist => ({ kind: 'exponential', mean: m });
  const s = lineOnly([60, 50, 40], 'asynchronous', {
    interArrival: ex(120),
    processTimes: [ex(60), ex(50), ex(40)],
    buffers: [5, 5],
    warmUpS: 4 * H,
    runLengthS: 40 * H,
  });
  if (failure)
    must(must(s.lines[0], 'Linie').stations[1], 'Station 2').failure = {
      mtbfS: ex(3600),
      mttrS: ex(300),
    };
  return s;
}

/**
 * Taktrekursion der synchronen Linie ohne Störungen: τ_0 = 0, an Takt k bearbeitet Station i ≤ k
 * die Einheit k − i im Intervall [τ_k, τ_k + t_i); τ_{k+1} = τ_k + max(Takt, max_{i ≤ k} t_i).
 * Ergebnis: Bearbeitungszeit je Station im Fenster [a, b).
 */
function syncWorking(times: readonly number[], takt: number, a: number, b: number): number[] {
  const out = times.map(() => 0);
  let tau = 0;
  for (let k = 0; tau < b; k++) {
    let cycle = takt;
    times.forEach((t, i) => {
      if (i > k) return;
      out[i] = (out[i] ?? 0) + Math.max(0, Math.min(tau + t, b) - Math.max(tau, a));
      cycle = Math.max(cycle, t);
    });
    tau += cycle;
  }
  return out;
}

describe('Konsistenz mit stationStates, Wertebereich und Bezugsdauer', () => {
  const cases: { name: string; s: () => Scenario; seed: number; reps: number[] }[] = [
    { name: 'Demo v0', s: () => structuredClone(loadDemo()), seed: 1, reps: [0, 1, 2] },
    { name: 'Demo v1 (Kalender, Störungen, Personal)', s: loadDemoV1, seed: 2026, reps: [0, 1] },
    {
      name: 'Demo v1 ohne Kalender',
      s: () => withoutCalendar(loadDemoV1()),
      seed: 2026,
      reps: [0],
    },
    { name: 'zwei Linien', s: () => twoLines(), seed: 3, reps: [0] },
    { name: 'Personalmangel Nachtschicht', s: nightShortage, seed: 2026, reps: [0] },
    { name: 'asynchron mit Störung', s: () => asyncUnderload(true), seed: 11, reps: [0] },
  ];

  it.each(cases)(
    '$name: Kennzahl = Mittel der Zustandsanteile aus stationStates, in [0, 1]',
    ({ s, seed, reps }) => {
      for (const rep of reps) {
        const sc = s();
        const r = runModel(sc, seed, rep);
        const shares = availableShares(r);
        const nStations = sc.lines.reduce((a, l) => a + l.stations.length, 0);
        expect(shares.length).toBe(nStations);
        expect(relErr(kpi(r, 'stationUtilization'), mean(shares))).toBeLessThanOrEqual(DET_TOL);
        for (const x of shares) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1);
        }
        // Der Zustandstimer deckt genau den Auswertungszeitraum ab
        for (const st of Object.values(r.stationStates)) {
          const total = Object.values(st).reduce((a, b) => a + b, 0);
          expect(relErr(total, sc.experiment.runLengthS)).toBeLessThanOrEqual(DET_TOL);
        }
        console.info(
          `[P19 Konsistenz] r = ${String(rep)}: Kennzahl ${kpi(r, 'stationUtilization').toFixed(6)}, ` +
            `Bezug verfügbare Zeit (A-11) ${mean(shares).toFixed(6)}, ` +
            `Bezug Auswertungszeit ${mean(calendarShares(r)).toFixed(6)}`,
        );
      }
    },
  );

  it('Snapshot während des Laufs = kpis() = results(); Zwischenabfragen rückwirkungsfrei', () => {
    const sc = loadDemoV1();
    const W = sc.experiment.warmUpS;
    const R = sc.experiment.runLengthS;
    const m = newModel(sc, 2026, 0);
    const stops = [W / 2, W, W + 1, W + R / 3, W + R / 2 + 0.5, W + R - 1];
    for (const t of stops) {
      m.advance(t);
      const now = m.sim.now;
      const snap = kpi(m.snapshot(), 'stationUtilization');
      const res = m.results();
      expect(snap).toBe(kpi(res, 'stationUtilization'));
      expect(snap).toBe(kpi({ kpis: m.kpis() }, 'stationUtilization'));
      expect(Math.abs(snap - mean(availableShares(res)))).toBeLessThanOrEqual(DET_TOL * snap);
      expect(snap).toBeGreaterThanOrEqual(0);
      expect(snap).toBeLessThanOrEqual(1);
      // vor W seit Laufbeginn, ab W seit Ende der Einschwingphase
      const ref = now < W ? now : now - W;
      for (const st of Object.values(res.stationStates)) {
        const total = Object.values(st).reduce((a, b) => a + b, 0);
        expect(Math.abs(total - ref)).toBeLessThanOrEqual(DET_TOL * Math.max(1, ref));
      }
      // Genau bei W ist die Bezugsdauer 0: Kennzahl 0 (Konvention wie vehicleUtilization)
      if (now === W) expect(snap).toBe(0);
    }
    const end = m.run();
    const plain = newModel(sc, 2026, 0).run();
    expect(end.eventLogHash).toBe(plain.eventLogHash);
    expect(end.eventCount).toBe(plain.eventCount);
    expect(end.kpis).toEqual(plain.kpis);
  });

  it('Reproduzierbarkeit: gleicher Seed bitgleich, andere Replikation anderer Lauf', () => {
    const a = runModel(loadDemoV1(), 2026, 0);
    const b = runModel(loadDemoV1(), 2026, 0);
    const d = runModel(loadDemoV1(), 2026, 1);
    expect(b.eventLogHash).toBe(a.eventLogHash);
    expect(kpi(b, 'stationUtilization')).toBe(kpi(a, 'stationUtilization'));
    expect(d.eventLogHash).not.toBe(a.eventLogHash);
  });
});

describe('Analytische Referenzfälle (deterministisch, rel. 1e-9)', () => {
  it.each([
    { times: [60, 70, 65], W: 3600, R: 36_000 },
    { times: [60, 70, 65, 72, 50], W: 1000.5, R: 20_017.3 },
    { times: [60, 80, 65], W: 0, R: 7_777.7 },
    { times: [90, 60, 85, 72.5], W: 2_345.6, R: 30_000 },
  ])('synchron, t = $times, Fenster [$W; $W + $R): Taktrekursion', ({ times, W, R }) => {
    const s = lineOnly(times, 'synchronous', { warmUpS: W, runLengthS: R });
    const T = must(s.lines[0], 'Linie').taktTimeS;
    const work = syncWorking(times, T, W, W + R);
    const r = runModel(s);
    const ids = must(s.lines[0], 'Linie').stations.map((st) => st.id);
    ids.forEach((id, i) => {
      expect(
        relErr(r.stationStates[id]?.['working'] ?? 0, work[i] ?? Number.NaN),
      ).toBeLessThanOrEqual(DET_TOL);
    });
    expect(relErr(kpi(r, 'stationUtilization'), mean(work) / R)).toBeLessThanOrEqual(DET_TOL);
  });

  it('asynchron, Unterlast, Ankunftsabstand 100 s: Auslastung_i = t_i / a', () => {
    const times = [60, 45, 80];
    const s = lineOnly(times, 'asynchronous', {
      interArrival: c(100),
      warmUpS: 2_000,
      runLengthS: 500 * 100,
    });
    const r = runModel(s);
    const exp = mean(times.map((t) => t / 100));
    expect(relErr(kpi(r, 'stationUtilization'), exp)).toBeLessThanOrEqual(DET_TOL);
  });

  it('asynchron mit Störung (MTBF 617,3 s, MTTR 120 s) an Station 3: Arbeitsanteil bleibt t/a', () => {
    // Jede Einheit ist samt Reparatur innerhalb ihres Ankunftsabstands [n·300, (n+1)·300] fertig.
    const s = lineOnly([60, 60, 60], 'asynchronous', {
      interArrival: c(300),
      warmUpS: 3_000,
      runLengthS: 200 * 300,
    });
    must(must(s.lines[0], 'Linie').stations[2], 'Station 3').failure = {
      mtbfS: c(617.3),
      mttrS: c(120),
    };
    const r = runModel(s);
    const id = must(must(s.lines[0], 'Linie').stations[2], 'Station 3').id;
    expect(r.stationStates[id]?.['down'] ?? 0).toBeGreaterThan(0);
    expect(relErr(kpi(r, 'stationUtilization'), 0.2)).toBeLessThanOrEqual(DET_TOL);
  });

  it('zwei Linien: ungewichtetes Mittel über alle 9 Stationen', () => {
    const s = twoLines(3_600, 100 * 360);
    const r = runModel(s);
    const exp = (7 * (60 / 72) + 45 / 90 + 81 / 90) / 9;
    expect(relErr(kpi(r, 'stationUtilization'), exp)).toBeLessThanOrEqual(DET_TOL);
    expect(relErr(kpi(r, 'throughputPerH'), H / 72)).toBeLessThanOrEqual(DET_TOL);
    expect(relErr(kpi(r, 'L-2.throughputPerH'), H / 90)).toBeLessThanOrEqual(DET_TOL);
  });
});

describe('Asynchrone Linie unter Unterlast: Auslastung = λ · E[t_i] (10 Replikationen)', () => {
  it.each([{ failure: false }, { failure: true }])(
    'Störung an Station 2: $failure',
    ({ failure }) => {
      const lambda = 1 / 120;
      const exp = mean([60, 50, 40].map((t) => lambda * t));
      const values: number[] = [];
      for (let rep = 0; rep < 10; rep++)
        values.push(kpi(runModel(asyncUnderload(failure), 2026, rep), 'stationUtilization'));
      const ci = ci95(values);
      console.info(
        `[P19 λ·E[t]] Störung ${String(failure)}: erwartet ${exp.toFixed(4)}, KI ${fmt(ci)}`,
      );
      expect(contains(ci, exp)).toBe(true);
    },
  );
});

describe('Bezugszeit nach A-11 und ADR-0014: verfügbare Zeit ohne Pausen, schichtfreie Zeit, ohne Besetzung', () => {
  /** Demo-Kalender; Start am Wochentag `weekday` um 06:00. */
  function withCalendar(weekday: number, R: number): Scenario {
    const s = referenceBase();
    s.bom = [];
    for (const st of must(s.lines[0], 'Linie').stations) st.processTimeS = c(60);
    const cal = structuredClone(must(loadDemoV1().calendar, 'Kalender'));
    cal.startWeekday = weekday;
    s.calendar = cal;
    s.experiment = { ...s.experiment, warmUpS: 0, runLengthS: R };
    return s;
  }

  it.each([
    { name: 'Frühschicht Mo (2 Pausen)', weekday: 1, R: 8 * H, operating: 27_000 },
    { name: 'Fr bis Mo 06:00 (Wochenende)', weekday: 5, R: 3 * 86_400, operating: 81_000 },
  ])('$name: Auslastung = Bearbeitungszeit / Betriebszeit', ({ weekday, R, operating }) => {
    const s = withCalendar(weekday, R);
    const line = must(s.lines[0], 'Linie');
    const times = line.stations.map(() => 60);
    // Takt und Bearbeitung laufen in Betriebszeit (ADR-0014): Rekursion über [0, Betriebszeit)
    const work = syncWorking(times, line.taktTimeS, 0, operating);
    const r = runModel(s);
    line.stations.forEach((st, i) => {
      expect(
        relErr(r.stationStates[st.id]?.['working'] ?? 0, work[i] ?? Number.NaN),
      ).toBeLessThanOrEqual(DET_TOL);
    });
    const expA11 = mean(work) / operating;
    const calendar = mean(work) / R;
    console.info(
      `[P19 A-11] ${String(weekday)}: erwartet ${expA11.toFixed(6)}, Kalenderbezug ${calendar.toFixed(6)}, ` +
        `Kennzahl ${kpi(r, 'stationUtilization').toFixed(6)}`,
    );
    expect(relErr(kpi(r, 'stationUtilization'), expA11)).toBeLessThanOrEqual(DET_TOL);
  });
});
