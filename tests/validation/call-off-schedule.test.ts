import { describe, expect, it } from 'vitest';
import { compileCalendar } from '../../src/domain/calendar/calendar';
import {
  scenarioSchema,
  type CallOffSchedule,
  type Disruption,
  type Scenario,
} from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import { ci95, contains, fmt, kpi, must, newModel, runModel } from './support/factory-reference';
import {
  inboundPipeline,
  internals,
  loadDemoV1,
  type LogisticsView,
} from './support/logistics-reference';

/**
 * Lieferabruf je Sachnummer (US-405, ADR-0019, A-80), Prüflauf 23; Übertrag aus schichtfreier Zeit
 * und Kennzahlen zum Lieferabruf (H-40, H-41) seit Prüflauf 24.
 *
 * Unabhängige Referenz je LKW-Ankunft, aus Szenario und Kalender hergeleitet:
 * - Wiederholung k = eigene Zählung der Ankünfte je Zeitfenster (auch außerhalb der Schichten);
 *   geplante Zeit t_plan = startS + (k − 1) · periodS, unabhängig von `delayS` und `supplierDelay`.
 * - Abrufende je Sachnummer u(p) = max t_plan über alle Abrufzeilen von p (alle Zeitfenster).
 *   p ist bei der Ankunft aktiv, wenn t_plan ≤ u(p).
 * - Außerhalb der Schichten (Kalender, halboffen [Beginn, Ende)) fährt der LKW nicht (A-44). Die
 *   Abrufzeilen dieser Wiederholung mit LE > 0 gehen in den Übertrag des Zeitfensters (H-40);
 *   mehrere Überträge kumulieren.
 * - Sonst Ladung je Sachnummer (in Ladungsträgern): aktive p nur die Abrufzeilen dieser
 *   Wiederholung, übrige p die Basisladung (fest bzw. nach A-31 aus dem Abrufkonto vor der Ankunft:
 *   ⌈Konto / LT je LE⌉ LE bei Konto > 0). Der LKW fährt nicht an, wenn diese Ladung leer ist, die
 *   Basisladung aber nicht. Hinzu kommt der Übertrag des Zeitfensters, unabhängig davon, ob die
 *   Sachnummer noch aktiv ist; danach ist der Übertrag leer. Eine Wiederholung mit Übertrag fährt an.
 * - Kennzahlen ab dem Einschwingende W (H-41): `inbound.trucksCancelledCallOff` = Wiederholungen in
 *   der Schicht ohne Fahrt; `inbound.callOffCarriedUnits` = LE der Abrufzeilen, die außerhalb der
 *   Schicht in den Übertrag gehen (gezählt beim Ausfall, auch wenn sie im Lauf nicht mehr kommen).
 * - Erhaltung der Abrufmengen: Σ Abrufzeilen der eingetroffenen Wiederholungen = direkt angeliefert
 *   + mit Übertrag angeliefert + Übertrag am Laufende (gegen den Übertrag im Modell geprüft).
 * - Lagerbilanz je Sachnummer: X = Lagerbestand + WE-Pipeline + Abrufkonto. X ändert sich nur bei
 *   einer Ankunft, und zwar um (angeliefert − Basisladung beim Abruf nach Verbrauch) bzw. um
 *   (angeliefert) bei fester Ladung. Beim Abruf nach Verbrauch liegt das Konto einer aktiven
 *   Sachnummer nach der Ankunft in (−LT je LE, 0]: Ihr Verbrauch im Abrufzeitraum wird nicht noch
 *   einmal bestellt.
 */

const H = 3600;
const D = 86_400;
type Line = CallOffSchedule['lines'][number];
type Logistics = LogisticsView & {
  readonly trucksSkipped: number;
  readonly callOffCarry: ReadonlyMap<
    number,
    readonly { partNo: string; units: number; containersPerUnit: number }[]
  >;
};

const line = (
  windowId: string,
  occurrence: number,
  partNo: string,
  units: number,
  containersPerUnit = 1,
): Line => ({ windowId, occurrence, partNo, units, containersPerUnit });

/**
 * Abruf A (Montag bis Dienstag):
 * - 81-3001 in mehreren Fenstern, letzte Zeile mit 0 LE am Dienstag (LKW-02, Wdh. 2, 08:30):
 *   u = 95 400 s.
 * - 81-6102 aus LKW-00 (führt die Sachnummer in der Basisladung nicht) und mit 0 LE in LKW-07:
 *   u = 27 000 s; LKW-03 (12 600 s) liefert sie nicht, LKW-11 (41 400 s) wieder fest.
 * - 07-0812 (8 LT je LE) nur in LKW-19: u = 70 200 s.
 */
