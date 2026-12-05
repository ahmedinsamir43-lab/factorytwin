import { describe, expect, it } from 'vitest';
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
  gltMinimal,
  loadDemoV1,
  referenceBase,
  withoutCalendar,
} from './support/logistics-reference';

/**
 * Störungen (US-205), Schichtmodell und Personal (US-206, US-211), Prüflauf 7.
 *
 * Deterministische Referenzfälle (rel. 1e-9): Linie ohne Material (keine Stückliste), konstante
 * Bearbeitungszeit 60 s, Takt 72 s; Störungen mit konstanter Zeit bis zum Ausfall (Betriebszeit)
 * und Reparaturzeit. Die Erwartung kommt aus einer unabhängigen Taktrekursion.
 * Stochastische Fälle: 10 Replikationen, Einschwingphase verworfen, 95-%-KI mit t-Verteilung.
 */

const DAY = 86_400;

function lineCase(
  opts: { failure?: { mtbf: number; mttr: number }; warmUpS?: number; runLengthS?: number } = {},
): Scenario {
  const s = referenceBase();
  s.bom = [];
  const line = must(s.lines[0], 'Linie');
  for (const st of line.stations) st.processTimeS = c(60);
  if (opts.failure) {
    must(line.stations[2], 'ST-030').failure = {
      mtbfS: c(opts.failure.mtbf),
      mttrS: c(opts.failure.mttr),
    };
  }
  s.experiment = {
    ...s.experiment,
    warmUpS: opts.warmUpS ?? 0,
    runLengthS: opts.runLengthS ?? 8 * 3600,
  };
  return s;
}

/**
 * Taktrekursion der synchronen Linie mit genau einer störbaren Station (Index k): Die Ausfalluhr
 * zählt nur Bearbeitungszeit; Ausfall m bei kumulierter Bearbeitungszeit m · MTBF; preempt-resume.
 */
function recurrence(
  T: number,
  p: number,
  k: number,
  mtbf: number,
  mttr: number,
  W: number,
  R: number,
) {
  const E = W + R;
  const clip = (a: number, b: number) => Math.max(0, Math.min(b, E) - Math.max(a, W));
  let tau = 0;
  let j = 0;
  let m = 1;
  const r = { stops: 0, stopS: 0, downS: 0, finished: 0, ongoingS: 0 };
  while (tau < E) {
    if (j >= 7 && tau >= W) r.finished++;
    let done = tau + p;
    if (j >= k) {
      const op = (j - k) * p;
      const f = m * mtbf;
      if (f > op && f < op + p) {
        const at = tau + (f - op);
        r.downS += clip(at, at + mttr);
        done += mttr;
        m++;
      }
    }
    const next = Math.max(tau + T, done);
    if (next > tau + T) {
      if (next < E && next > W) {
        r.stops++;
        r.stopS += next - Math.max(tau + T, W);
      } else if (next >= E && tau + T < E) r.ongoingS += E - Math.max(tau + T, W);
    }
    tau = next;
    j++;
  }
  return r;
}

