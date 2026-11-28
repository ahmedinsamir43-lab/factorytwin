import { readFileSync } from 'node:fs';
import type { Dist } from '../../../src/domain/schema/dist';
import type {
  ReorderPointPolicy,
  Scenario,
  VehicleType,
} from '../../../src/domain/schema/scenario';
import { parseScenarioJson } from '../../../src/io/scenario-json';
import type { FactoryModel } from '../../../src/sim/model/factory-model';
import { c, must } from './factory-reference';

/**
 * Hilfsfunktionen für die Validierung der Intralogistik (US-201 bis US-203, Prüflauf 6).
 *
 * Referenzgrößen (Weglängen, Fahr- und Umschlagzeiten) werden unabhängig vom Modellcode aus den
 * Szenariodaten hergeleitet: Der Staplerring des Demo-Szenarios v1 ist ein achsparalleles Rechteck
 * aus vier beidseitig befahrbaren Wegen; Andienpunkte werden auf den nächstgelegenen Punkt des
 * Rings projiziert (Annahme A-20), der Versatz wird nicht gefahren (wie in Prüflauf 2/3).
 */

export function loadDemoV1(): Scenario {
  const text = readFileSync(
    new URL('../../../scenarios/demo-cockpit.json', import.meta.url),
    'utf-8',
  );
  const r = parseScenarioJson(text);
  if (!r.ok) throw new Error(`Demo-Szenario v1 ungültig: ${JSON.stringify(r.issues)}`);
  return r.scenario;
}

export interface Pt {
  readonly x: number;
  readonly y: number;
}

/** Rechteckiger Staplerring aus den Wegen F-N, F-E, F-S, F-W (beidseitig befahrbar). */
export interface Ring {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly perimeter: number;
}