const LINES_A: Line[] = [
  line('LKW-02', 1, '81-3001', 4),
  line('LKW-05', 1, '81-3001', 3),
  line('LKW-10', 1, '81-3001', 6),
  line('LKW-02', 2, '81-3001', 0),
  line('LKW-00', 1, '81-6102', 2, 24),
  line('LKW-07', 1, '81-6102', 0, 24),
  line('LKW-19', 1, '07-0812', 3, 8),
];
/** Verzug einer Wiederholung mit Abrufzeile und einer, die nach u(81-3001) eintrifft. */
const DELAYS_A: Disruption[] = [
  { kind: 'supplierDelay', inboundWindowId: 'LKW-05', occurrence: 1, extraDelayS: 1.5 * H },
  { kind: 'supplierDelay', inboundWindowId: 'LKW-01', occurrence: 2, extraDelayS: 3 * H },
];

interface Variant {
  readonly callOff: 'fixed' | 'consumption';
  readonly lines: readonly Line[];
  readonly delays?: readonly Disruption[];
  readonly days: number;
  /** Ladung je Fenster auf diese Sachnummern beschränken. */
  readonly parts?: readonly string[];
  /** `delayS` entfernen (Ankunft genau zur geplanten Zeit plus Verzug). */
  readonly exact?: boolean;
  /** Einschwingphase; das Laufende bleibt bei `days` Tagen. */
  readonly warmUpS?: number;
}

function scenario(v: Variant): Scenario {
  const d = loadDemoV1();
  const inbound = must(d.inbound, 'inbound');
  const windows = inbound.windows.map((w) => {
    const base = { ...w };
    if (v.exact) delete base.delayS;
    const keep = v.parts;
    return keep ? { ...base, load: w.load.filter((l) => keep.includes(l.partNo)) } : base;
  });
  return scenarioSchema.parse({
    ...d,
    inbound: {
      ...inbound,
      windows,
      callOff: v.callOff,
      callOffSchedule: { source: 'Prüflauf 23', referenceMonday: '2026-12-07', lines: v.lines },
    },
    disruptions: [...(d.disruptions ?? []), ...(v.delays ?? [])],
    experiment: {
      ...d.experiment,
      warmUpS: v.warmUpS ?? 0,
      runLengthS: v.days * D - (v.warmUpS ?? 0),
    },
  });
}

interface Arrival {
  readonly t: number;
  readonly offShift: boolean;
  readonly created: boolean;
  /** angelieferte Ladungsträger je Sachnummer (ohne Nullen) */
  readonly load: ReadonlyMap<string, number>;
}

interface Observation {
  readonly arrivals: Map<string, Arrival>;
  arrived: number;
  suppressed: number;
  offShift: number;
  /** Ladungsträger aus Abrufzeilen eingetroffener Wiederholungen (LE > 0) */
  linesTotal: number;
  /** davon mit der eigenen Wiederholung angeliefert */
  linesDelivered: number;
  /** davon außerhalb der Schicht in den Übertrag gegangen (H-40) */
  linesCarried: number;
  /** mit einer späteren Wiederholung angelieferter Übertrag */
  carryDelivered: number;
  /** Übertrag je Zeitfenster-Index und Sachnummer (Ladungsträger) */
  readonly carry: Map<number, Map<string, number>>;
  /** Referenz der Kennzahlen ab dem Einschwingende (H-41) */
  cancelledAfterW: number;
  carriedLEAfterW: number;
  offShiftAfterW: number;
  checks: number;
}

const nonZero = (m: ReadonlyMap<string, number>) =>
  new Map([...m].filter(([, n]) => n !== 0).sort((a, b) => a[0].localeCompare(b[0])));

