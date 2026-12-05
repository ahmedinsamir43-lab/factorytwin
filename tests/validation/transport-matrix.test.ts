import { describe, expect, it } from 'vitest';
import { buildWayGraph, type WayGraph } from '../../src/domain/layout/way-graph';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel, RunResult, TransportRecord } from '../../src/sim/model/factory-model';
import {
  DET_TOL,
  c,
  deterministicScenario,
  kanbanLoops,
  kpi,
  must,
  newModel,
  relErr,
  setCards,
} from './support/factory-reference';
import {
  internals,
  loadDemoV1,
  ringDistance,
  tuggerGoods,
  withoutCalendar,
  withoutFailures,
} from './support/logistics-reference';

/**
 * Prüflauf 18 (US-305, A-66): Transportjournal und Von-Nach-Matrix.
 *
 * (a) Erhaltung: Σ Vollgut-LT je Ziel = Σ Zugänge der begrenzten Plätze in LT (Linienregal,
 *     Bereitstellfläche, Supermarkt, Lager abzüglich Rücklagerung `returnToSource`), JIS-Fläche =
 *     zugestellte Gestelle; quellseitig Σ Abgänge des Lagers bzw. Supermarkts = gebuchte Vollgut-LT
 *     + Rücklagerung + Bestand auf Fahrzeugen bzw. in der Kommissionierung. Mit Einschwingphase über
 *     den Stand der Zähler unmittelbar nach `warmUpEnd`.
 * (b) Leergut: Stapler/FTS-Leergut aus den Verbauorten = `empties.deliveredLT`, zum Leergutplatz =
 *     `empties.toAreaLT`, Leergutplatz → Dock = `empties.loadedOutLT` + Verladung in Arbeit;
 *     Routenzug-Leergut = Abgabe am Bahnhof + an Bord am Laufende; je Verbauort Σ Leergut-LT =
 *     aus den Plätzen abgeholte Leer-LT (aus den Platzzählern hergeleitet).
 * (c) Handrechnung Demo v0 deterministisch: LT, Fahrten und Entfernung je Beziehung; Entfernung =
 *     kürzester Weg (Ring 140 m, Einbahn im Uhrzeigersinn); LT-gewichtetes Mittel bei zwei Bahnhöfen.
 * (d) Vollständigkeit: eigene Buchungsliste (Mitschnitt jeder Buchung mit Fahrzeug und Schritt)
 *     verdichtet mit eigener Dijkstra-Entfernung = `transports`; Szenario mit FTS, Störungen,
 *     Ersatzaufträgen, Rücklagerung, Teillieferungen, JIS und Leergutverladung.
 * (e) Rückwirkungsfreiheit: Zwischenabfragen von `results()` ändern Lauf und Journal nicht (der
 *     Hash-Vergleich gegen d8272b1 erfolgt außerhalb der Suite im isolierten Abzug).
 * (f) Untergrenze: je Buchung kürzester Weg ≤ tatsächlich beladen gefahrene Strecke seit der
 *     Lastaufnahme; Σ Fahrten × Entfernung ≤ beladene Fahrstrecke der Stapler und FTS.
 *
 * Interne Felder werden nur gelesen bzw. Methoden beobachtend umhüllt (wie V-9).
 */

// ------------------------------------------------------------------ White-box-Beobachtung

interface OrderRt {
  readonly kind: string;
  readonly fromAp: string;
  readonly toAp: string;
  readonly sourceKey?: string;
}
interface ForkliftRt {
  readonly type: { readonly kind: string };
  readonly order: OrderRt | undefined;
  readonly plan: readonly { readonly kind: string }[];
  readonly carrying: number;
  readonly carryingEmpty: number;
  readonly distanceLoadedM: number;
  readonly loadedOnto: unknown;
}
interface TuggerRt {
  readonly plan: readonly { readonly kind: string }[];
  readonly onBoardEmpty: number;
  readonly distanceLoadedM: number;
}
type Record5 = (
  fromAp: string,
  toAp: string,
  load: 'full' | 'empty',
  kind: string,
  lt: number,
) => void;
interface LogisticsRt {
  readonly forklifts: readonly ForkliftRt[];
  readonly host: {
    jisDelivered: (supply: number, rack: number) => void;
    jisTakeEmpty: (supply: number) => number;
  };
  next: (vi: number) => void;
}
interface ModelRt {
  readonly tuggers: readonly TuggerRt[];
  readonly logistics: LogisticsRt;
  readonly warmUpDone: boolean;
  recordTransport: Record5;
  runNextStep: (ri: number) => void;
}