describe('Störungen: preempt-resume und Stillstandsursache (deterministisch)', () => {
  it.each([
    { W: 0, R: 8 * 3600 },
    { W: 2000, R: 6 * 3600 },
    { W: 5093, R: 5 * 3600 + 17 },
  ])('Station ST-030, MTBF 617,3 s, MTTR 120 s, Fenster [$W; $W + $R)', ({ W, R }) => {
    const mtbf = 617.3;
    const mttr = 120;
    const s = lineCase({ failure: { mtbf, mttr }, warmUpS: W, runLengthS: R });
    const T = must(s.lines[0], 'Linie').taktTimeS;
    const exp = recurrence(T, 60, 2, mtbf, mttr, W, R);
    const r = newModel(s).run();
    expect(exp.stops).toBeGreaterThan(5);
    expect(kpi(r, 'stopsFailure')).toBe(exp.stops);
    expect(relErr(kpi(r, 'stopFailureMin') * 60, exp.stopS)).toBeLessThan(DET_TOL);
    expect(kpi(r, 'stopMissingPartMin')).toBe(0);
    expect(relErr(kpi(r, 'stopOngoingMin') * 60, exp.ongoingS)).toBeLessThan(DET_TOL);
    expect(relErr(must(r.stationStates['ST-030'], 'ST-030')['down'] ?? 0, exp.downS)).toBeLessThan(
      DET_TOL,
    );
    expect(relErr(kpi(r, 'throughputPerH'), exp.finished / (R / 3600))).toBeLessThan(DET_TOL);
  });

  it('Stapler: Störung verlängert die Aufträge genau um die Reparaturzeit, ohne Arbeit zu verlieren', () => {
    const base = gltMinimal();
    const failing = gltMinimal();
    const vt = must(
      failing.catalog.vehicleTypes.find((t) => t.kind === 'forklift'),
      'Staplertyp',
    );
    vt.failure = { mtbfS: c(1000.3), mttrS: c(100) };
    const a = must(newModel(base).run().tuggerStates['STA-1'], 'STA-1');
    const b = must(newModel(failing).run().tuggerStates['STA-1'], 'STA-1');
    const op = (x: Record<string, number>) =>
      (x['travelLoaded'] ?? 0) + (x['travelEmpty'] ?? 0) + (x['handling'] ?? 0);
    const n = Math.floor(op(a) / 1000.3);
    expect(n).toBeGreaterThan(3);
    for (const k of ['travelLoaded', 'travelEmpty', 'handling'])
      expect(relErr(b[k] ?? 0, a[k] ?? 0)).toBeLessThan(DET_TOL);
    expect(relErr(b['down'] ?? 0, n * 100)).toBeLessThan(DET_TOL);
  });
});

describe('Technische Verfügbarkeit im Modell ≈ MTBF / (MTBF + MTTR) in Betriebszeit', () => {
  const avail = (
    states: Record<string, Record<string, number>>,
    ids: readonly string[],
    op: readonly string[],
  ) => {
    let up = 0;
    let down = 0;
    for (const id of ids) {
      const st = must(states[id], id);
      for (const k of op) up += st[k] ?? 0;
      down += st['down'] ?? 0;
    }
    return up / (up + down);
  };

  it.each([
    { name: 'Dauerbetrieb', calendar: false },
    { name: 'mit Schichtkalender und Pausen', calendar: true },
  ])('Stationen, $name (Demo v1, 10 × 5 Tage)', ({ calendar }) => {
    const s = structuredClone(loadDemoV1());
    if (!calendar) withoutCalendar(s);
    s.experiment = { ...s.experiment, runLengthS: 5 * DAY };
    const line = must(s.lines[0], 'Linie');
    const f = must(must(line.stations[0], 'Station').failure, 'Störung');
    const expected = 14_400 / (14_400 + 180);
    expect([f.mtbfS, f.mttrS]).toEqual([
      { kind: 'exponential', mean: 14_400 },
      { kind: 'exponential', mean: 180 },
    ]);
    const ids = line.stations.map((x) => x.id);
    const a: number[] = [];
    for (let rep = 0; rep < 10; rep++)
      a.push(avail(newModel(s, 2026, rep).run().stationStates, ids, ['working']));
    const ci = ci95(a);
    console.info(`[Verfügbarkeit Station] erwartet ${expected.toFixed(5)}, KI ${fmt(ci, 5)}`);
    expect(contains(ci, expected)).toBe(true);
  });

  it('Fahrzeuge mit Schichtkalender (MTBF 4 h, MTTR 30 min, 10 × 5 Tage)', () => {
    const s = structuredClone(loadDemoV1());
    for (const vt of s.catalog.vehicleTypes)
      vt.failure = {
        mtbfS: { kind: 'exponential', mean: 14_400 },
        mttrS: { kind: 'exponential', mean: 1800 },
      };
    s.experiment = { ...s.experiment, runLengthS: 5 * DAY };
    const ids = s.fleet.map((v) => v.id);
    const a: number[] = [];
    for (let rep = 0; rep < 10; rep++)
      a.push(
        avail(newModel(s, 2026, rep).run().tuggerStates, ids, [
          'travelLoaded',
          'travelEmpty',
          'handling',
        ]),
      );
    const ci = ci95(a);
    const expected = 14_400 / (14_400 + 1800);
    console.info(`[Verfügbarkeit Fahrzeug] erwartet ${expected.toFixed(5)}, KI ${fmt(ci, 5)}`);
    expect(contains(ci, expected)).toBe(true);
  });
});

