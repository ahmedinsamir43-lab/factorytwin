import type { VehicleKind, WayGraph } from '../../domain/layout/way-graph';
import type { Dist } from '../../domain/schema/dist';
import type {
  InboundWindow,
  JisPolicy,
  ReorderPointPolicy,
  Scenario,
  VehicleType,
} from '../../domain/schema/scenario';
import { sample } from '../core/distributions';
import type { RngStreams, Xoshiro128ss } from '../core/rng';
import type { Simulator } from '../core/simulator';
import { StateTimer, type StatsRegistry, Tally, TimeWeighted } from '../core/stats';
import { RouteTable } from '../routing/shortest-path';
import { replanDrives } from '../routing/astar';
import type { TrafficControl } from '../routing/traffic';
import {
  Breakdown,
  freezeMotion,
  resumeMotion,
  vehicleBusy,
  vehicleUtilization,
  type PauseKind,
} from './breakdown';
import type { ModelEvent, Motion, VehicleState } from './events';
import { dispatchFull, receiveFull, takeEmpties, type SlotState } from './material';

/**
 * Intralogistik ab Wareneingang (US-201 bis US-203): LKW-Anlieferung in Zeitfenstern über Tore,
 * Einlagerung, Bestellpunktverfahren (s, Q) für GLT-Bereitstellung und Supermarkt-Nachschub,
 * Staplerpool mit Disposition FCFS an das nächstgelegene freie Fahrzeug, Doppelspiel mit Leergut.
 */

export interface LogisticsHost {
  readonly sim: Simulator<ModelEvent>;
  readonly scenario: Scenario;
  readonly graph: WayGraph;
  readonly streams: RngStreams;
  readonly stats: StatsRegistry;
  /** Gemeinsame Segmentreservierung aller Fahrzeuge (US-204). */
  readonly traffic: TrafficControl;
  /** Hinterlegt die Fortsetzung nach Zuteilung eines Wegsegments. */
  registerResume(agent: string, resume: () => void): void;
  /** Meldet Vorrang und Neuplanung eines Fahrzeugs für die Deadlock-Auflösung an (US-213). */
  registerReroute(
    agent: string,
    priority: () => number,
    replan: (blockedEdge: number) => boolean,
  ): void;
  /** Meldet das Störungsmodell eines Fahrzeugs an (US-205). */
  registerBreakdown(res: string, bd: Breakdown): void;
  /** Ein Fahrzeug ist ausgefallen: Wegsegment nach Bergezeit freigeben (A-40). */
  vehicleFailed(agent: string, widthM: number): void;
  /** JIS-Gestell am Verbauort abgestellt (US-208). */
  jisDelivered(supply: number, rack: number): void;
  /** Leergestell am Verbauort aufnehmen; liefert die Anzahl (0 oder 1). */
  jisTakeEmpty(supply: number): number;
  slot(key: string): SlotState | undefined;
  /** Abgeschlossene Bewegung von Ladungsträgern ins Transportjournal buchen (US-305). */
  recordTransport(
    fromAp: string,
    toAp: string,
    load: 'full' | 'empty',
    vehicleKind: string,
    lt: number,
  ): void;
  /** Nach jeder Bestandsänderung eines Platzes (Statistik, wartende Stationen, Kommissionierung). */
  stockChanged(key: string): void;
}

const keyOf = (objectId: string, partNo: string) => `${objectId}/${partNo}`;

interface PolicyRt {
  readonly policy: ReorderPointPolicy;
  readonly targetKey: string;
  readonly sourceKey: string;
  readonly fromAp: string;
  readonly toAp: string;
  readonly emptiesAp: string | undefined;
  readonly emptiesId: string | undefined;
  readonly sourceHandling: Dist;
  readonly perTransport: number;
  onOrder: number;
}

interface TruckLoad {
  readonly partNo: string;
  readonly units: number;
  readonly containersPerUnit: number;
}

interface Truck {
  readonly id: number;
  readonly window: number;
  readonly arrived: number;
  docked: number | undefined;
  unitsLeft: number;
  /** Ladung dieses LKW (beim Abruf nach Verbrauch zum Ankunftszeitpunkt bestimmt). */
  readonly load: readonly TruckLoad[];
  /** Torzuschlag dieses LKW (beim Andocken gezogen). */
  overheadS: number;
  /** Rückverladung (US-210): noch freizugebende und laufende Leergutaufträge. */
  emptiesToRelease: number;
  emptiesInFlight: number;
  /** Noch nicht entladene Ladeeinheiten. */
  readonly pending: { readonly partNo: string; readonly containers: number }[];
}

/** Am Tor entladene LE in der WE-Bereitstellzone, wartend auf Einlagerung (A-35). */
interface UnloadedLE {
  readonly truck: Truck;
  readonly partNo: string;
  readonly containers: number;
}

interface DockRt {
  readonly doors: number;
  readonly perDoor: number;
  /** Leer-LT je Spiel bei der Rückverladung (Stapel, A-57). */
  readonly emptiesPerTrip: number;
  /** Beladezeit je Leergutspiel im Auflieger (A-57). */
  readonly emptiesLoadTime: Dist;
  readonly unloadTime: Dist;
  readonly overhead: Dist;
  inUse: number;
  readonly waiting: Truck[];
}

interface StorageRt {
  readonly capacityLE: number;
  /** Ladungsträger je Ladeeinheit und Sachnummer (aus den Anlieferungen, sonst 1). */
  readonly perLE: Map<string, number>;
  /** Sachnummern der Fensterladungen: Umfang des Abrufs nach Verbrauch (A-31, V-30). */
  readonly consumptionParts: ReadonlySet<string>;
  readonly keys: readonly string[];
  /** Disponierte, noch nicht eingelagerte Entladeaufträge (je 1 LE). */
  inbound: number;
  readonly fill: TimeWeighted;
}

interface Order {
  readonly id: number;
  /** replenish: Nachschub; unload: Einlagerung aus der WE-Zone; truckUnload: Entladung am Tor. */
  readonly kind: 'replenish' | 'unload' | 'truckUnload' | 'jisRack' | 'jisEmpty' | 'emptiesOut';
  /** Leergutplatz, an dem das Leergut abgegeben wird bzw. für die Rückverladung abgeholt wird. */
  readonly emptiesId?: string;
  /** JIS-Gestell (US-208): Versorgung und Gestell-ID. */
  readonly jis?: { readonly supply: number; readonly rack: number };
  readonly fromAp: string;
  readonly toAp: string;
  readonly targetKey: string;
  readonly qtyLT: number;
  readonly created: number;
  readonly sourceKey?: string;
  readonly sourceHandling?: Dist;
  readonly targetHandling?: Dist;
  readonly policy?: PolicyRt;
  /** Durch Ersatzauftrag ersetzt: Die Ladung geht nach der Reparatur ins Lager zurück (A-40). */
  superseded?: boolean;
  readonly truck?: Truck;
  readonly emptiesAp?: string;
  /** Ziel-Lager bei Entladeaufträgen (Kapazitätsprüfung in LE). */
  readonly storageId?: string;
}

type Step =
  | { readonly kind: 'drive'; readonly edge: number }
  | { readonly kind: 'load' }
  | { readonly kind: 'unload' }
  | { readonly kind: 'unloadLE' }
  | { readonly kind: 'returnToSource' }
  | { readonly kind: 'pickEmpty' }
  | { readonly kind: 'dropEmpty' };

interface ForkliftRt {
  readonly id: string;
  readonly index: number;
  readonly type: VehicleType;
  readonly rng: Xoshiro128ss;
  atAp: string;
  order: Order | undefined;
  plan: Step[];
  carrying: number;
  carryingEmpty: number;
  state: VehicleState;
  readonly timer: StateTimer<VehicleState>;
  motion: Motion | undefined;
  position: { x: number; y: number };
  distanceLoadedM: number;
  distanceEmptyM: number;
  /** Am Tor entladene LE, die nach Abschluss des Schritts in die WE-Zone übergeht. */
  unloaded: UnloadedLE | undefined;
  /** Leer-GLT, das nach Abschluss des Schritts auf dem Shuttle verladen ist (US-210, V-23). */
  loadedOnto: { readonly truck: Truck; readonly emptiesId: string | undefined } | undefined;
  readonly bd: Breakdown;
  /** Fahrer:in zugeordnet (US-211). */
  staffed: boolean;
  wasDown: boolean;
  frozenEnd: { x: number; y: number } | undefined;
}