interface Booking {
  readonly eval: boolean;
  readonly fromAp: string;
  readonly toAp: string;
  readonly load: 'full' | 'empty';
  readonly kind: string;
  readonly lt: number;
  readonly agent: string;
}

interface Probe {
  readonly bookings: Booking[];
  /** Rücklagerung (A-40) je Bestandsposition in LT. */
  readonly returned: { key: string; lt: number; eval: boolean }[];
  jisDelivered: number;
  jisTaken: number;
  tuggerDropped: number;
  /** Buchungen mit kürzestem Weg > beladen gefahrener Strecke (f). */
  readonly violations: string[];
  checkedBounds: number;
  /** Buchungen ohne bekannte Lastaufnahme (dürfen nicht vorkommen). */
  unchecked: number;
}

/** Eigene kürzeste Wege (Dijkstra, O(n²)) unabhängig von RouteTable. */
function ownDistance(graph: WayGraph): (kind: string, fromAp: string, toAp: string) => number {
  const cache = new Map<string, Float64Array>();
  return (kind, fromAp, toAp) => {
    const a = must(graph.accessPoints.get(fromAp)?.node, fromAp);
    const b = must(graph.accessPoints.get(toAp)?.node, toAp);
    const key = `${kind}|${String(a)}`;
    let dist = cache.get(key);
    if (!dist) {
      const n = graph.nodes.length;
      const d = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
      const done = new Uint8Array(n);
      d[a] = 0;
      for (;;) {
        let u = -1;
        for (let i = 0; i < n; i++)
          if (!done[i] && Number.isFinite(d[i] ?? Infinity) && (u < 0 || (d[i] ?? 0) < (d[u] ?? 0)))
            u = i;
        if (u < 0) break;
        done[u] = 1;
        for (const e of graph.edges) {
          if (e.from !== u || !(e.allowed as readonly string[]).includes(kind)) continue;
          const nd = (d[u] ?? 0) + e.lengthM;
          if (nd < (d[e.to] ?? Infinity)) d[e.to] = nd;
        }
      }
      dist = d;
      cache.set(key, dist);
    }
    return dist[b] ?? Number.POSITIVE_INFINITY;
  };
}

function attachProbe(m: FactoryModel, s: Scenario): Probe {
  const mi = m as unknown as ModelRt;
  const lg = mi.logistics;
  if (
    typeof mi.recordTransport !== 'function' ||
    typeof mi.runNextStep !== 'function' ||
    typeof lg.next !== 'function' ||
    !Array.isArray(lg.forklifts) ||
    !Array.isArray(mi.tuggers)
  )
    throw new Error('Interne Struktur des Fabrikmodells hat sich geändert (White-box-Zugriff)');
  const dist = ownDistance(buildWayGraph(s));
  const p: Probe = {
    bookings: [],
    returned: [],
    jisDelivered: 0,
    jisTaken: 0,
    tuggerDropped: 0,
    violations: [],
    checkedBounds: 0,
    unchecked: 0,
  };
  const ctx: string[] = [];
  const fMark = new Map<number, number>();
  const tMark = new Map<number, number>();
  const tPending = new Map<number, { d: number; mark: number; what: string }[]>();
  const bound = (d: number, actual: number, what: string) => {
    p.checkedBounds++;
    if (!(d <= actual + 1e-9))
      p.violations.push(`${what}: kürzest ${String(d)} > beladen ${String(actual)}`);
  };

  const origRecord = mi.recordTransport.bind(m);
  mi.recordTransport = (fromAp, toAp, load, kind, lt) => {
    const agent = ctx[ctx.length - 1];
    if (!agent) throw new Error('Buchung außerhalb eines Fahrzeugschritts');
    if (lt > 0) {
      p.bookings.push({ eval: mi.warmUpDone, fromAp, toAp, load, kind, lt, agent });
      const d = dist(kind, fromAp, toAp);
      const what = `${agent} ${fromAp}→${toAp} ${load} t=${String(m.sim.now)}`;
      const idx = Number(agent.slice(1));
      if (agent.startsWith('F')) {
        const f = must(lg.forklifts[idx], agent);
        const mark = fMark.get(idx);
        if (mark !== undefined) bound(d, f.distanceLoadedM - mark, what);
        else p.unchecked++;
        fMark.delete(idx);
      } else {
        const t = must(mi.tuggers[idx], agent);
        if (load === 'full') {
          const mark = tMark.get(idx);
          if (mark !== undefined) bound(d, t.distanceLoadedM - mark, what);
          else p.unchecked++;
        } else {
          const list = tPending.get(idx) ?? [];
          list.push({ d, mark: t.distanceLoadedM, what });
          tPending.set(idx, list);
        }
      }
    }
    origRecord(fromAp, toAp, load, kind, lt);
  };

  const origNext = lg.next.bind(lg);
  lg.next = (vi: number) => {
    const f = must(lg.forklifts[vi], `Stapler ${String(vi)}`);
    if (f.plan[0]?.kind === 'returnToSource' && f.order?.sourceKey && f.carrying > 0)
      p.returned.push({ key: f.order.sourceKey, lt: f.carrying, eval: mi.warmUpDone });
    ctx.push(`F${String(vi)}`);
    try {
      origNext(vi);
    } finally {
      ctx.pop();
    }
    if (f.carrying + f.carryingEmpty === 0) fMark.delete(vi);
    else if (!fMark.has(vi)) fMark.set(vi, f.distanceLoadedM);
  };

  const origStep = mi.runNextStep.bind(m);
  mi.runNextStep = (ri: number) => {
    const t = must(mi.tuggers[ri], `Routenzug ${String(ri)}`);
    const kind = t.plan[0]?.kind;
    if (kind === 'unloadAtStation') {
      if (mi.warmUpDone) p.tuggerDropped += t.onBoardEmpty;
      for (const x of tPending.get(ri) ?? []) bound(x.d, t.distanceLoadedM - x.mark, x.what);
      tPending.delete(ri);
    }
    ctx.push(`T${String(ri)}`);
    try {
      origStep(ri);
    } finally {
      ctx.pop();
    }
    if (kind === 'loadAtStation') tMark.set(ri, t.distanceLoadedM);
  };

  const h = lg.host;
  const origDelivered = h.jisDelivered;
  h.jisDelivered = (supply, rack) => {
    if (mi.warmUpDone) p.jisDelivered++;
    origDelivered(supply, rack);
  };
  const origTake = h.jisTakeEmpty;
  h.jisTakeEmpty = (supply) => {
    const n = origTake(supply);
    if (mi.warmUpDone) p.jisTaken += n;
    return n;
  };
  return p;
}