/** Beobachtet jede Ankunft und vergleicht sie mit der Referenz (wirft bei Abweichung). */
function observe(m: FactoryModel, s: Scenario): Observation {
  const v = internals(m);
  const lg = v.logistics as Logistics;
  const inbound = must(s.inbound, 'inbound');
  const windows = inbound.windows;
  const lines = inbound.callOffSchedule?.lines ?? [];
  const consumption = inbound.callOff === 'consumption';
  const planned = (wi: number, k: number) => {
    const w = must(windows[wi], 'Fenster');
    return w.startS + (k - 1) * w.periodS;
  };
  const until = new Map<string, number>();
  for (const l of lines) {
    const wi = windows.findIndex((w) => w.id === l.windowId);
    until.set(l.partNo, Math.max(until.get(l.partNo) ?? -Infinity, planned(wi, l.occurrence)));
  }
  const shifts = compileCalendar(must(s.calendar, 'Kalender'), m.endTime + D);
  const onShift = (t: number) => shifts.some((x) => t >= x.startS && t < x.endS);
  const sto = must(lg.storages.get('STO-1'), 'STO-1');
  const parts = [...sto.perLE.keys()];
  // Abruf nach Verbrauch umfasst die Sachnummern aus der Ladung der Zeitfenster des Lagers (A-31)
  const ordered = new Map<string, number>();
  for (const w of windows)
    if (w.storageId === 'STO-1')
      for (const l of w.load)
        if (!ordered.has(l.partNo)) ordered.set(l.partNo, l.containersPerUnit);
  const account = (p: string) => lg.consumedSinceCallOff.get(`STO-1/${p}`) ?? 0;
  const balance = () => {
    const pipe = inboundPipeline(v);
    return new Map(
      parts.map((p) => [
        p,
        must(v.slots.get(`STO-1/${p}`), p).fullLT + (pipe.get(p) ?? 0) + account(p),
      ]),
    );
  };
  let expectedX = balance();
  const count = windows.map(() => 0);
  const obs: Observation = {
    arrivals: new Map(),
    arrived: 0,
    suppressed: 0,
    offShift: 0,
    linesTotal: 0,
    linesDelivered: 0,
    linesCarried: 0,
    carryDelivered: 0,
    carry: new Map(),
    cancelledAfterW: 0,
    carriedLEAfterW: 0,
    offShiftAfterW: 0,
    checks: 0,
  };
  const warmUp = s.experiment.warmUpS;
  const fail = (msg: string) => {
    throw new Error(`${msg} (t = ${String(m.sim.now)})`);
  };
  const orig = lg.onTruckArrival;
  lg.onTruckArrival = (wi: number) => {
    const w = must(windows[wi], 'Fenster');
    count[wi] = (count[wi] ?? 0) + 1;
    const k = count[wi] ?? 0;
    const tag = `${w.id}#${String(k)}`;
    const t = m.sim.now;
    const tPlan = planned(wi, k);
    const active = (p: string) => tPlan <= (until.get(p) ?? -Infinity);
    const myLines = lines.filter((l) => l.windowId === w.id && l.occurrence === k);
    // Lagerbilanz zwischen zwei Ankünften unverändert
    const xBefore = balance();
    for (const p of parts)
      if (xBefore.get(p) !== expectedX.get(p))
        fail(`${tag}: Lagerbilanz ${p} zwischen Ankünften verändert`);
    const accBefore = new Map(parts.map((p) => [p, account(p)]));
    const base = new Map<string, number>(); // Ladungsträger je Sachnummer
    if (consumption)
      for (const [p, cpu] of ordered) {
        const a = accBefore.get(p) ?? 0;
        base.set(p, a > 0 ? Math.ceil(a / cpu) * cpu : 0);
      }
    else
      for (const l of w.load)
        base.set(l.partNo, (base.get(l.partNo) ?? 0) + l.units * l.containersPerUnit);
    const idBefore = lg.nextTruckId;
    const skippedBefore = lg.trucksSkipped;
    orig.call(lg, wi);
    const created = lg.nextTruckId - idBefore;
    const off = !onShift(t);
    const expLoad = new Map<string, number>();
    for (const [p, n] of base) if (!active(p)) expLoad.set(p, (expLoad.get(p) ?? 0) + n);
    for (const l of myLines) {
      if (!active(l.partNo)) fail(`${tag}: Abrufzeile ${l.partNo} nicht aktiv`);
      expLoad.set(l.partNo, (expLoad.get(l.partNo) ?? 0) + l.units * l.containersPerUnit);
    }
    const linePcs = myLines.reduce((a, l) => a + l.units * l.containersPerUnit, 0);
    obs.linesTotal += linePcs;
    const afterW = t >= warmUp;
    let load = new Map<string, number>();
    if (off) {
      if (created !== 0 || lg.trucksSkipped !== skippedBefore + 1)
        fail(`${tag}: außerhalb der Schicht angefahren`);
      for (const p of parts)
        if (account(p) !== accBefore.get(p)) fail(`${tag}: Abrufkonto ${p} außerhalb der Schicht`);
      obs.offShift++;
      if (afterW) obs.offShiftAfterW++;
      // Übertrag auf die nächste Wiederholung des Fensters in der Schicht (H-40)
      const c = obs.carry.get(wi) ?? new Map<string, number>();
      for (const l of myLines)
        if (l.units > 0) {
          c.set(l.partNo, (c.get(l.partNo) ?? 0) + l.units * l.containersPerUnit);
          if (afterW) obs.carriedLEAfterW += l.units;
        }
      if (c.size > 0) obs.carry.set(wi, c);
      obs.linesCarried += linePcs;
    } else {
      // Übertrag kommt zusätzlich, auch wenn die Sachnummer nicht mehr aktiv ist (H-40)
      const c = obs.carry.get(wi);
      let carried = 0;
      if (c) {
        for (const [p, n] of c) {
          expLoad.set(p, (expLoad.get(p) ?? 0) + n);
          carried += n;
        }
        obs.carry.delete(wi);
      }
      if (lg.trucksSkipped !== skippedBefore)
        fail(`${tag}: in der Schicht als ausgefallen gezählt`);
      const expArrive =
        [...expLoad.values()].some((n) => n > 0) || ![...base.values()].some((n) => n > 0);
      if (created !== (expArrive ? 1 : 0))
        fail(`${tag}: angefahren ${String(created)}, erwartet ${String(expArrive)}`);
      if (created === 1) {
        const truck = must(lg.trucks.get(idBefore), tag);
        for (const l of truck.load)
          load.set(l.partNo, (load.get(l.partNo) ?? 0) + l.units * l.containersPerUnit);
        load = nonZero(load);
        const exp = nonZero(expLoad);
        if (JSON.stringify([...load]) !== JSON.stringify([...exp]))
          fail(`${tag}: Ladung ${JSON.stringify([...load])}, erwartet ${JSON.stringify([...exp])}`);
        obs.arrived++;
        obs.linesDelivered += linePcs;
        obs.carryDelivered += carried;
      } else {
        obs.suppressed++;
        if (afterW) obs.cancelledAfterW++;
      }
      // Abrufkonto nach A-31 verrechnet (auch für aktive Sachnummern: kein zweites Bestellen)
      if (consumption)
        for (const [p, cpu] of ordered) {
          const after = account(p);
          if (after !== (accBefore.get(p) ?? 0) - (base.get(p) ?? 0))
            fail(`${tag}: Abrufkonto ${p} falsch verrechnet`);
          if (active(p) && !(after > -cpu && after <= 0))
            fail(`${tag}: Abrufkonto ${p} nach Abruf ${String(after)} ∉ (−${String(cpu)}, 0]`);
        }
    }
    // Lagerbilanz springt nur um angeliefert − Basisladung (bzw. angeliefert bei fester Ladung)
    const xAfter = balance();
    for (const p of parts) {
      const jump = (load.get(p) ?? 0) - (consumption && !off ? (base.get(p) ?? 0) : 0);
      if (xAfter.get(p) !== (xBefore.get(p) ?? 0) + jump)
        fail(
          `${tag}: Lagerbilanz ${p} springt um ${String((xAfter.get(p) ?? 0) - (xBefore.get(p) ?? 0))} statt ${String(jump)}`,
        );
    }
    expectedX = xAfter;
    obs.checks++;
    obs.arrivals.set(tag, { t, offShift: off, created: created === 1, load });
  };
  const finalCheck = () => {
    const x = balance();
    for (const p of parts) if (x.get(p) !== expectedX.get(p)) fail(`Lagerbilanz ${p} am Laufende`);
    // Übertrag am Laufende: Modell wie Referenz
    const model = new Map<number, Map<string, number>>();
    for (const [wi, ls] of lg.callOffCarry) {
      const c = new Map<string, number>();
      for (const l of ls) c.set(l.partNo, (c.get(l.partNo) ?? 0) + l.units * l.containersPerUnit);
      model.set(wi, nonZero(c));
    }
    const ref = new Map([...obs.carry].map(([wi, c]) => [wi, nonZero(c)]));
    const key = (mm: Map<number, Map<string, number>>) =>
      JSON.stringify([...mm].sort((a, b) => a[0] - b[0]).map(([wi, c]) => [wi, [...c]]));
    if (key(model) !== key(ref)) fail(`Übertrag am Laufende ${key(model)}, erwartet ${key(ref)}`);
    // Erhaltung der Abrufmengen
    const pending = [...obs.carry.values()].reduce(
      (a, c) => a + [...c.values()].reduce((b, n) => b + n, 0),
      0,
    );
    if (obs.linesTotal !== obs.linesDelivered + obs.carryDelivered + pending)
      fail(
        `Abrufmengen: ${String(obs.linesTotal)} ≠ ${String(obs.linesDelivered)} + ${String(obs.carryDelivered)} + ${String(pending)}`,
      );
    if (obs.linesCarried !== obs.carryDelivered + pending)
      fail(
        `Übertrag: ${String(obs.linesCarried)} ≠ ${String(obs.carryDelivered)} + ${String(pending)}`,
      );
  };
  (obs as Observation & { finalCheck: () => void }).finalCheck = finalCheck;
  return obs;
}