export interface ForkliftSnapshot {
  readonly id: string;
  /** Stapler oder FTS (US-212). */
  readonly kind: 'forklift' | 'agv';
  readonly state: VehicleState;
  readonly x: number;
  readonly y: number;
  readonly motion: Motion | undefined;
  /** Volle Ladungsträger an Bord. */
  readonly carrying: number;
  /** Leere Ladungsträger an Bord (Doppelspiel). */
  readonly carryingEmpty: number;
}

export class Intralogistics {
  private readonly policies = new Map<string, PolicyRt>();
  private readonly forklifts: ForkliftRt[] = [];
  private readonly queue: Order[] = [];
  private readonly reserved = new Map<string, number>();
  private readonly docks = new Map<string, DockRt>();
  private readonly storages = new Map<string, StorageRt>();
  private readonly trucks = new Map<number, Truck>();
  private readonly linePriority: boolean;
  private readonly callOffConsumption: boolean;
  /**
   * Lieferabruf (US-405, A-80), je Sachnummer wirksam: Ende des Abrufs als geplanter Zeitpunkt der
   * letzten belegten Zeitfensterwiederholung über alle Zeitfenster. Bis dahin liefert für diese
   * Sachnummer nur der Abruf; alle anderen Sachnummern bleiben bei ihrer Anlieferung.
   */
  private readonly callOffUntil = new Map<string, number>();
  /** Abrufmengen je „Zeitfenster-Index|Wiederholung“ (1-basiert). */
  private readonly callOffLoads = new Map<string, TruckLoad[]>();
  /** Abrufmengen ausgefallener Wiederholungen außerhalb der Schicht, je Zeitfenster-Index (H-40). */
  private readonly callOffCarry = new Map<number, TruckLoad[]>();
  /** Wiederholungen, die nicht anfahren, weil der Abruf ihre Ladung leert (H-41). */
  private trucksCancelledCallOff = 0;
  /** Aus schichtfreier Zeit auf die nächste Wiederholung übertragene Abrufmengen in LE (H-40). */
  private callOffCarriedUnits = 0;
  /** Teillieferungen mit Rückstandsauftrag (V-11). */
  private backorders = 0;
  /** Wareneingangspersonal als Pool (US-211); ohne Besetzungsregel je Tor eine Kraft. */
  private readonly receivers: {
    readonly index: number;
    readonly bd: Breakdown;
    truck: number | undefined;
    staffed: boolean;
  }[] = [];
  private readonly receiveQueue: Truck[] = [];
  private readonly receiversBusy: TimeWeighted;
  private paused: PauseKind | undefined;
  private trucksSkipped = 0;
  private replacements = 0;
  private jisArrived = 0;
  /** Leergutplätze mit Bestand (US-210). */
  private readonly empties = new Map<
    string,
    { stock: number; reserved: number; readonly capacity: number; readonly fill: TimeWeighted }
  >();
  private emptiesLoaded = 0;
  private emptiesToArea = 0;
  /** Offene Zustellungen und Abholungen je JIS-Versorgung, die ein Leergestell mitnehmen. */
  private readonly jisOpenPickups = new Map<number, number>();
  /** Ausgelagerte Ladungsträger je Lagerplatz seit dem letzten Abruf. */
  private readonly consumedSinceCallOff = new Map<string, number>();
  /** LE in der WE-Bereitstellzone (alle Tore). */
  private readonly staging: TimeWeighted;
  /** Durchlaufzeit der Nachschubaufträge an die Linie (Vorrangklasse 0). */
  private readonly lineLeadTime: Tally;
  private readonly windowRng: Xoshiro128ss[] = [];
  private readonly windowCount: number[] = [];
  /** Routentabellen je Fahrzeugart des Transportpools. */
  private readonly routeTables = new Map<VehicleKind, RouteTable>();
  private nextOrderId = 0;
  private nextTruckId = 0;
  // Kennzahlen im Auswertungszeitraum
  private ordersDone = 0;
  private readonly orderLeadTime: Tally;
  private readonly dockWait: Tally;
  private readonly truckDwell: Tally;
  private trucksArrived = 0;
  private emptiesDelivered = 0;
  readonly edgePasses = new Map<number, number>();
  /** Durchfahrten je Fahrzeugart und Kante für das Spaghetti-Diagramm (US-304). */
  readonly edgePassesByKind = new Map<string, Map<number, number>>();