// ------------------------------------------------------------------ Zustände und Lauf

interface State {
  readonly received: Map<string, number>;
  readonly consumed: Map<string, number>;
  /** Aus den Plätzen abgeholte Leer-LT seit t = 0 je Platz. */
  readonly emptiesTaken: Map<string, number>;
  readonly tuggerEmpty: number;
  /** Stapler/FTS: Leergut unterwegs von einem Verbauort (je Objekt) bzw. in der Verladung auf den LKW. */
  readonly forkliftEmpties: Map<string, number>;
  readonly loadingOnTruck: number;
  /** Volle LT auf Staplern mit Quelle Lager bzw. in Kommissionierung/Zug mit Quelle Supermarkt. */
  readonly onboardFromStorage: Map<string, number>;
  readonly smGoods: Map<string, number>;
  readonly kpis: Readonly<Record<string, number>>;
}

function objOfAp(s: Scenario): (ap: string) => string {
  const m = new Map<string, string>();
  for (const o of s.layout.objects) for (const a of o.accessPoints) m.set(a.id, o.id);
  return (ap) => must(m.get(ap), ap);
}

const objOfKey = (key: string) => key.slice(0, key.indexOf('/'));

function capture(m: FactoryModel, s: Scenario): State {
  const v = internals(m);
  const mi = m as unknown as ModelRt;
  const obj = objOfAp(s);
  const received = new Map<string, number>();
  const consumed = new Map<string, number>();
  const emptiesTaken = new Map<string, number>();
  for (const [key, sl] of v.slots) {
    received.set(key, sl.receivedPcs);
    consumed.set(key, sl.consumedPcs);
    if (sl.unlimited) continue;
    const q = sl.qtyPerContainer;
    const total = sl.initialPcs / q + sl.receivedPcs / q;
    emptiesTaken.set(key, total - sl.fullLT - (sl.openPcs > 0 ? 1 : 0) - sl.emptyLT);
  }
  const forkliftEmpties = new Map<string, number>();
  let loadingOnTruck = 0;
  const onboardFromStorage = new Map<string, number>();
  for (const f of mi.logistics.forklifts) {
    if (f.loadedOnto) loadingOnTruck += f.carryingEmpty;
    else if (f.carryingEmpty > 0 && f.order && f.order.kind !== 'emptiesOut') {
      const o = obj(f.order.toAp);
      forkliftEmpties.set(o, (forkliftEmpties.get(o) ?? 0) + f.carryingEmpty);
    }
    if (f.carrying > 0 && f.order?.sourceKey) {
      const o = objOfKey(f.order.sourceKey);
      onboardFromStorage.set(o, (onboardFromStorage.get(o) ?? 0) + f.carrying);
    }
  }
  const smGoods = new Map<string, number>();
  for (const card of tuggerGoods(v)) {
    const o = objOfKey(must(card.smKey, 'Supermarktplatz'));
    smGoods.set(o, (smGoods.get(o) ?? 0) + 1);
  }
  return {
    received,
    consumed,
    emptiesTaken,
    tuggerEmpty: mi.tuggers.reduce((a, t) => a + t.onBoardEmpty, 0),
    forkliftEmpties,
    loadingOnTruck,
    onboardFromStorage,
    smGoods,
    kpis: m.kpis(),
  };
}