function runObserved(v: Variant, seed = 2026, rep = 0) {
  const s = scenario(v);
  const m = newModel(s, seed, rep);
  const obs = observe(m, s) as Observation & { finalCheck: () => void };
  const r = m.run();
  obs.finalCheck();
  // Kennzahlen zum Lieferabruf (H-41) gegen die Referenz
  expect(kpi(r, 'inbound.trucksCancelledCallOff')).toBe(obs.cancelledAfterW);
  expect(kpi(r, 'inbound.callOffCarriedUnits')).toBe(obs.carriedLEAfterW);
  expect(kpi(r, 'inbound.trucksSkipped')).toBe(obs.offShiftAfterW);
  return { s, obs, r };
}

const pendingPcs = (obs: Observation) =>
  [...obs.carry.values()].reduce((a, c) => a + [...c.values()].reduce((b, n) => b + n, 0), 0);

const at = (obs: Observation, tag: string) => must(obs.arrivals.get(tag), tag);

describe('Lieferabruf je Sachnummer gegen unabhängige Referenz (US-405, A-80)', () => {
  it.each([
    ['fest', 'fixed', 0],
    ['fest', 'fixed', 1],
    ['nach Verbrauch', 'consumption', 0],
    ['nach Verbrauch', 'consumption', 1],
  ] as const)(
    'Demo, Abruf A, Anlieferung %s (%s), Rep. %i: jede Ankunft wie Referenz',
    (_n, callOff, rep) => {
      const { obs, r } = runObserved(
        { callOff, lines: LINES_A, delays: DELAYS_A, days: 3 },
        2026,
        rep,
      );
      console.info(
        `[P23 A ${callOff} rep ${String(rep)}] Ankünfte ${String(obs.checks)}, angefahren ${String(obs.arrived)}, ` +
          `ohne Fahrt ${String(obs.suppressed)}, außerhalb der Schicht ${String(obs.offShift)}, ` +
          `LT aus Abrufzeilen ${String(obs.linesDelivered)}`,
      );
      expect(obs.checks).toBe(3 * 24);
      expect(kpi(r, 'inbound.trucks')).toBe(obs.arrived);
      // alle Abrufzeilen liegen im Horizont und in der Schicht: vollständig angeliefert
      const total = LINES_A.reduce((a, l) => a + l.units * l.containersPerUnit, 0);
      expect(obs.linesDelivered).toBe(total);
      // Verzug einer Wiederholung mit Abrufzeile: Zeile kommt mit dieser Wiederholung
      const d5 = at(obs, 'LKW-05#1');
      expect(d5.t).toBeGreaterThanOrEqual(19_800 + 1.5 * H - 600);
      expect(d5.load.get('81-3001')).toBe(3);
      // Verzug über das Abrufende hinaus: maßgeblich ist die geplante Zeit, 81-3001 bleibt aus
      const d1 = at(obs, 'LKW-01#2');
      expect(d1.t).toBeGreaterThan(95_400);
      expect(d1.load.has('81-3001')).toBe(false);
      // Sachnummer aus einem Fenster, das sie nicht führt; danach wieder Basisladung
      expect(at(obs, 'LKW-00#1').load.get('81-6102')).toBe(48);
      expect(at(obs, 'LKW-03#1').load.has('81-6102')).toBe(false);
      expect(at(obs, 'LKW-07#1').load.has('81-6102')).toBe(false);
      expect(at(obs, 'LKW-04#1').load.has('07-0812')).toBe(false);
      expect(at(obs, 'LKW-19#1').load.get('07-0812')).toBe(24);
      if (callOff === 'fixed') {
        expect(at(obs, 'LKW-11#1').load.get('81-6102')).toBe(24);
        expect(at(obs, 'LKW-02#3').load.get('81-3001')).toBe(9);
      }
    },
  );

  it.each(['fixed', 'consumption'] as const)(
    'nur abgerufene Sachnummern, ohne Ankunftsstreuung (%s): Leerfahrt entfällt, Verzug über die nächste Wiederholung',
    (callOff) => {
      const { obs } = runObserved({
        callOff,
        lines: LINES_A,
        days: 3,
        parts: ['81-3001', '81-6102', '07-0812'],
        exact: true,
        delays: [
          { kind: 'supplierDelay', inboundWindowId: 'LKW-02', occurrence: 1, extraDelayS: 30 * H },
        ],
      });
      console.info(
        `[P23 B ${callOff}] Ankünfte ${String(obs.checks)}, angefahren ${String(obs.arrived)}, ` +
          `ohne Fahrt ${String(obs.suppressed)}`,
      );
      expect(obs.suppressed).toBeGreaterThan(0);
      // Ankunftszeit = geplante Zeit + Verzug; Wiederholung 2 folgt sofort (keine Überholung)
      for (const [tag, a] of obs.arrivals) {
        const [id, k] = tag.split('#');
        const w = must(
          scenario({ callOff, lines: [], days: 1 }).inbound?.windows.find((x) => x.id === id),
          tag,
        );
        const plan = w.startS + (Number(k) - 1) * w.periodS;
        const expT = id === 'LKW-02' && Number(k) <= 2 ? 9000 + 30 * H : plan;
        expect(a.t, tag).toBe(expT);
      }
      expect(at(obs, 'LKW-02#1').load.get('81-3001')).toBe(4);
      if (callOff === 'fixed') {
        expect(at(obs, 'LKW-02#2').created).toBe(false); // Abrufzeile 0 LE, Basis nur 81-3001
        expect(at(obs, 'LKW-01#1').created).toBe(false); // nur 81-3001, keine Abrufzeile
        expect(at(obs, 'LKW-01#2').created).toBe(false); // 91 800 s ≤ u(81-3001) = 95 400 s
        expect(at(obs, 'LKW-07#1').created).toBe(false); // 81-3001 und 81-6102 (0 LE) aktiv
        expect(at(obs, 'LKW-00#1').load).toEqual(new Map([['81-6102', 48]]));
        // erste Wiederholung nach u(81-3001): wieder Basisladung
        expect(at(obs, 'LKW-03#2').load).toEqual(
          new Map([
            ['81-3001', 8],
            ['81-6102', 24],
          ]),
        );
      }
    },
  );

  it.each(['fixed', 'consumption'] as const)(
    'Woche mit Abrufzeilen außerhalb der Schicht (%s): Abrufmenge kommt mit der nächsten Wiederholung in der Schicht (H-40)',
    (callOff) => {
      const lines = [
        ...LINES_A,
        // Samstag 05:30 in der Nachtschicht, durch Verzug erst 06:20–06:50 (außerhalb der Schicht)
        line('LKW-23', 5, '81-3001', 7),
        // Samstag 18:30: außerhalb der Schicht geplant (der Einleser erzeugt das nicht)
        line('LKW-12', 6, '81-6101', 1, 24),
      ];
      const { obs, r } = runObserved({
        callOff,
        lines,
        days: 8,
        delays: [
          ...DELAYS_A,
          { kind: 'supplierDelay', inboundWindowId: 'LKW-23', occurrence: 5, extraDelayS: H },
        ],
      });
      console.info(
        `[P24 C ${callOff}] Ankünfte ${String(obs.checks)}, angefahren ${String(obs.arrived)}, ` +
          `ohne Fahrt ${String(obs.suppressed)}, außerhalb der Schicht ${String(obs.offShift)}, ` +
          `LT aus Abrufzeilen direkt ${String(obs.linesDelivered)}, übertragen ${String(obs.linesCarried)}, ` +
          `davon angeliefert ${String(obs.carryDelivered)}; Kennzahlen ohne Fahrt ` +
          `${String(kpi(r, 'inbound.trucksCancelledCallOff'))}, übertragen ${String(kpi(r, 'inbound.callOffCarriedUnits'))} LE`,
      );
      expect(obs.checks).toBe(8 * 24);
      expect(at(obs, 'LKW-23#5').offShift).toBe(true);
      expect(at(obs, 'LKW-12#6').offShift).toBe(true);
      // beide Zeilen übertragen (7 LT bzw. 24 LT, zusammen 8 LE) und im Lauf angeliefert
      expect(obs.linesCarried).toBe(7 + 24);
      expect(kpi(r, 'inbound.callOffCarriedUnits')).toBe(8);
      expect(obs.carryDelivered).toBe(7 + 24);
      expect(pendingPcs(obs)).toBe(0);
      // LKW-12, Wdh. 7 (So) außerhalb der Schicht, Wdh. 8 (Mo) nach dem Abrufende von 81-6101:
      // Basisladung (fest 24 LT) plus Übertrag 24 LT
      expect(at(obs, 'LKW-12#7').offShift).toBe(true);
      expect(at(obs, 'LKW-12#8').offShift).toBe(false);
      if (callOff === 'fixed') expect(at(obs, 'LKW-12#8').load.get('81-6101')).toBe(48);
      // LKW-23, Wdh. 6 (So 05:30) und 7 (Mo 05:30) außerhalb der Schicht; Wdh. 8 (Di 05:30) bringt 7 LT
      // zusätzlich zur Basisladung (81-3001 nach u = Sa 05:30 nicht mehr aktiv)
      expect(at(obs, 'LKW-23#6').offShift).toBe(true);
      expect(at(obs, 'LKW-23#7').offShift).toBe(true);
      if (callOff === 'fixed') expect(at(obs, 'LKW-23#8').load.get('81-3001')).toBe(9 + 7);
      // Wiederholungen nach dem Wochenende werden weiter richtig gezählt (Montag Woche 2)
      expect(at(obs, 'LKW-00#8').offShift).toBe(false);
    },
  );
});