  constructor(private readonly host: LogisticsHost) {
    const s = host.scenario;
    this.orderLeadTime = host.stats.register(new Tally());
    this.dockWait = host.stats.register(new Tally());
    this.truckDwell = host.stats.register(new Tally());
    this.staging = host.stats.register(new TimeWeighted(0));
    this.lineLeadTime = host.stats.register(new Tally());
    this.receiversBusy = host.stats.register(new TimeWeighted(0));
    const objects = new Map(s.layout.objects.map((o) => [o.id, o]));
    const ap = (id: string): string => {
      const a = objects.get(id)?.accessPoints[0]?.id;
      if (!a) throw new Error(`Objekt ${id} hat keinen Andienpunkt für Stapler`);
      return a;
    };
    const types = new Map(s.catalog.vehicleTypes.map((t) => [t.id, t]));
    s.fleet.forEach((v) => {
      const type = types.get(v.typeId);
      // Transportpool aus Staplern und FTS (US-212)
      if (type?.kind !== 'forklift' && type?.kind !== 'agv') return;
      const home = host.graph.accessPoints.get(v.homeAccessPointId);
      const index = this.forklifts.length;
      const bd = new Breakdown(
        host.sim,
        type.failure,
        host.streams.stream(`failure/${v.id}`),
        v.id,
        {
          onSuspend: () => {
            const f = this.forklifts[index];
            if (f) freezeMotion(f, host.sim.now);
          },
          onResume: (rest) => {
            const f = this.forklifts[index];
            if (f) resumeMotion(f, host.sim.now, rest);
          },
          onStatus: () => {
            const f = this.forklifts[index];
            if (!f) return;
            f.timer.set(host.sim.now, f.bd.display(f.state));
            host.traffic.setHeld(f.id, f.bd.held);
            if (f.bd.down && !f.wasDown) this.onForkliftFailed(f);
            f.wasDown = f.bd.down;
          },
        },
      );
      host.registerBreakdown(v.id, bd);
      this.forklifts.push({
        id: v.id,
        index: this.forklifts.length,
        type,
        rng: host.streams.stream(`handling/${v.id}`),
        atAp: v.homeAccessPointId,
        order: undefined,
        plan: [],
        carrying: 0,
        carryingEmpty: 0,
        state: 'idle',
        timer: host.stats.register(new StateTimer<VehicleState>(0, 'idle')),
        motion: undefined,
        position: home ? { ...home.position } : { x: 0, y: 0 },
        distanceLoadedM: 0,
        distanceEmptyM: 0,
        unloaded: undefined,
        loadedOnto: undefined,
        bd,
        staffed: true,
        wasDown: false,
        frozenEnd: undefined,
      });
    });
    this.linePriority = (s.control?.forkliftDispatch ?? 'linePriority') === 'linePriority';
    this.callOffConsumption = s.inbound?.callOff === 'consumption';
    const sched = s.inbound?.callOffSchedule;
    if (sched) {
      const windows = s.inbound?.windows ?? [];
      const index = new Map(windows.map((w, i) => [w.id, i]));
      for (const l of sched.lines) {
        const wi = index.get(l.windowId);
        const w = wi === undefined ? undefined : windows[wi];
        if (wi === undefined || !w) continue;
        const planned = w.startS + (l.occurrence - 1) * w.periodS;
        this.callOffUntil.set(l.partNo, Math.max(this.callOffUntil.get(l.partNo) ?? 0, planned));
        const key = `${String(wi)}|${String(l.occurrence)}`;
        const list = this.callOffLoads.get(key) ?? [];
        list.push({ partNo: l.partNo, units: l.units, containersPerUnit: l.containersPerUnit });
        this.callOffLoads.set(key, list);
      }
    }
    for (const f of this.forklifts) {
      host.traffic.register({ id: f.id, lengthM: f.type.lengthM });
      host.registerResume(f.id, () => {
        this.next(f.index);
      });
      host.registerReroute(
        f.id,
        () => (f.carrying > 0 ? 1 : 0),
        (blocked) =>
          replanDrives(
            f.plan,
            (st) => (st.kind === 'drive' ? st.edge : undefined),
            (edge) => ({ kind: 'drive' as const, edge }),
            host.graph,
            f.type.kind,
            blocked,
          ),
      );
    }
    for (const f of this.forklifts) {
      if (!this.routeTables.has(f.type.kind))
        this.routeTables.set(f.type.kind, new RouteTable(host.graph, f.type.kind));
    }
    const containerClass = new Map(s.catalog.containerTypes.map((c) => [c.id, c.class]));
    const partClass = (partNo: string) =>
      containerClass.get(s.parts.find((p) => p.partNo === partNo)?.containerTypeId ?? '');
    for (const p of s.supply) {
      if (p.kind !== 'reorderPoint') continue;
      const src = objects.get(p.sourceId);
      const fork = this.forklifts[0];
      if (!fork) throw new Error('Bestellpunktverfahren ohne Stapler');
      const rt: PolicyRt = {
        policy: p,
        targetKey: keyOf(p.pointOfUseId, p.partNo),
        sourceKey: keyOf(p.sourceId, p.partNo),
        fromAp: ap(p.sourceId),
        toAp: this.forkliftAp(p.pointOfUseId),
        emptiesAp: p.emptiesToId ? ap(p.emptiesToId) : undefined,
        emptiesId: p.emptiesToId,
        sourceHandling: src?.type === 'storage' ? src.handlingTimeS : { kind: 'const', value: 0 },
        // GLT einzeln je Fahrt (Kapazität des Staplers), KLT als eine Palette je Auftrag (Annahme A-29)
        perTransport: partClass(p.partNo) === 'GLT' ? fork.type.capacity.amount : p.orderQtyLT,
        onOrder: 0,
      };
      this.policies.set(rt.targetKey, rt);
    }
    for (const o of s.layout.objects) {
      if (o.type === 'dock') {
        this.docks.set(o.id, {
          doors: o.doors,
          perDoor: o.forkliftsPerDoor ?? 1,
          emptiesPerTrip: o.emptiesPerTrip ?? 1,
          emptiesLoadTime: o.emptiesLoadTimeS ??
            o.unloadTimePerUnitS ?? { kind: 'const', value: 60 },
          unloadTime: o.unloadTimePerUnitS ?? { kind: 'const', value: 60 },
          overhead: o.truckOverheadS ?? { kind: 'const', value: 600 },
          inUse: 0,
          waiting: [],
        });
      }
      if (o.type === 'storage') {
        const perLE = new Map<string, number>();
        for (const w of s.inbound?.windows ?? []) {
          if (w.storageId !== o.id) continue;
          for (const l of w.load)
            if (!perLE.has(l.partNo)) perLE.set(l.partNo, l.containersPerUnit);
        }
        // Sachnummern nur aus dem Lieferabruf erweitern `perLE` (Lagerbelegung in LE), werden aber
        // nach ihrem letzten Abruftermin nicht nach Verbrauch nachbestellt (V-30).
        const consumptionParts = new Set(perLE.keys());
        for (const l of s.inbound?.callOffSchedule?.lines ?? []) {
          const w = s.inbound?.windows.find((x) => x.id === l.windowId);
          if (w?.storageId === o.id && !perLE.has(l.partNo))
            perLE.set(l.partNo, l.containersPerUnit);
        }
        const st: StorageRt = {
          capacityLE: o.capacityLT,
          perLE,
          consumptionParts,
          keys: o.slots.map((sl) => keyOf(o.id, sl.partNo)),
          inbound: 0,
          fill: host.stats.register(new TimeWeighted(0)),
        };
        this.storages.set(o.id, st);
      }
    }
    for (const id of this.storages.keys()) this.updateFill(id);
    for (const o of s.layout.objects) {
      if (o.type === 'emptiesArea')
        this.empties.set(o.id, {
          stock: 0,
          reserved: 0,
          capacity: o.capacityLT,
          fill: host.stats.register(new TimeWeighted(0)),
        });
    }
    const doors = [...this.docks.values()].reduce((a, d) => a + d.doors, 0);
    this.ensureReceivers(doors);
    (s.inbound?.windows ?? []).forEach((w, i) => {
      this.windowRng.push(host.streams.stream(`inbound/${w.id}`));
      this.windowCount.push(0);
      this.scheduleTruck(i);
    });
  }

  /** Andienpunkt für Stapler: bei GLT-Bereitstellflächen der erste, beim Supermarkt der letzte (Nordseite). */
  private forkliftAp(objectId: string): string {
    const obj = this.host.scenario.layout.objects.find((o) => o.id === objectId);
    const aps = obj?.accessPoints ?? [];
    const reachable = aps.filter((a) => this.host.graph.accessPoints.get(a.id)?.node !== undefined);
    const pick =
      reachable.find((a) => {
        const node = this.host.graph.accessPoints.get(a.id)?.node;
        return (
          node !== undefined &&
          (this.host.graph.outgoing[node] ?? []).some((e) =>
            this.host.graph.edges[e]?.allowed.some((k) => k === 'forklift' || k === 'agv'),
          )
        );
      }) ?? reachable[0];
    if (!pick) throw new Error(`Objekt ${objectId} hat keinen Andienpunkt`);
    return pick.id;
  }

  // ------------------------------------------------------------ Bestellpunktverfahren

  /** Prüft nach einer Entnahme, ob der Bestellpunkt erreicht ist. */
  checkReorder(key: string): void {
    const pol = this.policies.get(key);
    const slot = this.host.slot(key);
    if (!pol || !slot) return;
    // Auslösung bei Unterschreiten des Bestellpunkts: Bestandsposition (volle LT + offene Bestellungen)
    // < s. Der angebrochene Behälter zählt nicht; s = 1, Q = 1 entspricht dem Zweibehälterprinzip (V-13).
    while (slot.fullLT + pol.onOrder < pol.policy.reorderPointLT) {
      let remaining = pol.policy.orderQtyLT;
      pol.onOrder += remaining;
      while (remaining > 0) {
        const qty = Math.min(remaining, pol.perTransport);
        remaining -= qty;
        this.enqueue({
          id: this.nextOrderId++,
          kind: 'replenish',
          fromAp: pol.fromAp,
          toAp: pol.toAp,
          targetKey: pol.targetKey,
          qtyLT: qty,
          created: this.host.sim.now,
          sourceKey: pol.sourceKey,
          sourceHandling: pol.sourceHandling,
          policy: pol,
          ...(pol.emptiesAp ? { emptiesAp: pol.emptiesAp } : {}),
          ...(pol.emptiesId ? { emptiesId: pol.emptiesId } : {}),
        });
      }
    }
  }

  /** Nach Wareneingang im Lager: auf Bestand wartende Aufträge erneut disponieren. */
  storageReceived(): void {
    this.dispatch();
  }

  // ------------------------------------------------------------ LKW und Tore