interface Probed {
  readonly s: Scenario;
  readonly r: RunResult;
  readonly p: Probe;
  readonly before: State;
  readonly after: State;
}

function runProbed(s: Scenario, rep = 0, seed = 1): Probed {
  const m = newModel(s, seed, rep);
  const p = attachProbe(m, s);
  const W = s.experiment.warmUpS;
  if (W > 0) {
    m.advance(W - 1);
    while (!(m as unknown as ModelRt).warmUpDone) m.advance(Number.POSITIVE_INFINITY, 1);
  }
  const before = capture(m, s);
  const r = m.run();
  return { s, r, p, before, after: capture(m, s) };
}

const sum = (xs: Iterable<number>) => {
  let a = 0;
  for (const x of xs) a += x;
  return a;
};
const delta = (a: Map<string, number>, b: Map<string, number>, k: string) =>
  (a.get(k) ?? 0) - (b.get(k) ?? 0);

function typeOf(s: Scenario, id: string): string {
  return must(
    s.layout.objects.find((o) => o.id === id),
    id,
  ).type;
}

// ------------------------------------------------------------------ Prüfungen je Lauf

/** (d) Eigene Verdichtung der Buchungsliste mit eigener Entfernung gegen `transports`. */
function checkAggregation(x: Probed): void {
  const { s, r, p } = x;
  const obj = objOfAp(s);
  const dist = ownDistance(buildWayGraph(s));
  const own = new Map<string, { lt: number; trips: number; ltm: number }>();
  for (const b of p.bookings) {
    if (!b.eval) continue;
    const k = `${obj(b.fromAp)}|${obj(b.toAp)}|${b.load}|${b.kind}`;
    const e = own.get(k) ?? { lt: 0, trips: 0, ltm: 0 };
    e.lt += b.lt;
    e.trips += 1;
    e.ltm += b.lt * (b.fromAp === b.toAp ? 0 : dist(b.kind, b.fromAp, b.toAp));
    own.set(k, e);
  }
  const got = new Map(r.transports.map((t) => [`${t.from}|${t.to}|${t.load}|${t.vehicleKind}`, t]));
  expect([...got.keys()].sort()).toEqual([...own.keys()].sort());
  for (const [k, e] of own) {
    const t = must(got.get(k), k);
    expect(t.lt, k).toBe(e.lt);
    expect(t.trips, k).toBe(e.trips);
    expect(relErr(t.distanceM, e.ltm / e.lt), k).toBeLessThanOrEqual(DET_TOL);
    expect(t.from === t.to, `Eigenbeziehung ${k}`).toBe(false);
  }
  // Transportleistung der Beziehungen = Σ der einzelnen Buchungen (LT × kürzester Weg)
  expect(
    relErr(
      sum(r.transports.map((t) => t.lt * t.distanceM)),
      sum([...own.values()].map((e) => e.ltm)),
    ),
  ).toBeLessThanOrEqual(DET_TOL);
}

const fullTo = (r: RunResult, o: string) =>
  sum(r.transports.filter((t) => t.load === 'full' && t.to === o).map((t) => t.lt));
const fullFrom = (r: RunResult, o: string) =>
  sum(r.transports.filter((t) => t.load === 'full' && t.from === o).map((t) => t.lt));