/** Demo-Kalender auf einen Lauf übertragen; Start am Wochentag `weekday` um 06:00. */
function withDemoCalendar(s: Scenario, weekday: number, allDays = false): Scenario {
  const demo = loadDemoV1();
  const cal = structuredClone(must(demo.calendar, 'Kalender'));
  cal.startWeekday = weekday;
  if (allDays)
    cal.weekPlan = [1, 2, 3, 4, 5, 6, 7].map((d) => ({
      weekday: d,
      shiftTypeIds: ['F', 'S', 'N'],
    }));
  s.calendar = cal;
  return s;
}

describe('Pausen und schichtfreie Zeit (deterministisch)', () => {
  it.each([
    { name: 'Frühschicht Mo (2 Pausen)', weekday: 1, R: 8 * 3600, operating: 27_000, offShift: 0 },
    {
      name: 'Fr bis Mo 06:00 (3 Schichten, Wochenende)',
      weekday: 5,
      R: 3 * DAY,
      operating: 81_000,
      offShift: 2 * DAY,
    },
  ])('$name: Pause = angehaltene Zeit, kein Stillstand', ({ weekday, R, operating, offShift }) => {
    const cal = withDemoCalendar(lineCase({ runLengthS: R }), weekday);
    const cont = lineCase({ runLengthS: operating });
    const rc = newModel(cal).run();
    const rk = newModel(cont).run();
    // fertige Einheiten: Kalender über R, Dauerbetrieb über die Betriebszeit
    const finCal = (kpi(rc, 'throughputPerH') * R) / 3600;
    const finCont = (kpi(rk, 'throughputPerH') * operating) / 3600;
    expect(Math.round(finCal)).toBe(Math.round(finCont));
    expect(relErr(kpi(rc, 'operatingH'), operating / 3600)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(rc, 'throughputPerOperatingH'), kpi(rk, 'throughputPerH'))).toBeLessThan(
      DET_TOL,
    );
    expect(kpi(rc, 'stopShare')).toBe(0);
    for (const st of must(cal.lines[0], 'Linie').stations) {
      const x = must(rc.stationStates[st.id], st.id);
      expect(relErr(x['break'] ?? 0, R - offShift - operating)).toBeLessThan(DET_TOL);
      expect(relErr(x['offShift'] ?? 0, offShift)).toBeLessThan(DET_TOL);
    }
  });
});

describe('Ausbringung je Betriebsstunde mit Pausen wie im Dauerbetrieb (Demo v1, 10 Rep.)', () => {
  it('Differenz Kalender − Dauerbetrieb: 95-%-KI enthält 0', () => {
    // Dauerbetrieb: nur der Kalender entfällt, Personal bleibt (Regel '*' gilt dauerhaft);
    // gemeinsame Zufallszahlen (gleicher Seed je Replikation).
    const cal = loadDemoV1();
    const cont = structuredClone(loadDemoV1());
    delete cont.calendar;
    const d: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const a = kpi(newModel(cal, 2026, rep).run(), 'throughputPerOperatingH');
      const b = kpi(newModel(cont, 2026, rep).run(), 'throughputPerH');
      d.push(a - b);
    }
    const ci = ci95(d);
    console.info(`[Pausen] Differenz Ausbringung je Betriebsstunde ${fmt(ci, 3)} /h`);
    expect(contains(ci, 0)).toBe(true);
  });
});