  private scheduleTruck(wi: number): void {
    const w = this.host.scenario.inbound?.windows[wi];
    const rng = this.windowRng[wi];
    const k = this.windowCount[wi];
    if (!w || !rng || k === undefined) return;
    const delay = w.delayS ? sample(w.delayS, rng) : 0;
    // Geplanter Lieferverzug für diese Wiederholung (US-209)
    const extra = (this.host.scenario.disruptions ?? []).reduce(
      (a, d) =>
        d.kind === 'supplierDelay' && d.inboundWindowId === w.id && d.occurrence === k + 1
          ? a + d.extraDelayS
          : a,
      0,
    );
    const at = Math.max(this.host.sim.now, w.startS + k * w.periodS + delay + extra);
    this.windowCount[wi] = k + 1;
    this.host.sim.scheduleAt(at, { k: 'truckArrival', window: wi });
  }

  /**
   * Abruf nach Verbrauch: je Sachnummer die seit dem letzten Abruf ausgelagerten Ladungsträger,
   * aufgerundet auf volle LE; die Mehrmenge wird beim nächsten Abruf abgezogen (A-31).
   */
  private callOff(
    w: InboundWindow,
  ): { partNo: string; units: number; containersPerUnit: number }[] {
    // Jeder Abruf umfasst alle Sachnummern des Lagers, die über die Zeitfenster angeliefert werden;
    // sonst würden Langsamdreher, die nur in wenigen Fenstern stehen, stundenlang nicht nachgeliefert.
    const st = this.storages.get(w.storageId);
    const parts = [...(st?.perLE ?? [])].filter(([p]) => st?.consumptionParts.has(p) === true);
    return parts.map(([partNo, containersPerUnit]) => {
      const key = keyOf(w.storageId, partNo);
      const acc = this.consumedSinceCallOff.get(key) ?? 0;
      // Aufrunden auf volle LE; die Überlieferung wird als Guthaben mit dem nächsten Abruf verrechnet.
      const units = acc > 0 ? Math.ceil(acc / containersPerUnit) : 0;
      this.consumedSinceCallOff.set(key, acc - units * containersPerUnit);
      return { partNo, units, containersPerUnit };
    });
  }

  onTruckArrival(wi: number): void {
    const w = this.host.scenario.inbound?.windows[wi];
    if (!w) return;
    // Wiederholung dieser Ankunft (1-basiert), bevor die nächste geplant wird
    const occurrence = this.windowCount[wi] ?? 0;
    this.scheduleTruck(wi);
    // Außerhalb der Schichten fährt der Shuttle nicht; der Verbrauch wird mit dem nächsten Abruf
    // geliefert (A-44).
    if (this.paused === 'offShift') {
      this.trucksSkipped++;
      // Abrufmengen verfallen nicht, sondern kommen mit der nächsten Wiederholung des Fensters
      // innerhalb der Schicht (H-40, A-80).
      const due = (this.callOffLoads.get(`${String(wi)}|${String(occurrence)}`) ?? []).filter(
        (l) => l.units > 0,
      );
      if (due.length > 0) {
        this.callOffCarry.set(wi, [...(this.callOffCarry.get(wi) ?? []), ...due]);
        this.callOffCarriedUnits += due.reduce((a, l) => a + l.units, 0);
      }
      return;
    }
    const base = this.callOffConsumption ? this.callOff(w) : w.load;
    let load = base;
    if (this.callOffUntil.size > 0) {
      // Lieferabruf je Sachnummer (US-405, A-80): bis zum letzten Abruftermin ersetzt er für die
      // abgerufenen Sachnummern die bisherige Anlieferung; beim Abruf nach Verbrauch gilt deren
      // Verbrauch damit als abgerufen. Alle übrigen Sachnummern bleiben unverändert.
      const planned = w.startS + (occurrence - 1) * w.periodS;
      const active = (partNo: string) => planned <= (this.callOffUntil.get(partNo) ?? -1);
      if (
        base.some((l) => active(l.partNo)) ||
        this.callOffLoads.has(`${String(wi)}|${String(occurrence)}`)
      ) {
        load = [
          ...base.filter((l) => !active(l.partNo)),
          ...(this.callOffLoads.get(`${String(wi)}|${String(occurrence)}`) ?? []).filter(
            (l) => l.units > 0 && active(l.partNo),
          ),
        ];
      }
      // Übertrag aus schichtfreier Zeit (H-40)
      const carry = this.callOffCarry.get(wi);
      if (carry) {
        load = [...load, ...carry];
        this.callOffCarry.delete(wi);
      }
      // Erst durch den Abruf leer: Die Wiederholung fährt nicht an. Eine schon ohne Abruf leere
      // Ladung (Abruf nach Verbrauch ohne Verbrauch) behält das bisherige Verhalten.
      if (load.every((l) => l.units === 0) && base.some((l) => l.units > 0)) {
        this.trucksCancelledCallOff++;
        return;
      }
    }
    this.trucksArrived++;
    const units = load.reduce((a, l) => a + l.units, 0);
    const truck: Truck = {
      id: this.nextTruckId++,
      window: wi,
      arrived: this.host.sim.now,
      docked: undefined,
      unitsLeft: units,
      load,
      overheadS: 0,
      emptiesToRelease: 0,
      emptiesInFlight: 0,
      pending: [],
    };
    this.trucks.set(truck.id, truck);
    const dock = this.docks.get(w.dockId);
    if (!dock) return;
    if (dock.inUse < dock.doors) this.dockTruck(truck);
    else dock.waiting.push(truck);
  }

  private dockTruck(truck: Truck): void {
    const s = this.host.scenario;
    const w = s.inbound?.windows[truck.window];
    const dock = w ? this.docks.get(w.dockId) : undefined;
    if (!w || !dock) return;
    dock.inUse++;
    truck.docked = this.host.sim.now;
    this.dockWait.add(this.host.sim.now - truck.arrived);
    for (const l of truck.load) {
      for (let i = 0; i < l.units; i++) {
        truck.pending.push({ partNo: l.partNo, containers: l.containersPerUnit });
      }
    }
    // Torzuschlag (Andocken, Papiere, Öffnen) vor Entladebeginn durch das Wareneingangspersonal;
    // das Tor bleibt belegt (A-35, US-211).
    const rng = this.windowRng[truck.window];
    truck.overheadS = rng ? Math.max(0, sample(dock.overhead, rng)) : 0;
    this.receiveQueue.push(truck);
    this.startReceiving();
  }

  /** Freie, besetzte Wareneingangskräfte übernehmen wartende LKW in Ankunftsreihenfolge. */
  private startReceiving(): void {
    for (const r of this.receivers) {
      if (r.truck !== undefined || !r.staffed) continue;
      const truck = this.receiveQueue.shift();
      if (!truck) return;
      r.truck = truck.id;
      this.receiversBusy.add(this.host.sim.now, 1);
      r.bd.task(truck.overheadS, { k: 'truckReady', truck: truck.id, receiver: r.index });
    }
  }

  onTruckReady(id: number, receiver: number): void {
    const r = this.receivers[receiver];
    if (r?.truck === id) {
      r.truck = undefined;
      this.receiversBusy.add(this.host.sim.now, -1);
    }
    this.startReceiving();
    const truck = this.trucks.get(id);
    const w = truck ? this.host.scenario.inbound?.windows[truck.window] : undefined;
    const dock = w ? this.docks.get(w.dockId) : undefined;
    if (!truck || !dock) return;
    if (truck.unitsLeft === 0) {
      this.finishUnloading(truck);
      return;
    }
    // Je Tor entladen höchstens `forkliftsPerDoor` Stapler gleichzeitig (A-35).
    const doorAp = this.forkliftAp(w?.dockId ?? '');
    for (let i = 0; i < Math.min(dock.perDoor, truck.pending.length); i++) {
      this.enqueue({
        id: this.nextOrderId++,
        kind: 'truckUnload',
        fromAp: doorAp,
        toAp: doorAp,
        targetKey: '',
        qtyLT: 0,
        created: this.host.sim.now,
        truck,
      });
    }
  }