/**
 * Grenzfälle H-40 ohne Ankunftsstreuung, Fensterladung beschränkt auf 81-3001, 81-6102, 07-0812:
 * - LKW-01 (nur 81-3001): Zeilen in Wdh. 6 (Sa) und 7 (So) außerhalb der Schicht ⇒ mehrfacher
 *   Übertrag auf Wdh. 8 (Mo Woche 2); 81-3001 ist bis u = Di Woche 2 07:30 (Zeile 0 LE in LKW-01,
 *   Wdh. 9) aktiv, Wdh. 8 entfiele ohne Übertrag.
 * - LKW-03 (81-3001, 81-6102): Zeile 81-6102 in Wdh. 6 (Sa 09:30) ist zugleich das Abrufende von
 *   81-6102 ⇒ Übertrag über das Abrufende hinaus: Wdh. 8 bringt Basisladung plus Übertrag.
 * - LKW-22 (nur 81-3001): Zeile in Wdh. 5 (Sa 04:30, in der Schicht), durch Verzug +2 h außerhalb;
 *   Wdh. 6 (So) und 7 (Mo 04:30) außerhalb ⇒ Übertrag auf Wdh. 8 (Di 04:30).
 * - LKW-20 (nur 81-3001): Zeile in Wdh. 7 (So 20:30) ⇒ Wdh. 8 (Mo 20:30).
 * Laufende nach 7 Tagen (Mo 06:00 Woche 2): Alle Überträge stehen am Laufende noch aus.
 */