/** (a) Erhaltung ziel- und quellseitig. Liefert die geprüften Ziele. */
function checkConservation(x: Probed): string[] {
  const { s, r, p, before, after } = x;
  const checked: string[] = [];
  const objects = new Set<string>();
  for (const key of after.received.keys()) objects.add(objOfKey(key));
  const unlimitedSlot = (key: string) =>
    s.supply.some((q) => q.kind === 'unlimited' && `${q.pointOfUseId}/${q.partNo}` === key);
  const qty = new Map(s.parts.map((q) => [q.partNo, q.qtyPerContainer]));
  const q = (key: string) => must(qty.get(key.slice(key.indexOf('/') + 1)), key);
  for (const o of objects) {
    const type = typeOf(s, o);
    if (!['lineRack', 'stagingArea', 'supermarket', 'storage'].includes(type)) continue;
    const keys = [...after.received.keys()].filter((k) => objOfKey(k) === o && !unlimitedSlot(k));
    if (keys.length === 0) continue;
    const receivedLt = sum(keys.map((k) => delta(after.received, before.received, k) / q(k)));
    const returnedLt = sum(
      p.returned.filter((y) => y.eval && objOfKey(y.key) === o).map((y) => y.lt),
    );
    // Zielseite
    expect(fullTo(r, o), `Zugang ${o}`).toBe(receivedLt - returnedLt);
    checked.push(o);
    // Quellseite (Lager: Stapler; bestandsgeführter Supermarkt: Kommissionierung und Routenzug)
    const dispatchedLt = sum(keys.map((k) => delta(after.consumed, before.consumed, k) / q(k)));
    if (type === 'storage') {
      const onboard = delta(after.onboardFromStorage, before.onboardFromStorage, o);
      expect(fullFrom(r, o) + returnedLt + onboard, `Abgang ${o}`).toBe(dispatchedLt);
    } else if (type === 'supermarket') {
      const goods = delta(after.smGoods, before.smGoods, o);
      expect(fullFrom(r, o) + goods, `Abgang ${o}`).toBe(dispatchedLt);
    }
  }
  // JIS-Flächen ohne Plätze: Vollgut = zugestellte Gestelle
  const jisAreas = s.supply.flatMap((y) => (y.kind === 'jis' ? [y.pointOfUseId] : []));
  for (const o of jisAreas) expect(fullTo(r, o), `JIS ${o}`).toBe(p.jisDelivered);
  if (jisAreas.length === 0) expect(p.jisDelivered).toBe(0);
  return checked;
}

/** (b) Leergutbilanzen. */
function checkEmpties(x: Probed): void {
  const { s, r, p, before, after } = x;
  const areas = new Set(s.layout.objects.filter((o) => o.type === 'emptiesArea').map((o) => o.id));
  const fork = r.transports.filter((t) => t.load === 'empty' && t.vehicleKind !== 'tugger');
  const tug = r.transports.filter((t) => t.load === 'empty' && t.vehicleKind === 'tugger');
  const hasForklifts = s.fleet.some((v) =>
    s.catalog.vehicleTypes.some((t) => t.id === v.typeId && t.kind !== 'tugger'),
  );
  if (hasForklifts) {
    const fromPou = fork.filter((t) => !areas.has(t.from));
    expect(sum(fromPou.map((t) => t.lt)), 'empties.deliveredLT').toBe(
      kpi(r, 'empties.deliveredLT'),
    );
    expect(sum(fork.filter((t) => areas.has(t.to)).map((t) => t.lt)), 'empties.toAreaLT').toBe(
      kpi(r, 'empties.toAreaLT'),
    );
    expect(sum(fork.filter((t) => areas.has(t.from)).map((t) => t.lt)), 'Verladung').toBe(
      kpi(r, 'empties.loadedOutLT') + after.loadingOnTruck - before.loadingOnTruck,
    );
  } else expect(fork).toEqual([]);
  // Routenzug: Aufnahme = Abgabe am Bahnhof + an Bord am Ende − an Bord zu Beginn
  expect(sum(tug.map((t) => t.lt)), 'Routenzug-Leergut').toBe(
    p.tuggerDropped + after.tuggerEmpty - before.tuggerEmpty,
  );
  // Je Verbauort: aus den Plätzen abgeholte Leer-LT = gebuchtes Leergut + unterwegs (Stapler)
  const pous = new Set<string>();
  for (const k of after.emptiesTaken.keys()) pous.add(objOfKey(k));
  for (const o of pous) {
    if (areas.has(o) || typeOf(s, o) === 'storage' || typeOf(s, o) === 'supermarket') continue;
    const taken = sum(
      [...after.emptiesTaken.keys()]
        .filter((k) => objOfKey(k) === o)
        .map((k) => delta(after.emptiesTaken, before.emptiesTaken, k)),
    );
    const booked = sum(
      r.transports.filter((t) => t.load === 'empty' && t.from === o).map((t) => t.lt),
    );
    expect(booked + delta(after.forkliftEmpties, before.forkliftEmpties, o), `Leergut ${o}`).toBe(
      taken,
    );
  }
  for (const y of s.supply) {
    if (y.kind !== 'jis') continue;
    const booked = sum(
      r.transports.filter((t) => t.load === 'empty' && t.from === y.pointOfUseId).map((t) => t.lt),
    );
    expect(booked + delta(after.forkliftEmpties, before.forkliftEmpties, y.pointOfUseId)).toBe(
      p.jisTaken,
    );
  }
}