  /** Eine LE ist entladen und steht in der WE-Zone: Einlagerauftrag anlegen, ggf. Tor räumen. */
  private leUnloaded(le: UnloadedLE): void {
    const w = this.host.scenario.inbound?.windows[le.truck.window];
    if (!w) return;
    const storage = this.host.scenario.layout.objects.find((o) => o.id === w.storageId);
    const handling = storage?.type === 'storage' ? storage.handlingTimeS : undefined;
    this.staging.add(this.host.sim.now, 1);
    le.truck.unitsLeft--;
    if (le.truck.unitsLeft === 0) this.finishUnloading(le.truck);
    this.enqueue({
      id: this.nextOrderId++,
      kind: 'unload',
      fromAp: this.forkliftAp(w.dockId),
      toAp: this.forkliftAp(w.storageId),
      targetKey: keyOf(w.storageId, le.partNo),
      qtyLT: le.containers,
      created: this.host.sim.now,
      storageId: w.storageId,
      ...(handling ? { targetHandling: handling } : {}),
    });
  }

  /**
   * Entladung abgeschlossen (US-210): Ist am Dock ein Leergutplatz zugeordnet, wird Leergut bis zur
   * entladenen Menge zurückverladen (je Tor höchstens `forkliftsPerDoor` Stapler gleichzeitig);
   * danach wird das Tor frei.
   */
  private finishUnloading(truck: Truck): void {
    const w = this.host.scenario.inbound?.windows[truck.window];
    const dockObj = this.host.scenario.layout.objects.find((o) => o.id === w?.dockId);
    const empId = dockObj?.type === 'dock' ? dockObj.emptiesFromId : undefined;
    const emp = empId ? this.empties.get(empId) : undefined;
    const unloaded = truck.load.reduce((a, l) => a + l.units, 0);
    const n = emp ? Math.min(unloaded, emp.stock - emp.reserved) : 0;
    if (!emp || !empId || n <= 0) {
      this.releaseTruck(truck);
      return;
    }
    emp.reserved += n;
    truck.emptiesToRelease = n;
    const dock = w ? this.docks.get(w.dockId) : undefined;
    for (let i = 0; i < Math.min(dock?.perDoor ?? 1, n); i++)
      this.releaseEmptiesOrder(truck, empId);
  }

  private releaseEmptiesOrder(truck: Truck, empId: string): void {
    const w = this.host.scenario.inbound?.windows[truck.window];
    if (!w || truck.emptiesToRelease <= 0) return;
    // je Spiel ein Stapel aus bis zu `emptiesPerTrip` Leer-LT (A-57)
    const qty = Math.min(this.docks.get(w.dockId)?.emptiesPerTrip ?? 1, truck.emptiesToRelease);
    truck.emptiesToRelease -= qty;
    truck.emptiesInFlight++;
    this.enqueue({
      id: this.nextOrderId++,
      kind: 'emptiesOut',
      fromAp: this.forkliftAp(empId),
      toAp: this.forkliftAp(w.dockId),
      targetKey: '',
      qtyLT: qty,
      created: this.host.sim.now,
      truck,
      emptiesId: empId,
    });
  }

  private releaseTruck(truck: Truck): void {
    const w = this.host.scenario.inbound?.windows[truck.window];
    const dock = w ? this.docks.get(w.dockId) : undefined;
    if (!dock) return;
    dock.inUse--;
    this.trucks.delete(truck.id);
    this.truckDwell.add(this.host.sim.now - (truck.docked ?? truck.arrived));
    const next = dock.waiting.shift();
    if (next) this.dockTruck(next);
  }

  // ------------------------------------------------------------ Disposition

  private enqueue(order: Order): void {
    this.queue.push(order);
    this.dispatch();
  }

  /** Belegte Lagerplätze in LE: je Sachnummer angebrochene LE zählen voll. */
  private occupiedLE(st: StorageRt): number {
    let n = 0;
    for (const key of st.keys) {
      const slot = this.host.slot(key);
      const partNo = key.slice(key.indexOf('/') + 1);
      if (slot) n += Math.ceil(slot.fullLT / (st.perLE.get(partNo) ?? 1));
    }
    return n;
  }

  private updateFill(storageId: string): void {
    const st = this.storages.get(storageId);
    if (st) st.fill.update(this.host.sim.now, this.occupiedLE(st));
  }

  /** Vorrangklasse: Linie (0) vor Supermarkt (1) vor Einlagerung (2), bei FCFS stets 0 (A-32). */
  private priority(order: Order): number {
    return this.linePriority ? this.orderClass(order) : 0;
  }

  private orderClass(order: Order): number {
    if (order.kind === 'jisRack') return 0;
    if (order.kind !== 'replenish') return 2;
    const target = order.targetKey.slice(0, order.targetKey.indexOf('/'));
    return this.storages.has(target) ||
      this.host.scenario.layout.objects.find((o) => o.id === target)?.type === 'supermarket'
      ? 1
      : 0;
  }

  private available(order: Order): boolean {
    if (order.storageId) {
      const st = this.storages.get(order.storageId);
      return !st || this.occupiedLE(st) + st.inbound < st.capacityLE;
    }
    if (!order.sourceKey) return true;
    const slot = this.host.slot(order.sourceKey);
    if (!slot) return false;
    // Disposition ab einem verfügbaren LT; eine Teilmenge wird geliefert und der Rest als
    // Rückstandsauftrag geführt (V-11).
    return slot.fullLT - (this.reserved.get(order.sourceKey) ?? 0) >= 1;
  }

  private routesFor(f: ForkliftRt): RouteTable {
    const rt = this.routeTables.get(f.type.kind);
    if (!rt) throw new Error(`Keine Routentabelle für ${f.type.kind}`);
    return rt;
  }

  /** Benötigte Auftragsart (A-51): Auflieger, Regal oder Übergabe am Boden. */
  private jobKind(order: Order): 'truck' | 'storageRack' | 'floor' {
    if (order.kind === 'truckUnload' || order.kind === 'emptiesOut') return 'truck';
    if (order.kind === 'unload') return 'storageRack';
    if (order.kind === 'replenish') {
      const src = order.sourceKey?.slice(0, order.sourceKey.indexOf('/'));
      if (src !== undefined && this.storages.has(src)) return 'storageRack';
    }
    return 'floor';
  }

  private canDo(f: ForkliftRt, order: Order): boolean {
    const allowed =
      f.type.jobKinds ?? (f.type.kind === 'agv' ? ['floor'] : ['truck', 'storageRack', 'floor']);
    return allowed.includes(this.jobKind(order));
  }

  /** Strecke des Fahrzeugs bis zur Lastaufnahme, sofern es den ganzen Auftrag fahren darf und kann. */
  private reach(f: ForkliftRt, order: Order): number {
    if (!this.canDo(f, order)) return Number.POSITIVE_INFINITY;
    const rt = this.routesFor(f);
    const toLoad = rt.distance(f.atAp, order.fromAp);
    const loaded = rt.distance(order.fromAp, order.toAp);
    return Number.isFinite(loaded) ? toLoad : Number.POSITIVE_INFINITY;
  }

  /**
   * Disposition nach Vorrangklassen und FCFS an das nächstgelegene freie Fahrzeug, das den Auftrag
   * auf freigegebenen Wegen fahren kann (Stapler oder FTS, US-212).
   */
  private dispatch(): void {
    if (this.forklifts.length === 0) return;
    for (;;) {
      const idle = this.forklifts.filter((f) => !f.order && f.staffed && !f.bd.down);
      if (idle.length === 0) return;
      const candidates = this.queue
        .map((o, i) => ({ o, i, p: this.priority(o) }))
        .filter((c) => this.available(c.o))
        .sort((a, b) => a.p - b.p || a.i - b.i);
      let chosen: { f: ForkliftRt; i: number } | undefined;
      for (const c of candidates) {
        let bestD = Number.POSITIVE_INFINITY;
        for (const f of idle) {
          const d = this.reach(f, c.o);
          if (d < bestD) {
            bestD = d;
            chosen = { f, i: c.i };
          }
        }
        if (chosen) break;
        if (!this.forklifts.some((f) => Number.isFinite(this.reach(f, c.o))))
          throw new Error(
            this.forklifts.some((f) => this.canDo(f, c.o))
              ? `Kein Stapler bzw. FTS erreicht ${c.o.fromAp} und ${c.o.toAp}`
              : `Kein Stapler bzw. FTS darf die Auftragsart „${this.jobKind(c.o)}“ ausführen (${c.o.fromAp} → ${c.o.toAp})`,
          );
      }
      if (!chosen) return;
      const order = this.queue[chosen.i];
      if (!order) return;
      this.queue.splice(chosen.i, 1);
      if (order.sourceKey) {
        this.reserved.set(order.sourceKey, (this.reserved.get(order.sourceKey) ?? 0) + order.qtyLT);
      }
      const st = order.storageId ? this.storages.get(order.storageId) : undefined;
      if (st) st.inbound++;
      this.start(chosen.f, order);
    }
  }