const LINES_H40: Line[] = [
  line('LKW-01', 6, '81-3001', 2),
  line('LKW-01', 7, '81-3001', 3),
  line('LKW-01', 9, '81-3001', 0),
  line('LKW-03', 6, '81-6102', 2, 24),
  line('LKW-22', 5, '81-3001', 6),
  line('LKW-20', 7, '81-3001', 4),
];
const H40: Omit<Variant, 'callOff' | 'days'> = {
  lines: LINES_H40,
  parts: ['81-3001', '81-6102', '07-0812'],
  exact: true,
  delays: [{ kind: 'supplierDelay', inboundWindowId: 'LKW-22', occurrence: 5, extraDelayS: 2 * H }],
};
const H40_LE = 2 + 3 + 2 + 6 + 4;
const H40_LT = 2 + 3 + 48 + 6 + 4;

describe('Übertrag aus schichtfreier Zeit (H-40) und Kennzahlen zum Lieferabruf (H-41)', () => {
  it.each(['fixed', 'consumption'] as const)(
    '%s, 8 d: mehrfacher Übertrag, Übertrag über das Abrufende, in eine sonst entfallende Wiederholung, durch Verzug',
    (callOff) => {
      const { obs, r } = runObserved({ ...H40, callOff, days: 8 });
      console.info(
        `[P24 D ${callOff}] Ankünfte ${String(obs.checks)}, angefahren ${String(obs.arrived)}, ` +
          `ohne Fahrt ${String(obs.suppressed)}, außerhalb der Schicht ${String(obs.offShift)}, ` +
          `übertragen ${String(obs.linesCarried)} LT, angeliefert ${String(obs.carryDelivered)} LT; ` +
          `Kennzahlen ohne Fahrt ${String(kpi(r, 'inbound.trucksCancelledCallOff'))}, ` +
          `übertragen ${String(kpi(r, 'inbound.callOffCarriedUnits'))} LE`,
      );
      expect(obs.checks).toBe(8 * 24);
      for (const tag of ['LKW-01#6', 'LKW-01#7', 'LKW-03#6', 'LKW-22#5', 'LKW-22#7', 'LKW-20#7'])
        expect(at(obs, tag).offShift, tag).toBe(true);
      expect(at(obs, 'LKW-22#5').t).toBe(81_000 + 4 * D + 2 * H);
      expect(kpi(r, 'inbound.callOffCarriedUnits')).toBe(H40_LE);
      expect(obs.linesCarried).toBe(H40_LT);
      expect(obs.carryDelivered).toBe(H40_LT);
      expect(pendingPcs(obs)).toBe(0);
      // mehrfacher Übertrag in eine Wiederholung, die ohne Übertrag entfiele
      expect(at(obs, 'LKW-01#8').load).toEqual(new Map([['81-3001', 5]]));
      expect(at(obs, 'LKW-22#8').load).toEqual(new Map([['81-3001', 6]]));
      expect(at(obs, 'LKW-20#8').load).toEqual(new Map([['81-3001', 4]]));
      // ohne Übertrag entfällt die Wiederholung weiterhin (H-41)
      if (callOff === 'fixed') expect(at(obs, 'LKW-01#5').created).toBe(false);
      expect(kpi(r, 'inbound.trucksCancelledCallOff')).toBeGreaterThan(0);
      // Übertrag über das Abrufende hinaus: fest Basis 24 LT plus Übertrag 48 LT
      if (callOff === 'fixed') expect(at(obs, 'LKW-03#8').load).toEqual(new Map([['81-6102', 72]]));
      else expect(at(obs, 'LKW-03#8').load.get('81-6102') ?? 0).toBeGreaterThanOrEqual(48);
    },
  );

  it.each(['fixed', 'consumption'] as const)(
    '%s, 7 d: Übertrag am Laufende wird gezählt, aber nicht angeliefert',
    (callOff) => {
      const { obs, r } = runObserved({ ...H40, callOff, days: 7 });
      expect(obs.checks).toBe(7 * 24);
      expect(kpi(r, 'inbound.callOffCarriedUnits')).toBe(H40_LE);
      expect(obs.carryDelivered).toBe(0);
      expect(pendingPcs(obs)).toBe(H40_LT);
    },
  );

  it('Einschwingende So 06:00: Kennzahlen zählen nur danach (Rücksetzung)', () => {
    const { obs, r } = runObserved({ ...H40, callOff: 'fixed', days: 8, warmUpS: 6 * D });
    // nach W: LKW-01, Wdh. 7 (3 LE) und LKW-20, Wdh. 7 (4 LE); davor LKW-01/6, LKW-03/6, LKW-22/5
    expect(kpi(r, 'inbound.callOffCarriedUnits')).toBe(3 + 4);
    expect(obs.carryDelivered).toBe(H40_LT);
    expect(kpi(r, 'inbound.trucksCancelledCallOff')).toBe(obs.cancelledAfterW);
    expect(obs.cancelledAfterW).toBeGreaterThan(0);
    expect(obs.cancelledAfterW).toBeLessThan(obs.suppressed);
  });

  it('Kennzahlen nur mit Lieferabruf mit Zeilen; gleicher Seed ⇒ gleicher Hash mit Übertrag', () => {
    const d = loadDemoV1();
    const inbound = must(d.inbound, 'inbound');
    const none = runModel(d, 2026, 0);
    const empty = runModel(
      scenarioSchema.parse({
        ...d,
        inbound: {
          ...inbound,
          callOffSchedule: { source: '', referenceMonday: '2026-12-07', lines: [] },
        },
      }),
      2026,
      0,
    );
    for (const r of [none, empty]) {
      expect(r.kpis['inbound.trucksCancelledCallOff']).toBeUndefined();
      expect(r.kpis['inbound.callOffCarriedUnits']).toBeUndefined();
    }
    const s = scenario({ ...H40, callOff: 'consumption', days: 8, exact: false });
    const a = runModel(s, 2026, 0);
    const b = runModel(s, 2026, 0);
    const c = runModel(s, 4711, 0);
    expect(b.eventLogHash).toBe(a.eventLogHash);
    expect(b.kpis).toEqual(a.kpis);
    expect(c.eventLogHash).not.toBe(a.eventLogHash);
    expect(kpi(a, 'inbound.callOffCarriedUnits')).toBe(H40_LE);
  });
});