/** (f) Untergrenze der beladenen Fahrstrecke (nur ohne Einschwingphase, da diese die Zähler nullt). */
function checkLowerBound(x: Probed): void {
  const { r, p, s } = x;
  expect(p.violations).toEqual([]);
  expect(p.unchecked).toBe(0);
  // Stapler und FTS: Σ Fahrten × kürzester Weg ≤ Fahrstrecke (Kennzahl, beladen + leer)
  const tripM = sum(
    r.transports.filter((t) => t.vehicleKind !== 'tugger').map((t) => t.trips * t.distanceM),
  );
  if (r.kpis['forklift.distanceKm'] !== undefined)
    expect(tripM).toBeLessThanOrEqual(kpi(r, 'forklift.distanceKm') * 1000 + 1e-6);
  // Staplerring v1 beidseitig befahrbar: Entfernung = geometrischer Ringabstand
  if (s.layout.ways.some((w) => w.id === 'F-N'))
    for (const t of r.transports.filter((y) => y.vehicleKind !== 'tugger'))
      expect(
        relErr(t.distanceM, ringDistance(s, t.from, t.to)),
        `${t.from}→${t.to}`,
      ).toBeLessThanOrEqual(DET_TOL);
}

// ------------------------------------------------------------------ Szenarien

function short(s: Scenario, warmUpS: number, runLengthS: number): Scenario {
  s.experiment = { ...s.experiment, warmUpS, runLengthS };
  return s;
}

/** Demo v1 mit 2 FTS (STA-5, STA-6), häufigen Fahrzeugstörungen, geplanten Störungen und Lieferverzug. */
function stressed(warmUpS: number): Scenario {
  const s = short(structuredClone(loadDemoV1()), warmUpS, 8 * 3600);
  for (const v of s.fleet) if (v.id === 'STA-5' || v.id === 'STA-6') v.typeId = 'VT-FTS';
  for (const w of s.layout.ways)
    if (w.id.startsWith('F-') && !w.allowedVehicleKinds.includes('agv'))
      w.allowedVehicleKinds.push('agv');
  for (const t of s.catalog.vehicleTypes) {
    if (t.kind === 'tugger') continue;
    t.failure = {
      mtbfS: { kind: 'exponential', mean: 3 * 3600 },
      mttrS: { kind: 'exponential', mean: 1800 },
    };
  }
  s.control = { ...s.control, replacementDelayS: c(120) };
  // Teillieferung (V-11): 07-0812 mit 5 LT im Lager, Abruf 8 LT bald nach Laufbeginn
  for (const o of s.layout.objects)
    if (o.type === 'storage' || o.type === 'supermarket')
      for (const sl of o.slots ?? [])
        if (sl.partNo === '07-0812') sl.initialFullLT = o.type === 'storage' ? 5 : 4;
  s.disruptions = [
    { kind: 'vehicleDown', vehicleId: 'STA-1', atS: warmUpS + 1800, durationS: 2400 },
    { kind: 'vehicleDown', vehicleId: 'STA-5', atS: warmUpS + 5400, durationS: 1800 },
    { kind: 'supplierDelay', inboundWindowId: 'LKW-01', occurrence: 1, extraDelayS: 3600 },
  ];
  return s;
}

/** Demo v0 deterministisch mit ganzzahligem Verbrauch je Routenzugtakt (1 800 s = 25 Einheiten). */
function v0Det(): Scenario {
  const s = deterministicScenario({
    qtyPerContainer: { '07-0950': 500, '07-0812': 50, '81-7001': 25 },
    warmUpS: 3 * 3600,
    runLengthS: 86_400,
  });
  for (const loop of kanbanLoops(s)) setCards(loop, 10);
  return s;
}

/** Wie v0Det, zweiter Routenzug ab einem zweiten Andienpunkt von SM-1 für LR-060/81-7001. */
function v0TwoStations(): Scenario {
  const s = v0Det();
  const sm = must(
    s.layout.objects.find((o) => o.id === 'SM-1'),
    'SM-1',
  );
  sm.accessPoints.push({ id: 'AP-SM-1-B', local: { x: 0, y: 10 }, role: 'both' });
  s.fleet.push({ id: 'RZ-2', typeId: 'VT-RZ', homeAccessPointId: 'AP-SM-1-B' });
  s.tuggerRoutes.push({
    id: 'RZ-ROUTE-2',
    vehicleId: 'RZ-2',
    startAccessPointId: 'AP-SM-1-B',
    stops: [{ accessPointId: 'AP-LR-060' }],
    cycle: { kind: 'fixedInterval', intervalS: 1800, offsetS: 900 },
  });
  for (const y of s.supply)
    if (y.kind === 'kanban' && y.pointOfUseId === 'LR-060' && y.partNo === '81-7001')
      y.tuggerRouteId = 'RZ-ROUTE-2';
  return s;
}