  private start(f: ForkliftRt, order: Order): void {
    const routes = this.routesFor(f);
    f.order = order;
    const plan: Step[] = [];
    const drive = (from: string, to: string) => {
      const path = routes.path(from, to);
      if (!path) throw new Error(`Kein Fahrweg für Stapler von ${from} nach ${to}`);
      for (const edge of path) plan.push({ kind: 'drive', edge });
    };
    drive(f.atAp, order.fromAp);
    if (order.kind === 'truckUnload') {
      plan.push({ kind: 'unloadLE' });
      f.plan = plan;
      this.next(f.index);
      return;
    }
    if (order.kind === 'jisEmpty') {
      // Leergestell-Abholung (V-20): zum Verbauort, Leergestell aufnehmen, zum Dock.
      plan.length = 0;
      drive(f.atAp, order.toAp);
      plan.push({ kind: 'pickEmpty' });
      f.plan = plan;
      this.next(f.index);
      return;
    }
    plan.push({ kind: 'load' });
    drive(order.fromAp, order.toAp);
    plan.push({ kind: 'unload' });
    if (order.emptiesAp) plan.push({ kind: 'pickEmpty' });
    f.plan = plan;
    this.next(f.index);
  }

  private setState(f: ForkliftRt, state: VehicleState): void {
    f.state = state;
    f.timer.set(this.host.sim.now, f.bd.display(state));
  }

  private dur(f: ForkliftRt, d: Dist | undefined): number {
    return d ? Math.max(0, sample(d, f.rng)) : 0;
  }

  onTaskDone(vi: number): void {
    this.next(vi);
  }

  private next(vi: number): void {
    const f = this.forklifts[vi];
    if (!f) return;
    const routes = this.routesFor(f);
    const order = f.order;
    if (f.loadedOnto) {
      const { truck, emptiesId } = f.loadedOnto;
      f.loadedOnto = undefined;
      this.emptiesLoaded += f.carryingEmpty;
      f.carryingEmpty = 0;
      truck.emptiesInFlight--;
      if (emptiesId) this.releaseEmptiesOrder(truck, emptiesId);
      if (truck.emptiesInFlight === 0 && truck.emptiesToRelease === 0) this.releaseTruck(truck);
    }
    if (f.unloaded) {
      const le = f.unloaded;
      f.unloaded = undefined;
      f.carrying = 0;
      this.leUnloaded(le);
      if (le.truck.pending.length > 0) f.plan.push({ kind: 'unloadLE' });
    }
    const step = f.plan.shift();
    f.motion = undefined;
    // Lastaufnahme und -abgabe erfolgen am Andienpunkt neben dem Fahrweg (Annahme A-34).
    if (step?.kind !== 'drive') this.host.traffic.leave(f.id);
    if (!step || !order) {
      f.order = undefined;
      f.bd.setOperating(false);
      this.setState(f, f.staffed ? 'idle' : 'unstaffed');
      this.dispatch();
      return;
    }
    const now = this.host.sim.now;
    let duration = 0;
    switch (step.kind) {
      case 'drive': {
        const e = this.host.graph.edges[step.edge];
        const a = e ? this.host.graph.nodes[e.from] : undefined;
        const b = e ? this.host.graph.nodes[e.to] : undefined;
        if (!e || !a || !b) break;
        // Der Schritt bleibt während der Anfrage im Plan, damit eine Umplanung ihn ersetzen kann (V-22).
        f.plan.unshift(step);
        if (!this.host.traffic.request(f.id, step.edge)) {
          this.setState(f, 'blocked');
          f.bd.setOperating(false);
          return;
        }
        f.plan.shift();
        const loaded = f.carrying + f.carryingEmpty > 0;
        const v = Math.min(
          loaded ? f.type.speedLoadedMps : f.type.speedEmptyMps,
          e.speedLimitMps ?? Number.POSITIVE_INFINITY,
        );
        duration = e.lengthM / v;
        if (loaded) f.distanceLoadedM += e.lengthM;
        else f.distanceEmptyM += e.lengthM;
        this.edgePasses.set(step.edge, (this.edgePasses.get(step.edge) ?? 0) + 1);
        let byKind = this.edgePassesByKind.get(f.type.kind);
        if (!byKind) {
          byKind = new Map();
          this.edgePassesByKind.set(f.type.kind, byKind);
        }
        byKind.set(step.edge, (byKind.get(step.edge) ?? 0) + 1);
        f.motion = {
          x0: a.pos.x,
          y0: a.pos.y,
          x1: b.pos.x,
          y1: b.pos.y,
          t0: now,
          t1: now + duration,
        };
        f.position = { x: b.pos.x, y: b.pos.y };
        this.setState(f, loaded ? 'travelLoaded' : 'travelEmpty');
        break;
      }
      case 'load': {
        f.atAp = order.fromAp;
        if (order.kind === 'emptiesOut') {
          // Leer-GLT am Leergutplatz aufnehmen (US-210)
          const emp = order.emptiesId ? this.empties.get(order.emptiesId) : undefined;
          if (emp) {
            emp.reserved = Math.max(0, emp.reserved - order.qtyLT);
            emp.stock = Math.max(0, emp.stock - order.qtyLT);
            emp.fill.update(now, emp.stock);
          }
          // ein Stapel wird mit einer Lastaufnahme aufgenommen (A-57)
          f.carryingEmpty = order.qtyLT;
          duration = this.dur(f, f.type.loadTimePerLtS);
          this.setState(f, 'handling');
          break;
        }
        duration = this.dur(f, f.type.loadTimePerLtS) + this.dur(f, order.sourceHandling);
        if (order.sourceKey) {
          const slot = this.host.slot(order.sourceKey);
          this.reserved.set(
            order.sourceKey,
            Math.max(0, (this.reserved.get(order.sourceKey) ?? 0) - order.qtyLT),
          );
          f.carrying = slot ? dispatchFull(slot, order.qtyLT) : 0;
          if (f.carrying < order.qtyLT) {
            // Teillieferung: Der Rest bleibt in der Bestandsposition und wird nachgeliefert (V-11).
            this.backorders++;
            this.queue.push({ ...order, id: this.nextOrderId++, qtyLT: order.qtyLT - f.carrying });
          }
          this.consumedSinceCallOff.set(
            order.sourceKey,
            (this.consumedSinceCallOff.get(order.sourceKey) ?? 0) + f.carrying,
          );
          this.host.stockChanged(order.sourceKey);
          const srcObj = order.sourceKey.slice(0, order.sourceKey.indexOf('/'));
          if (this.storages.has(srcObj)) {
            this.updateFill(srcObj);
            // Ein frei gewordener Lagerplatz kann wartende Einlagerungen ermöglichen.
            this.dispatch();
          }
        } else {
          f.carrying = order.qtyLT;
          if (order.kind === 'unload') this.staging.add(now, -1);
        }
        this.setState(f, 'handling');
        break;
      }
      case 'unload': {
        f.atAp = order.toAp;
        if (order.kind === 'emptiesOut' && order.truck) {
          // Leer-GLT auf den Shuttle verladen; nach der letzten Verladung wird das Tor frei.
          // Abschluss erst nach der Abgabezeit, dann ggf. Tor frei (V-23, analog V-10).
          // Beladezeit im Auflieger symmetrisch zur Entladung (A-57, logistik-reviewer Durchlauf 6).
          const truckDock = this.docks.get(
            this.host.scenario.inbound?.windows[order.truck.window]?.dockId ?? '',
          );
          duration = this.dur(f, truckDock?.emptiesLoadTime ?? f.type.unloadTimePerLtS);
          f.loadedOnto = { truck: order.truck, emptiesId: order.emptiesId };
          this.host.recordTransport(
            order.fromAp,
            order.toAp,
            'empty',
            f.type.kind,
            f.carryingEmpty,
          );
          this.setState(f, 'handling');
          break;
        }
        if (order.superseded && order.sourceKey) {
          // Ersatzauftrag hat geliefert: Ladung zurück ins Lager (A-40).
          f.plan = [
            ...(routes.path(order.toAp, order.fromAp) ?? []).map((edge) => ({
              kind: 'drive' as const,
              edge,
            })),
            { kind: 'returnToSource' as const },
          ];
          break;
        }
        duration = this.dur(f, f.type.unloadTimePerLtS) + this.dur(f, order.targetHandling);
        const slot = this.host.slot(order.targetKey);
        if (slot) receiveFull(slot, f.carrying);
        this.host.recordTransport(order.fromAp, order.toAp, 'full', f.type.kind, f.carrying);
        if (order.policy) order.policy.onOrder = Math.max(0, order.policy.onOrder - f.carrying);
        f.carrying = 0;
        this.ordersDone++;
        this.orderLeadTime.add(now - order.created);
        if (order.kind === 'replenish' && this.orderClass(order) === 0)
          this.lineLeadTime.add(now - order.created);
        this.host.stockChanged(order.targetKey);
        if (order.jis) this.host.jisDelivered(order.jis.supply, order.jis.rack);
        if (order.storageId) {
          const st = this.storages.get(order.storageId);
          if (st) st.inbound = Math.max(0, st.inbound - 1);
          this.updateFill(order.storageId);
        }
        if (order.kind === 'unload') this.storageReceived();
        this.setState(f, 'handling');
        break;
      }
      case 'returnToSource': {
        f.atAp = order.fromAp;
        duration = this.dur(f, f.type.unloadTimePerLtS) + this.dur(f, order.sourceHandling);
        const key = order.sourceKey;
        const slot = key ? this.host.slot(key) : undefined;
        if (key && slot) {
          receiveFull(slot, f.carrying);
          // Zurückgelagerte Menge mindert den nächsten Abruf (A-31).
          this.consumedSinceCallOff.set(
            key,
            (this.consumedSinceCallOff.get(key) ?? 0) - f.carrying,
          );
          this.host.stockChanged(key);
          this.updateFill(key.slice(0, key.indexOf('/')));
        }
        f.carrying = 0;
        this.setState(f, 'handling');
        break;
      }
      case 'unloadLE': {
        // Entladen einer LE aus dem LKW und Abstellen in der WE-Zone am Tor (A-35).
        const truck = order.truck;
        const le = truck?.pending.shift();
        if (!truck || !le) break;
        // Der Stapler steht am Tor (V-16).
        f.atAp = order.fromAp;
        const dock = this.docks.get(
          this.host.scenario.inbound?.windows[truck.window]?.dockId ?? '',
        );
        duration = this.dur(f, dock?.unloadTime);
        f.carrying = le.containers;
        f.unloaded = { truck, ...le };
        this.setState(f, 'handling');
        break;
      }
      case 'pickEmpty': {
        const slot = this.host.slot(order.targetKey);
        if (order.jis) {
          const open = this.jisOpenPickups.get(order.jis.supply) ?? 0;
          this.jisOpenPickups.set(order.jis.supply, Math.max(0, open - 1));
        }
        const n = order.jis
          ? this.host.jisTakeEmpty(order.jis.supply)
          : slot
            ? takeEmpties(slot, f.type.capacity.amount)
            : 0;
        if (n > 0 && order.emptiesAp) {
          f.carryingEmpty = n;
          duration = this.dur(f, f.type.loadTimePerLtS);
          const path = routes.path(order.toAp, order.emptiesAp) ?? [];
          f.plan.push(...path.map((edge) => ({ kind: 'drive' as const, edge })), {
            kind: 'dropEmpty',
          });
          this.setState(f, 'handling');
        }
        break;
      }
      case 'dropEmpty': {
        if (order.emptiesAp) f.atAp = order.emptiesAp;
        duration = this.dur(f, f.type.unloadTimePerLtS);
        if (order.emptiesAp)
          this.host.recordTransport(
            order.toAp,
            order.emptiesAp,
            'empty',
            f.type.kind,
            f.carryingEmpty,
          );
        this.emptiesDelivered += f.carryingEmpty;
        const emp = order.emptiesId ? this.empties.get(order.emptiesId) : undefined;
        if (emp) {
          emp.stock += f.carryingEmpty;
          emp.fill.update(now, emp.stock);
          this.emptiesToArea += f.carryingEmpty;
        }
        f.carryingEmpty = 0;
        this.setState(f, 'handling');
        break;
      }
    }
    f.bd.task(duration, { k: 'forkliftTaskDone', vehicle: vi });
    f.bd.setOperating(true);
  }