export function forkliftRing(s: Scenario): Ring {
  const ways = s.layout.ways.filter((w) => w.allowedVehicleKinds.includes('forklift'));
  if (ways.length !== 4) throw new Error('Staplerring aus 4 Wegen erwartet');
  for (const w of ways) {
    if (w.direction !== 'both') throw new Error(`Weg ${w.id} nicht beidseitig befahrbar`);
    if (w.speedLimitMps !== undefined) throw new Error(`Weg ${w.id} mit Geschwindigkeitsgrenze`);
  }
  const xs = ways.flatMap((w) => [w.from.x, w.to.x]);
  const ys = ways.flatMap((w) => [w.from.y, w.to.y]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  return { x0, x1, y0, y1, perimeter: 2 * (x1 - x0 + (y1 - y0)) };
}

/** Lage des ersten Andienpunkts eines Objekts (unrotierte Objekte). */
export function apPosition(s: Scenario, objectId: string, index = 0): Pt {
  const o = must(
    s.layout.objects.find((x) => x.id === objectId),
    objectId,
  );
  if (o.rotation !== 0) throw new Error(`${objectId}: nur unrotierte Objekte`);
  const ap = must(o.accessPoints[index], `Andienpunkt von ${objectId}`);
  return { x: o.rect.x + ap.local.x, y: o.rect.y + ap.local.y };
}

/** Projektion eines Punkts auf den Ring (nächstgelegener Punkt der vier Seiten). */
export function projectOnRing(r: Ring, p: Pt): Pt {
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const cands: Pt[] = [
    { x: clamp(p.x, r.x0, r.x1), y: r.y0 },
    { x: clamp(p.x, r.x0, r.x1), y: r.y1 },
    { x: r.x0, y: clamp(p.y, r.y0, r.y1) },
    { x: r.x1, y: clamp(p.y, r.y0, r.y1) },
  ];
  let best = must(cands[0], 'Kandidat');
  let bestD = Number.POSITIVE_INFINITY;
  for (const q of cands) {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** Bogenlängen-Koordinate eines Ringpunkts im Uhrzeigersinn ab der Ecke (x0, y0). */
function arc(r: Ring, p: Pt): number {
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  if (p.y === r.y0) return p.x - r.x0;
  if (p.x === r.x1) return w + (p.y - r.y0);
  if (p.y === r.y1) return w + h + (r.x1 - p.x);
  return 2 * w + h + (r.y1 - p.y);
}

/** Kürzeste Fahrstrecke zwischen zwei Andienpunkten auf dem beidseitig befahrbaren Ring. */
export function ringDistance(s: Scenario, fromObj: string, toObj: string): number {
  const r = forkliftRing(s);
  const a = arc(r, projectOnRing(r, apPosition(s, fromObj)));
  const b = arc(r, projectOnRing(r, apPosition(s, toObj)));
  const d = Math.abs(a - b);
  return Math.min(d, r.perimeter - d);
}

export function constValue(d: Dist | undefined, what: string): number {
  if (d?.kind !== 'const') throw new Error(`${what}: konstante Zeit erwartet`);
  return d.value;
}

export function forkliftType(s: Scenario): VehicleType {
  return must(
    s.catalog.vehicleTypes.find((t) => t.kind === 'forklift'),
    'Staplertyp',
  );
}

export function storageHandling(s: Scenario, id = 'STO-1'): Dist {
  const o = must(
    s.layout.objects.find((x) => x.id === id),
    id,
  );
  if (o.type !== 'storage') throw new Error(`${id} ist kein Lager`);
  return o.handlingTimeS;
}

/** Entfernt Störungen (US-205) an Stationen und Fahrzeugtypen für deterministische Referenzfälle. */
export function withoutFailures(s: Scenario): Scenario {
  for (const vt of s.catalog.vehicleTypes) delete vt.failure;
  for (const line of s.lines) for (const st of line.stations) delete st.failure;
  return s;
}

/** Entfernt Schichtkalender, Personal und Zuschläge (US-206, US-211): Dauerbetrieb ohne Personalbindung. */
export function withoutCalendar(s: Scenario): Scenario {
  delete s.calendar;
  delete s.personnel;
  delete s.economics;
  return s;
}

/** Referenzbasis der Minimalfälle: Demo v1 ohne Störungen, ohne Kalender und ohne Personal. */
export function referenceBase(): Scenario {
  return withoutCalendar(withoutFailures(structuredClone(loadDemoV1())));
}

/**
 * Minimalfall GLT-Bereitstellung im Doppelspiel: Nur Klimagerät 81-3001 an ST-020 (1 Stück je
 * Einheit, 1 Stück je GLT), Bestellpunktverfahren s = 2, Q = 1 aus STO-1, Leergut nach EMP-1,
 * ein Stapler, keine Anlieferung, Takt 600 s (Umlauf des Staplers < Takt, keine Warteschlange).
 */
export function gltMinimal(
  opts: {
    fleet?: readonly { id: string; home: string }[];
    warmUpS?: number;
    runLengthS?: number;
    loadTime?: Dist;
    storageHandlingTime?: Dist;
  } = {},
): Scenario {
  const s = referenceBase();
  s.bom = [{ productVariantId: '*', stationId: 'ST-020', partNo: '81-3001', qtyPerUnit: 1 }];
  must(
    s.parts.find((p) => p.partNo === '81-3001'),
    'Teil 81-3001',
  ).qtyPerContainer = 1;
  s.supply = s.supply.filter((p) => p.kind === 'reorderPoint' && p.partNo === '81-3001');
  const vt = forkliftType(s);
  const fleet = opts.fleet ?? [{ id: 'STA-1', home: 'AP-STO-1' }];
  s.fleet = [
    ...s.fleet.filter((v) => v.id === 'RZ-1'),
    ...fleet.map((f) => ({ id: f.id, typeId: vt.id, homeAccessPointId: f.home })),
  ];
  if (opts.loadTime) vt.loadTimePerLtS = opts.loadTime;
  if (opts.storageHandlingTime) {
    const sto = must(
      s.layout.objects.find((o) => o.id === 'STO-1'),
      'STO-1',
    );
    if (sto.type === 'storage') sto.handlingTimeS = opts.storageHandlingTime;
  }
  delete s.inbound;
  const line = must(s.lines[0], 'Linie');
  line.taktTimeS = 600;
  for (const st of line.stations) st.processTimeS = c(60);
  s.experiment = {
    ...s.experiment,
    warmUpS: opts.warmUpS ?? 0,
    runLengthS: opts.runLengthS ?? 4 * 3600,
  };
  return s;
}

/**
 * Minimalfall Wareneingang: keine Linienentnahme, Anlieferung von `units` LE Klimageräte
 * (1 GLT je LE) je LKW über DOCK-1 nach STO-1 mit konstanter Ankunftszeit.
 */
export function inboundMinimal(opts: {
  doors: number;
  arrivals: readonly number[];
  units: number;
  forklifts?: number;
  periodS?: number;
  warmUpS?: number;
  runLengthS?: number;
  delayS?: Dist;
  /** Sachnummer je LKW (Standard: Klimagerät 81-3001 für alle). */
  partNos?: readonly string[];
  /** Torzuschlag je LKW (Standard hier: 0 s), Entladezeit je LE (Standard 60 s), Stapler je Tor. */
  truckOverheadS?: Dist;
  unloadTimePerUnitS?: Dist;
  forkliftsPerDoor?: number;
  /** Lagerkapazität in LE (Standard hier: so groß, dass sie nicht wirkt). */
  capacityLE?: number;
  dispatch?: 'fcfs' | 'linePriority';
}): Scenario {
  const s = referenceBase();
  s.bom = [];
  s.supply = s.supply.filter((p) => p.kind === 'unlimited');
  const vt = forkliftType(s);
  s.fleet = [
    ...s.fleet.filter((v) => v.id === 'RZ-1'),
    ...Array.from({ length: opts.forklifts ?? 1 }, (_x, i) => ({
      id: `STA-${String(i + 1)}`,
      typeId: vt.id,
      homeAccessPointId: 'AP-STO-1',
    })),
  ];
  const dock = must(
    s.layout.objects.find((o) => o.id === 'DOCK-1'),
    'DOCK-1',
  );
  if (dock.type === 'dock') {
    dock.doors = opts.doors;
    dock.truckOverheadS = opts.truckOverheadS ?? c(0);
    dock.unloadTimePerUnitS = opts.unloadTimePerUnitS ?? c(60);
    dock.forkliftsPerDoor = opts.forkliftsPerDoor ?? 1;
  }
  const sto = must(
    s.layout.objects.find((o) => o.id === 'STO-1'),
    'STO-1',
  );
  if (sto.type === 'storage') sto.capacityLT = opts.capacityLE ?? 100_000;
  s.control = { forkliftDispatch: opts.dispatch ?? 'fcfs' };
  s.inbound = {
    callOff: 'fixed',
    windows: opts.arrivals.map((t, i) => ({
      id: `LKW-T${String(i)}`,
      dockId: 'DOCK-1',
      storageId: 'STO-1',
      startS: t,
      periodS: opts.periodS ?? 86_400,
      delayS: opts.delayS ?? c(0),
      load: [{ partNo: opts.partNos?.[i] ?? '81-3001', units: opts.units, containersPerUnit: 1 }],
    })),
  };
  s.experiment = {
    ...s.experiment,
    warmUpS: opts.warmUpS ?? 0,
    runLengthS: opts.runLengthS ?? 4 * 3600,
  };
  return s;
}

// ------------------------------------------------------------------------------------------
// White-box-Zugriff (nur lesend bzw. beobachtend)
//
// Bestand unterwegs (WE-Zone, Stapler, Kommissionierung, Zug) und der Aufenthaltsort einzelner Karten
// sind über die öffentliche Schnittstelle nicht beobachtbar (Hinweis V-9 aus Prüflauf 4 besteht fort).
// Für die Erhaltungssätze über die ganze Kette werden daher interne Felder gelesen. Die Struktur
// entspricht src/sim/model/factory-model.ts und intralogistics.ts zum Commit f045278.

export interface CardView {
  readonly partNo: string;
  readonly slotKey: string;
  readonly smKey: string | undefined;
}
export interface SlotView {
  readonly partNo: string;
  readonly qtyPerContainer: number;
  readonly maxFullLT: number;
  readonly unlimited: boolean;
  readonly fullLT: number;
  readonly openPcs: number;
  readonly emptyLT: number;
  readonly receivedPcs: number;
  readonly consumedPcs: number;
  readonly initialPcs: number;
}
export interface TuggerView {
  readonly mailbox: ReadonlyMap<string, readonly CardView[]>;
  readonly collected: readonly CardView[];
  readonly pickQueue: readonly CardView[];
  readonly prepared: readonly CardView[];
  readonly onBoardFull: readonly CardView[];
}
export interface PickerView {
  readonly job: { readonly ri: number; readonly card: CardView } | undefined;
}
export interface PolicyView {
  readonly policy: ReorderPointPolicy;
  readonly targetKey: string;
  readonly onOrder: number;
  readonly perTransport: number;
}
export interface OrderView {
  readonly kind: 'replenish' | 'unload' | 'truckUnload';
  readonly targetKey: string;
  readonly sourceKey?: string;
  readonly qtyLT: number;
  readonly policy?: PolicyView;
  readonly superseded?: boolean;
}
export interface ForkliftView {
  readonly order: OrderView | undefined;
  readonly carrying: number;
  readonly plan: readonly { readonly kind: string }[];
  readonly unloaded: { readonly partNo: string; readonly containers: number } | undefined;
}
export interface TruckView {
  readonly docked: number | undefined;
  readonly load: readonly {
    readonly partNo: string;
    readonly units: number;
    readonly containersPerUnit: number;
  }[];
  readonly pending: readonly { readonly partNo: string; readonly containers: number }[];
}
export interface LogisticsView {
  readonly forklifts: readonly ForkliftView[];
  readonly policies: ReadonlyMap<string, PolicyView>;
  readonly queue: readonly OrderView[];
  readonly trucks: ReadonlyMap<number, TruckView>;
  readonly nextTruckId: number;
  readonly nextOrderId: number;
  readonly consumedSinceCallOff: ReadonlyMap<string, number>;
  readonly storages: ReadonlyMap<string, { readonly perLE: ReadonlyMap<string, number> }>;
  checkReorder: (key: string) => void;
  onTruckArrival: (wi: number) => void;
}
export interface ModelView {
  readonly slots: ReadonlyMap<string, SlotView>;
  readonly tuggers: readonly TuggerView[];
  readonly pickers: readonly PickerView[];
  readonly logistics: LogisticsView;
}

export function internals(m: FactoryModel): ModelView {
  const v = m as unknown as Partial<ModelView>;
  if (
    !(v.slots instanceof Map) ||
    !Array.isArray(v.tuggers) ||
    !Array.isArray(v.pickers) ||
    typeof v.logistics !== 'object' ||
    !(v.logistics.trucks instanceof Map) ||
    !Array.isArray(v.logistics.queue)
  )
    throw new Error('Interne Struktur des Fabrikmodells hat sich geändert (White-box-Zugriff)');
  return v as ModelView;
}

/** Karten eines Regelkreises an allen Orten außerhalb des Linienregals. */
export function cardsInPipeline(v: ModelView, slotKey: string): number {
  let n = 0;
  const count = (cards: readonly CardView[]) => cards.filter((x) => x.slotKey === slotKey).length;
  for (const t of v.tuggers) {
    for (const box of t.mailbox.values()) n += count(box);
    n += count(t.collected) + count(t.pickQueue) + count(t.prepared) + count(t.onBoardFull);
  }
  for (const pk of v.pickers) if (pk.job?.card.slotKey === slotKey) n++;
  return n;
}

/** Karten mit Ware aus einem bestandsgeführten Supermarkt zwischen Entnahme und Anlieferung. */
export function tuggerGoods(v: ModelView): CardView[] {
  const out: CardView[] = [];
  const fromSm = (c: CardView) => {
    const sm = c.smKey ? v.slots.get(c.smKey) : undefined;
    if (sm && !sm.unlimited) out.push(c);
  };
  for (const t of v.tuggers) for (const c of [...t.prepared, ...t.onBoardFull]) fromSm(c);
  for (const pk of v.pickers) if (pk.job) fromSm(pk.job.card);
  return out;
}

/**
 * Ladungsträger zwischen LKW-Ankunft und Einlagerung je Sachnummer: auf wartenden bzw. angedockten
 * LKW, in der Entladung, in der WE-Zone (Einlagerauftrag offen) und auf dem Stapler zum Lager.
 */
export function inboundPipeline(v: ModelView): Map<string, number> {
  const out = new Map<string, number>();
  const add = (pn: string, n: number) => out.set(pn, (out.get(pn) ?? 0) + n);
  for (const t of v.logistics.trucks.values()) {
    if (t.docked === undefined)
      for (const l of t.load) add(l.partNo, l.units * l.containersPerUnit);
    else for (const le of t.pending) add(le.partNo, le.containers);
  }
  const partOf = (o: OrderView) => o.targetKey.slice(o.targetKey.indexOf('/') + 1);
  for (const o of v.logistics.queue) if (o.kind === 'unload') add(partOf(o), o.qtyLT);
  for (const f of v.logistics.forklifts) {
    if (f.unloaded) add(f.unloaded.partNo, f.unloaded.containers);
    const o = f.order;
    if (o?.kind !== 'unload') continue;
    if (f.plan.some((x) => x.kind === 'load')) add(partOf(o), o.qtyLT);
    else add(partOf(o), f.carrying);
  }
  return out;
}

/** Zählt die Ladung jedes neu angekommenen LKW (Ladungsträger je Sachnummer). */
export function recordArrivals(v: ModelView): Map<string, number> {
  const arrived = new Map<string, number>();
  const lg = v.logistics;
  const orig = lg.onTruckArrival;
  lg.onTruckArrival = (wi: number) => {
    const before = lg.nextTruckId;
    orig.call(lg, wi);
    for (let id = before; id < lg.nextTruckId; id++) {
      const t = lg.trucks.get(id);
      if (!t) throw new Error(`LKW ${String(id)} nicht gefunden`);
      for (const l of t.load)
        arrived.set(l.partNo, (arrived.get(l.partNo) ?? 0) + l.units * l.containersPerUnit);
    }
  };
  return arrived;
}