// ------------------------------------------------------------------ Tests

describe('Prüflauf 18 (c): Handrechnung Demo v0 deterministisch', () => {
  // Andienpunkte auf dem Einbahnring (Uhrzeigersinn, 60 × 10 m): SM-1 bei x = 30 auf W-N,
  // LR-0x0 bei x = 23, 29, 35, 41, 47, 53 auf W-S. SM → LR: 40 + 10 + (70 − x) = 120 − x;
  // LR → SM: (x − 10) + 10 + 20 = x + 20; Summe je Paar 140 m.
  const x = runProbed(v0Det());
  const per = { 'LR-010': 1, 'LR-020': 3, 'LR-030': 2, 'LR-040': 1, 'LR-060': 3 } as const;
  const xs = { 'LR-010': 23, 'LR-020': 29, 'LR-030': 35, 'LR-040': 41, 'LR-060': 53 } as const;

  it('LT, Fahrten und Entfernung je Beziehung (48 Umläufe)', () => {
    expect(Object.keys(x.r.missingPartEvents)).toEqual([]);
    const expected: TransportRecord[] = [];
    for (const [lr, n] of Object.entries(per)) {
      const px = xs[lr as keyof typeof xs];
      expected.push(
        {
          from: 'SM-1',
          to: lr,
          load: 'full',
          vehicleKind: 'tugger',
          lt: 48 * n,
          trips: 48,
          distanceM: 120 - px,
        },
        {
          from: lr,
          to: 'SM-1',
          load: 'empty',
          vehicleKind: 'tugger',
          lt: 48 * n,
          trips: 48,
          distanceM: px + 20,
        },
      );
    }
    const key = (t: TransportRecord) => `${t.from}|${t.to}|${t.load}`;
    const got = new Map(x.r.transports.map((t) => [key(t), t]));
    expect(got.size).toBe(expected.length);
    for (const e of expected) {
      const t = must(got.get(key(e)), key(e));
      expect(t.lt, key(e)).toBe(e.lt);
      expect(t.trips, key(e)).toBe(e.trips);
      expect(relErr(t.distanceM, e.distanceM), key(e)).toBeLessThanOrEqual(DET_TOL);
    }
    const of = (load: 'full' | 'empty') => x.r.transports.filter((t) => t.load === load);
    expect(sum(of('full').map((t) => t.lt))).toBe(480);
    expect(relErr(sum(of('full').map((t) => t.lt * t.distanceM)), 39_360)).toBeLessThanOrEqual(
      DET_TOL,
    );
    expect(relErr(sum(of('empty').map((t) => t.lt * t.distanceM)), 27_840)).toBeLessThanOrEqual(
      DET_TOL,
    );
  });

  it('Erhaltung, Leergut, Buchungsliste und Untergrenze', () => {
    checkAggregation(x);
    expect(checkConservation(x).sort()).toEqual([
      'LR-010',
      'LR-020',
      'LR-030',
      'LR-040',
      'LR-050',
      'LR-060',
    ]);
    checkEmpties(x);
  });

  it('Untergrenze ohne Einschwingphase: kürzester Weg ≤ beladen gefahrene Strecke je Buchung', () => {
    const y = runProbed(short(v0Det(), 0, 86_400));
    checkLowerBound(y);
    expect(y.p.checkedBounds).toBeGreaterThan(400);
  });

  it('Zwei Bahnhöfe: Entfernung SM-1 → LR-060 als LT-gewichtetes Mittel', () => {
    const y = runProbed(v0TwoStations());
    expect(Object.keys(y.r.missingPartEvents)).toEqual([]);
    checkAggregation(y);
    const f = must(
      y.r.transports.find((t) => t.from === 'SM-1' && t.to === 'LR-060' && t.load === 'full'),
      'SM-1 → LR-060',
    );
    // Route 1 (AP-SM-1, x = 30): 07-0812, 2 LT je Takt, 67 m; Route 2 (AP-SM-1-B, x = 20):
    // 81-7001, 1 LT je Takt, 50 + 10 + 17 = 77 m.
    expect(f.lt).toBe(144);
    expect(f.trips).toBe(96);
    expect(relErr(f.distanceM, (96 * 67 + 48 * 77) / 144)).toBeLessThanOrEqual(DET_TOL);
    const e = must(
      y.r.transports.find((t) => t.from === 'LR-060' && t.to === 'SM-1' && t.load === 'empty'),
      'LR-060 → SM-1',
    );
    // Leergut nimmt der zuerst haltende Zug mit (unabhängig von der Karte): 73 m bzw. 43 + 10 + 10 = 63 m
    expect(e.lt).toBe(144);
    expect(e.distanceM).toBeGreaterThanOrEqual(63);
    expect(e.distanceM).toBeLessThanOrEqual(73);
    checkEmpties(y);
  });
});