/** Unabhängige Kalenderrechnung: bezahlte Sekunden und Zuschlag je Schicht im Fenster. */
function paidShifts(s: Scenario, W: number, R: number) {
  const cal = must(s.calendar, 'Kalender');
  const clock = (x: string) => {
    const [h, m] = x.split(':').map(Number);
    return (h ?? 0) * 3600 + (m ?? 0) * 60;
  };
  const offset = (cal.startWeekday - 1) * DAY + clock(cal.startTime ?? '00:00');
  const ov = (a0: number, a1: number, b0: number, b1: number) =>
    Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  const sur = must(s.economics, 'Zuschläge').shiftSurcharges;
  const out: { type: string; paidS: number; surcharge: number }[] = [];
  for (let day = 0; day * DAY < offset + W + R + DAY; day++) {
    const wd = (day % 7) + 1;
    for (const p of cal.weekPlan.filter((x) => x.weekday === wd))
      for (const id of p.shiftTypeIds) {
        const t = must(
          cal.shiftTypes.find((x) => x.id === id),
          id,
        );
        const a = day * DAY + clock(t.start);
        const e =
          clock(t.end) > clock(t.start) ? day * DAY + clock(t.end) : (day + 1) * DAY + clock(t.end);
        let paid = ov(a - offset, e - offset, W, W + R);
        for (const b of t.breaks) {
          let bs = day * DAY + clock(b.start);
          if (bs < a) bs += DAY;
          paid -= ov(bs - offset, bs + b.durationS - offset, W, W + R);
        }
        let night = 0;
        for (let d = day - 1; d <= day + 1; d++)
          night += ov(a, e, d * DAY + 23 * 3600, d * DAY + 30 * 3600);
        const pct =
          (night > 2 * 3600 ? sur.nightPct : 0) +
          (wd === 6 ? sur.saturdayPct : 0) +
          (wd === 7 ? sur.sundayPct : 0);
        if (paid > 0) out.push({ type: id, paidS: paid, surcharge: pct / 100 });
      }
  }
  return out;
}

describe('Personal: bezahlte Stunden, Kosten und Auslastung', () => {
  it('bezahlte Stunden = Kopfzahl × Betriebszeit, Kosten mit Zuschlägen exakt (7 Tage, Mo bis So)', () => {
    const s = withDemoCalendar(lineCase({ warmUpS: 3 * 3600, runLengthS: 7 * DAY }), 1, true);
    const demo = loadDemoV1();
    s.personnel = structuredClone(must(demo.personnel, 'Personal'));
    s.personnel.staffing.push({ shiftTypeId: 'N', weekday: '*', headcount: { forkliftDriver: 4 } });
    s.economics = structuredClone(must(demo.economics, 'Zuschläge'));
    const base = must(
      s.personnel.staffing.find((x) => x.shiftTypeId === '*'),
      'Grundregel',
    ).headcount;
    const heads = (role: keyof typeof base, type: string) =>
      role === 'forkliftDriver' && type === 'N' ? 4 : (base[role] ?? 0);
    const shifts = paidShifts(s, s.experiment.warmUpS, s.experiment.runLengthS);
    const r = newModel(s).run();
    let paidAll = 0;
    let cost = 0;
    for (const role of s.personnel.roles) {
      const id = role.id;
      const paid = shifts.reduce((a, x) => a + heads(id, x.type) * x.paidS, 0);
      paidAll += paid;
      cost += shifts.reduce(
        (a, x) => a + ((heads(id, x.type) * x.paidS) / 3600) * role.costEurPerH * (1 + x.surcharge),
        0,
      );
      expect(relErr(kpi(r, `personnel.${id}.paidH`), paid / 3600)).toBeLessThan(DET_TOL);
    }
    expect(relErr(kpi(r, 'personnel.paidH'), paidAll / 3600)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'personnel.costEur'), cost)).toBeLessThan(DET_TOL);
    expect(shifts.some((x) => x.surcharge >= 0.75)).toBe(true);
  });

  it('Demo v1: Auslastung je Rolle in [0; 1]; Staplerfahrer:innen = belegte Staplerzeit / bezahlte Zeit', () => {
    const s = loadDemoV1();
    const forklifts = s.fleet.filter((v) => v.typeId === 'VT-STA').map((v) => v.id);
    for (let rep = 0; rep < 3; rep++) {
      const r = newModel(s, 2026, rep).run();
      for (const [k, v] of Object.entries(r.kpis))
        if (/^personnel\.[a-zA-Z]+\.utilization$/.test(k)) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      let busy = 0;
      for (const id of forklifts)
        for (const [st, t] of Object.entries(must(r.tuggerStates[id], id)))
          if (!['idle', 'break', 'offShift', 'unstaffed'].includes(st)) busy += t;
      const paid = kpi(r, 'personnel.forkliftDriver.paidH') * 3600;
      expect(relErr(kpi(r, 'personnel.forkliftDriver.utilization') * paid, busy)).toBeLessThan(
        1e-9,
      );
    }
  });
});