  // ------------------------------------------------------------ Kennzahlen

  private ensureReceivers(n: number): void {
    while (this.receivers.length < n) {
      const index = this.receivers.length;
      this.receivers.push({
        index,
        truck: undefined,
        staffed: true,
        bd: new Breakdown(
          this.host.sim,
          undefined,
          this.host.streams.stream(`receiving/${String(index)}`),
          `R${String(index)}`,
          { onStatus: () => undefined },
        ),
      });
      const r = this.receivers[index];
      if (r && this.paused) r.bd.setPause(this.paused);
    }
  }

  /** Pause bzw. schichtfreie Zeit für Stapler und Wareneingang (US-206, A-09). */
  setPause(kind: PauseKind | undefined): void {
    this.paused = kind;
    for (const f of this.forklifts) f.bd.setPause(kind);
    for (const r of this.receivers) r.bd.setPause(kind);
    if (!kind) {
      this.dispatch();
      this.startReceiving();
    }
  }

  /**
   * Kopfzahlen anwenden (US-211, A-14): Staplerfahrer:innen nach Priorität; ein Stapler ohne
   * Fahrer:in beendet seinen laufenden Auftrag und nimmt dann keinen neuen an.
   */
  setStaffing(
    forkliftDrivers: number | undefined,
    receiving: number | undefined,
    prio: (vehicleId: string) => number,
  ): void {
    const sorted = [...this.forklifts].sort((a, b) => prio(a.id) - prio(b.id));
    let n = forkliftDrivers ?? Number.POSITIVE_INFINITY;
    for (const f of sorted) {
      f.staffed = !f.type.requiresDriver || n-- > 0;
      if (!f.order) this.setState(f, f.staffed ? 'idle' : 'unstaffed');
    }
    if (receiving !== undefined) this.ensureReceivers(receiving);
    this.receivers.forEach((r, i) => {
      r.staffed = receiving === undefined || i < receiving;
    });
    this.dispatch();
    this.startReceiving();
  }

  /**
   * Ausfall eines Staplers (A-40): Wegsegment nach Bergezeit freigeben (über den Host); bei einem
   * beladenen Linienauftrag nach der Meldezeit einen Ersatzauftrag mit Linienvorrang anlegen.
   */
  private onForkliftFailed(f: ForkliftRt): void {
    this.host.vehicleFailed(f.id, f.type.widthM);
    const order = f.order;
    if (!order || order.superseded || order.kind !== 'replenish' || f.carrying === 0) return;
    if (this.orderClass(order) !== 0) return;
    const d = this.host.scenario.control?.replacementDelayS ?? {
      kind: 'triangular',
      min: 300,
      mode: 480,
      max: 900,
    };
    this.host.sim.schedule(Math.max(0, sample(d, f.rng)), {
      k: 'replacementDue',
      vehicle: f.index,
    });
  }