describe('Prüflauf 18 (a, b, d, f): Demo v1', () => {
  const cases: { name: string; s: () => Scenario; rep: number }[] = [
    {
      name: 'v1, W = 0, R = 8 h',
      s: () => short(structuredClone(loadDemoV1()), 0, 8 * 3600),
      rep: 0,
    },
    {
      name: 'v1, W = 0, R = 8 h, r = 1',
      s: () => short(structuredClone(loadDemoV1()), 0, 8 * 3600),
      rep: 1,
    },
    {
      name: 'v1 ohne Kalender und Störungen, W = 0, R = 12 h',
      s: () => short(withoutCalendar(withoutFailures(structuredClone(loadDemoV1()))), 0, 12 * 3600),
      rep: 2,
    },
    { name: 'FTS und Störungen, W = 0', s: () => stressed(0), rep: 0 },
    { name: 'FTS und Störungen, W = 0, r = 3', s: () => stressed(0), rep: 3 },
  ];
  it.each(cases)('$name', ({ s, rep }) => {
    const x = runProbed(s(), rep);
    checkAggregation(x);
    const checked = checkConservation(x);
    for (const o of ['STO-1', 'SM-1', 'BF-010', 'BF-020', 'LR-010']) expect(checked).toContain(o);
    checkEmpties(x);
    checkLowerBound(x);
  });

  it.each([
    { name: 'v1, W = 2 h', s: () => short(structuredClone(loadDemoV1()), 7200, 8 * 3600), rep: 0 },
    { name: 'FTS und Störungen, W = 2 h', s: () => stressed(7200), rep: 1 },
  ])('Einschwingphase über Zwischenstände: $name', ({ s, rep }) => {
    const x = runProbed(s(), rep);
    checkAggregation(x);
    checkConservation(x);
    checkEmpties(x);
  });

  it('Abdeckung des Störszenarios: Ersatzaufträge, Rücklagerung, Teillieferung, JIS, FTS, Verladung', () => {
    let replacements = 0;
    let returned = 0;
    let backorders = 0;
    let jis = 0;
    let jisEmpty = 0;
    let agv = 0;
    let loaded = 0;
    let stored = 0;
    for (const rep of [0, 3]) {
      const x = runProbed(stressed(0), rep);
      replacements += kpi(x.r, 'forklift.replacementOrders');
      returned += sum(x.p.returned.map((y) => y.lt));
      backorders += kpi(x.r, 'forklift.backorders');
      jis += x.p.jisDelivered;
      jisEmpty += x.p.jisTaken;
      agv += sum(x.r.transports.filter((t) => t.vehicleKind === 'agv').map((t) => t.lt));
      loaded += kpi(x.r, 'empties.loadedOutLT');
      stored += fullTo(x.r, 'STO-1');
    }
    expect(replacements).toBeGreaterThan(0);
    expect(returned).toBeGreaterThan(0);
    expect(backorders).toBeGreaterThan(0);
    expect(jis).toBeGreaterThan(0);
    expect(jisEmpty).toBeGreaterThan(0);
    expect(agv).toBeGreaterThan(0);
    expect(loaded).toBeGreaterThan(0);
    expect(stored).toBeGreaterThan(0);
  });
});

describe('Prüflauf 18 (e): Rückwirkungsfreiheit von Zwischenabfragen', () => {
  it('results() während des Laufs ändert weder Ereignisprotokoll noch Journal', () => {
    const s = stressed(3600);
    const a = newModel(s, 1, 0).run();
    const m = newModel(s, 1, 0);
    for (const t of [1800, 3600, 3600.5, 9000, 20_000]) {
      m.advance(t);
      m.results();
    }
    const b = m.run();
    expect(b.eventLogHash).toBe(a.eventLogHash);
    expect(b.eventCount).toBe(a.eventCount);
    expect(b.transports).toEqual(a.transports);
    expect(b.kpis).toEqual(a.kpis);
  });
});