describe('Sachnummer nur im Abruf, in keiner Fensterladung (V-30)', () => {
  // A-80: Der Abruf ersetzt die Anlieferung der Sachnummer bis zu ihrem letzten Abruftermin, danach
  // gilt die bisherige Anlieferung. 81-6101 steht hier in keiner Fensterladung, wird also ohne Abruf
  // weder fest noch nach Verbrauch (A-31) angeliefert; nach u = 9 000 s darf sie nicht mehr kommen.
  const parts = [
    ...new Set(loadDemoV1().inbound?.windows.flatMap((w) => w.load.map((l) => l.partNo))),
  ];
  it.each(['fixed', 'consumption'] as const)(
    '%s: nur die Abrufzeile wird angeliefert',
    (callOff) => {
      const { obs } = runObserved({
        callOff,
        lines: [line('LKW-02', 1, '81-6101', 1, 24)],
        days: 2,
        parts: parts.filter((p) => p !== '81-6101'),
      });
      const got = [...obs.arrivals]
        .filter(([, a]) => (a.load.get('81-6101') ?? 0) > 0)
        .map(([tag, a]) => `${tag}: ${String(a.load.get('81-6101'))}`);
      expect(got).toEqual(['LKW-02#1: 24']);
    },
  );
});

describe('Reproduzierbarkeit und Rückwirkungsfreiheit mit Lieferabruf', () => {
  it('gleicher Seed ⇒ gleicher Hash; andere Seeds ⇒ andere Hashes, Ausbringung verträglich', () => {
    const s = scenarioSchema.parse({
      ...scenario({ callOff: 'consumption', lines: LINES_A, delays: DELAYS_A, days: 2 }),
      experiment: { ...loadDemoV1().experiment, runLengthS: 2 * D },
    });
    const a = runModel(s, 2026, 0);
    const b = runModel(s, 2026, 0);
    expect(b.eventLogHash).toBe(a.eventLogHash);
    expect(b.kpis).toEqual(a.kpis);
    const hashes = new Set<string>();
    const dThr: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const ra = runModel(s, 2026, rep);
      const rb = runModel(s, 4711, rep);
      hashes.add(ra.eventLogHash);
      hashes.add(rb.eventLogHash);
      dThr.push(kpi(rb, 'throughputPerH') - kpi(ra, 'throughputPerH'));
    }
    const ct = ci95(dThr);
    console.info(
      `[P23 Repro] Differenz Ausbringung ${fmt(ct, 3)} /h; ${String(hashes.size)} Hashes von 20`,
    );
    expect(hashes.size).toBe(20);
    expect(contains(ct, 0)).toBe(true);
  });

  it('leerer Abruf (keine Zeilen) ⇒ gleicher Hash wie ohne Abruf', () => {
    const d = loadDemoV1();
    for (const callOff of ['fixed', 'consumption'] as const) {
      const inbound = { ...must(d.inbound, 'inbound'), callOff };
      const a = runModel(scenarioSchema.parse({ ...d, inbound }), 2026, 0);
      const b = runModel(
        scenarioSchema.parse({
          ...d,
          inbound: {
            ...inbound,
            callOffSchedule: { source: '', referenceMonday: '2026-12-07', lines: [] },
          },
        }),
        2026,
        0,
      );
      expect(b.eventLogHash, callOff).toBe(a.eventLogHash);
    }
  });
});