  /** Meldezeit abgelaufen: Ersatzauftrag, sofern der Stapler noch gestört und beladen ist. */
  onReplacementDue(vi: number): void {
    const f = this.forklifts[vi];
    const order = f?.order;
    if (!f?.bd.down || !order || order.superseded || f.carrying === 0) return;
    order.superseded = true;
    this.replacements++;
    // Die Bestandsposition bleibt unverändert: Der Ersatz übernimmt die offene Menge.
    this.enqueue({ ...order, superseded: false, id: this.nextOrderId++, qtyLT: f.carrying });
  }

  /**
   * JIS-Gestell am Dock eingetroffen (US-208, A-47): Transportauftrag mit Linienvorrang zur
   * Bereitstellfläche; das Leergestell geht im Doppelspiel zum Dock zurück.
   */
  onJisArrival(supply: number, rack: number, policy: JisPolicy | undefined): void {
    if (!policy) return;
    this.jisArrived++;
    // Diese Zustellung nimmt im Doppelspiel ein Leergestell mit.
    this.jisOpenPickups.set(supply, (this.jisOpenPickups.get(supply) ?? 0) + 1);
    const dockAp = this.forkliftAp(policy.dockId);
    this.enqueue({
      id: this.nextOrderId++,
      kind: 'jisRack',
      fromAp: dockAp,
      toAp: this.forkliftAp(policy.pointOfUseId),
      targetKey: '',
      qtyLT: 1,
      created: this.host.sim.now,
      emptiesAp: dockAp,
      jis: { supply, rack },
    });
  }

  /**
   * Ein JIS-Gestell ist leer geworden (V-20): Ist keine Zustellung oder Abholung offen, die es
   * mitnimmt, wird ein eigener Abholauftrag zum Dock angelegt.
   */
  onJisRackEmptied(supply: number, emptyRacks: number, policy: JisPolicy): void {
    const open = this.jisOpenPickups.get(supply) ?? 0;
    if (emptyRacks <= open) return;
    this.jisOpenPickups.set(supply, open + 1);
    const dockAp = this.forkliftAp(policy.dockId);
    const jisAp = this.forkliftAp(policy.pointOfUseId);
    this.enqueue({
      id: this.nextOrderId++,
      kind: 'jisEmpty',
      fromAp: jisAp,
      toAp: jisAp,
      targetKey: '',
      qtyLT: 0,
      created: this.host.sim.now,
      emptiesAp: dockAp,
      jis: { supply, rack: -1 },
    });
  }

  /** Belegte Staplerzeit (s) seit dem letzten Statistik-Reset. */
  busyTotal(now: number): number {
    let busy = 0;
    for (const f of this.forklifts) busy += vehicleBusy(f.timer.durations(now));
    return busy;
  }

  /** Belegte Zeit des Wareneingangspersonals (s) seit dem letzten Statistik-Reset. */
  receivingBusy(now: number): number {
    return this.receiversBusy.integral(now);
  }

  /** Momentanbestände für die Zeitreihen (US-301): Lager in LE, Leergutplätze in LT. */
  *levels(): Generator<readonly [string, number]> {
    for (const [id, st] of this.storages) yield [`storage:${id}`, st.fill.current];
    for (const [id, e] of this.empties) yield [`empties:${id}`, e.stock];
  }

  resetForWarmUp(): void {
    this.ordersDone = 0;
    this.backorders = 0;
    this.trucksSkipped = 0;
    this.trucksCancelledCallOff = 0;
    this.callOffCarriedUnits = 0;
    this.replacements = 0;
    this.jisArrived = 0;
    this.trucksArrived = 0;
    this.emptiesDelivered = 0;
    this.emptiesLoaded = 0;
    this.emptiesToArea = 0;
    this.edgePasses.clear();
    this.edgePassesByKind.clear();
    for (const f of this.forklifts) {
      f.distanceLoadedM = 0;
      f.distanceEmptyM = 0;
    }
  }

  get hasForklifts(): boolean {
    return this.forklifts.length > 0;
  }

  kpis(now: number, hours: number): Record<string, number> {
    if (!this.hasForklifts) return {};
    // Auslastung getrennt nach Fahrzeugart (Befund H-neu-3): Stapler ohne FTS, FTS gesondert
    const manned = new Map<string, number>();
    const agv = new Map<string, number>();
    let dist = 0;
    for (const f of this.forklifts) {
      const acc = f.type.kind === 'agv' ? agv : manned;
      for (const [k, v] of f.timer.durations(now)) acc.set(k, (acc.get(k) ?? 0) + v);
      dist += f.distanceLoadedM + f.distanceEmptyM;
    }
    return {
      ...(manned.size > 0 ? { 'forklift.utilization': vehicleUtilization(manned) } : {}),
      ...(agv.size > 0 ? { 'agv.utilization': vehicleUtilization(agv) } : {}),
      'inbound.trucksSkipped': this.trucksSkipped,
      ...(this.callOffUntil.size > 0
        ? {
            'inbound.trucksCancelledCallOff': this.trucksCancelledCallOff,
            'inbound.callOffCarriedUnits': this.callOffCarriedUnits,
          }
        : {}),
      'forklift.replacementOrders': this.replacements,
      'jis.racksArrived': this.jisArrived,
      'forklift.ordersPerH': hours > 0 ? this.ordersDone / hours : 0,
      'forklift.orderLeadTimeMeanMin': this.orderLeadTime.mean / 60,
      'forklift.lineLeadTimeMeanMin': this.lineLeadTime.mean / 60,
      'forklift.lineLeadTimeMaxMin': this.lineLeadTime.count > 0 ? this.lineLeadTime.max / 60 : 0,
      'forklift.distanceKm': dist / 1000,
      'forklift.queueLength': this.queue.length,
      'inbound.trucks': this.trucksArrived,
      'inbound.dockWaitMeanMin': this.dockWait.mean / 60,
      'inbound.dwellMeanMin': this.truckDwell.mean / 60,
      'empties.deliveredLT': this.emptiesDelivered,
      'empties.loadedOutLT': this.emptiesLoaded,
      'empties.toAreaLT': this.emptiesToArea,
      ...this.emptiesKpis(now),
      'forklift.backorders': this.backorders,
      ...this.storageKpis(now),
    };
  }

  private emptiesKpis(now: number): Record<string, number> {
    let mean = 0;
    let max = 0;
    let stock = 0;
    for (const e of this.empties.values()) {
      mean += e.fill.mean(now);
      max = Math.max(max, e.fill.max);
      stock += e.stock;
    }
    if (this.empties.size === 0) return {};
    return { 'empties.stockMeanLT': mean, 'empties.stockMaxLT': max, 'empties.stockLT': stock };
  }

  private storageKpis(now: number): Record<string, number> {
    let cap = 0;
    let mean = 0;
    let max = 0;
    for (const st of this.storages.values()) {
      cap += st.capacityLE;
      mean += st.fill.mean(now);
      max += st.fill.max;
    }
    const staging = {
      'inbound.stagingMeanLE': this.staging.mean(now),
      'inbound.stagingMaxLE': this.staging.max,
    };
    if (cap === 0) return staging;
    return { ...staging, 'storage.fillMean': mean / cap, 'storage.fillMax': max / cap };
  }

  states(now: number): Record<string, Record<string, number>> {
    return Object.fromEntries(
      this.forklifts.map((f) => [f.id, Object.fromEntries(f.timer.durations(now))]),
    );
  }

  snapshots(): ForkliftSnapshot[] {
    return this.forklifts.map((f) => ({
      id: f.id,
      state: f.bd.display(f.state),
      x: f.position.x,
      y: f.position.y,
      motion: f.motion,
      kind: f.type.kind === 'agv' ? ('agv' as const) : ('forklift' as const),
      carrying: f.carrying,
      carryingEmpty: f.carryingEmpty,
    }));
  }
}
