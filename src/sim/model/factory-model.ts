import { buildWayGraph, type VehicleKind, type WayGraph } from '../../domain/layout/way-graph';
import { slotPlanning, type SlotPlanning } from '../../domain/planning/slot-planning';
import type { AssemblyLine, Scenario, VehicleType } from '../../domain/schema/scenario';
import type { Dist } from '../../domain/schema/dist';
import { sample } from '../core/distributions';
import type { RngStreams, Xoshiro128ss } from '../core/rng';
import { Simulator } from '../core/simulator';
import { StateTimer, StatsRegistry, Tally, TimeWeighted } from '../core/stats';
import { RouteTable } from '../routing/shortest-path';
import { replanDrives } from '../routing/astar';
import { TrafficControl, type DeadlockRecord } from '../routing/traffic';
import {
  compileCalendar,
  headcount,
  roleModelled,
  type PersonnelRoleId,
} from '../../domain/calendar/calendar';
import {
  Breakdown,
  freezeMotion,
  resumeMotion,
  vehicleBusy,
  vehicleUtilization,
  type PauseKind,
} from './breakdown';
import { JisSupply, type JisPosition } from './jis';
import { ShiftController, type Staffing } from './shifts';
import { describeEvent, type ModelEvent, type Motion, type VehicleState } from './events';
import { Intralogistics, type ForkliftSnapshot } from './intralogistics';
import { SeriesRecorder, seriesInterval, type TimeSeriesResult } from './series';
import {
  availablePcs,
  consume,
  createSlot,
  dispatchFull,
  onHandPcs,
  receiveFull,
  takeEmpties,
  type ContainerEvent,
  type SlotState,
} from './material';

/**
 * Ereignisorientiertes Fabrikmodell für M1 (ADR-0003, ADR-0007):
 * getaktete bzw. asynchrone Montagelinie, Materialverbrauch nach Stückliste am Verbauort,
 * Kanban-Regelkreise mit Routenzug nach Fahrplan, Kommissionierung im Supermarkt.
 */

export type StationState =
  | 'empty'
  | 'working'
  | 'done'
  | 'missingPart'
  | 'starved'
  | 'blocked'
  | 'down'
  | 'break'
  | 'offShift'
  | 'unstaffed';
export type StopCause = 'missingPart' | 'failure' | 'staffing' | 'overrun';
export type TuggerState = VehicleState;

interface WorkUnit {
  readonly id: number;
  readonly variantId: string;
  readonly released: number;
}

interface Requirement {
  readonly slot: SlotState;
  readonly qty: number;
}

interface StationRt {
  readonly id: string;
  readonly processTime: Dist;
  readonly rng: Xoshiro128ss;
  /** Stücklistenbedarf je Variante. */
  readonly needs: ReadonlyMap<string, readonly Requirement[]>;
  unit: WorkUnit | undefined;
  state: StationState;
  timer: StateTimer<StationState>;
  missingInCycle: boolean;
  /** Aktuell fehlende Sachnummern (nur im Zustand missingPart). */
  missingParts: string[];
  /** Fehlteilereignisse an dieser Station im Auswertungszeitraum. */
  missingCount: number;
  /** Störungsmodell (US-205). */
  readonly bd: Breakdown;
  failedInCycle: boolean;
  /** Werker:innen je Schicht (US-211). */
  readonly requiredWorkers: number;
  staffed: boolean;
  unstaffedInCycle: boolean;
  /** JIS-Versorgung dieser Station und benötigte Sachnummer je Variante (US-208). */
  readonly jis: JisSupply | undefined;
  readonly jisNeed: ReadonlyMap<string, string>;
  /** Notversorgung eingetroffen: Die nächste Bearbeitung entnimmt keine Sequenzposition. */
  jisOverride: boolean;
  jisEmergencyPending: boolean;
  /** Fehlteile im laufenden Takt (bleiben nach Anlieferung für die Ursachenanzeige erhalten). */
  cycleMissing: string[];
}

interface LineRt {
  readonly spec: AssemblyLine;
  readonly stations: StationRt[];
  readonly buffers: WorkUnit[][];
  readonly bufferCaps: readonly number[];
  readonly queue: WorkUnit[];
  readonly mixRng: Xoshiro128ss;
  readonly arrivalRng: Xoshiro128ss;
  due: number;
  stoppedSince: number | undefined;
  readonly lineTimer: StateTimer<'running' | 'stopped' | 'paused'>;
  /** Pausierbarer Takt- bzw. Ankunftsgeber der Linie (US-206). */
  readonly ctl: Breakdown;
  pausedAt: number;
  /** Fertige Einheiten seit Laufbeginn (ohne Reset in der Einschwingphase). */
  finishedTotal: number;
  /** Perlenkette: freigegebene, noch nicht eingesteuerte Einheiten (US-208). */
  readonly sequence: WorkUnit[];
  lookahead: number;
  /** Stationen, die zum Taktende nicht fertig waren (Grundlage der Stillstandsursache). */
  lateStations: StationRt[];
  readonly wip: TimeWeighted;
  readonly leadTime: Tally;
  finished: number;
  readonly stops: Record<StopCause, { count: number; seconds: number }>;
  /** Stillstand je Station und Ursache, Schlüssel `Station/Ursache`. */
  readonly stopsByStation: Map<string, { count: number; seconds: number }>;
}

interface Card {
  readonly partNo: string;
  readonly slotKey: string;
  readonly stopAp: string;
  /** Platz im Supermarkt, falls dieser Bestand führt (sonst unbegrenzt, A-10). */
  readonly smKey: string | undefined;
}

type TourStep =
  | { readonly kind: 'loadAtStation' }
  | { readonly kind: 'drive'; readonly edge: number }
  | { readonly kind: 'stop'; readonly ap: string }
  | { readonly kind: 'unloadAtStation' };

interface PickerRt {
  readonly index: number;
  readonly bd: Breakdown;
  job: { readonly ri: number; readonly card: Card } | undefined;
  staffed: boolean;
}

interface TuggerRt {
  readonly routeId: string;
  readonly vehicleId: string;
  readonly type: VehicleType;
  readonly startAp: string;
  readonly stopAps: readonly string[];
  readonly intervalS: number;
  readonly offsetS: number;
  readonly pickTime: Dist;
  readonly rngHandling: Xoshiro128ss;
  readonly rngPick: Xoshiro128ss;
  /** Kanban-Briefkasten je Haltestelle. */
  readonly mailbox: Map<string, Card[]>;
  /** Vom Fahrer eingesammelte, noch nicht kommissionierte Karten. */
  readonly pickQueue: Card[];
  /** Karten, deren Supermarktfach leer war (Fehlbestand); sie werden nach Nachschub nachgeholt. */
  readonly blockedCards: Set<Card>;
  /** Kommissionierte volle Ladungsträger am Bahnhof. */
  readonly prepared: Card[];
  /** Volle Ladungsträger an Bord. */
  onBoardFull: Card[];
  onBoardEmpty: number;
  collected: Card[];
  plan: TourStep[];
  busy: boolean;
  pendingDeparture: boolean;
  scheduledDeparture: number;
  tourStart: number;
  state: TuggerState;
  readonly timer: StateTimer<TuggerState>;
  motion: Motion | undefined;
  position: { x: number; y: number };
  distanceLoadedM: number;
  distanceEmptyM: number;
  tours: number;
  lateDepartures: number;
  readonly tourTime: Tally;
  readonly loadFactor: Tally;
  readonly edgePasses: Map<number, number>;
  readonly bd: Breakdown;
  /** Fahrer:in zugeordnet (US-211). */
  staffed: boolean;
  wasDown: boolean;
  /** Pausierbarer Fahrplan (V-18). */
  readonly timetable: Breakdown;
  frozenEnd: { x: number; y: number } | undefined;
}

/**
 * Transportbeziehung im Auswertungszeitraum (US-305): bewegte Ladungsträger von Objekt zu Objekt je
 * Ladungsart und Fahrzeugart. Die Entfernung ist der kürzeste freigegebene Fahrweg zwischen den
 * Andienpunkten (A-66).
 */
export interface TransportRecord {
  readonly from: string;
  readonly to: string;
  readonly load: 'full' | 'empty';
  readonly vehicleKind: string;
  /** Bewegte Ladungsträger (LT). */
  readonly lt: number;
  /** Anzahl der Fahrten bzw. Lastspiele mit dieser Beziehung. */
  readonly trips: number;
  /** Kürzester Fahrweg zwischen den Andienpunkten in m; NaN, wenn keiner existiert. */
  readonly distanceM: number;
}

export interface RunResult {
  readonly eventCount: number;
  readonly eventLogHash: string;
  readonly kpis: Readonly<Record<string, number>>;
  readonly stationStates: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly tuggerStates: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly missingPartEvents: Readonly<Record<string, number>>;
  readonly stockMean: Readonly<Record<string, number>>;
  /** Exaktes Minimum des Bestands je Regalplatz in Stück über den Auswertungszeitraum (K2). */
  readonly stockMin: Readonly<Record<string, number>>;
  /**
   * Exakte Leerzeit je Regalplatz in s über den Auswertungszeitraum (Kalenderzeit, K2): Bestand
   * kleiner als der größte Bedarf je Einheit an diesem Platz (V-26).
   */
  readonly stockEmptyS: Readonly<Record<string, number>>;
  readonly edgePasses: Readonly<Record<string, number>>;
  /**
   * Durchfahrten im Auswertungszeitraum je Fahrzeugart (tugger, forklift, agv) und Kante; Summe über
   * die Arten ergibt `edgePasses` (US-304).
   */
  readonly edgePassesByKind: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Von-Nach-Beziehungen im Auswertungszeitraum (US-305). */
  readonly transports: readonly TransportRecord[];
  /** Abgeschlossene Wartezeit vor belegten Kanten im Auswertungszeitraum, s je Kante (US-204). */
  readonly edgeWaitS: Readonly<Record<string, number>>;
  readonly deadlocks: readonly DeadlockRecord[];
  readonly conservation: readonly ConservationRecord[];
  /** Bandstillstand je verursachender Station und Ursache im Auswertungszeitraum (US-301). */
  readonly stopsByStation: readonly StopRecord[];
  /** Bestandsverläufe über den ganzen Lauf einschließlich Einschwingphase (US-301). */
  readonly series: TimeSeriesResult;
}

export interface StopRecord {
  readonly line: string;
  readonly station: string;
  readonly cause: StopCause;
  readonly count: number;
  readonly seconds: number;
}

export interface ConservationRecord {
  readonly slotKey: string;
  readonly initialPcs: number;
  readonly receivedPcs: number;
  readonly consumedPcs: number;
  readonly onHandPcs: number;
}

export interface VehicleSnapshot {
  readonly id: string;
  readonly kind: 'tugger' | 'forklift' | 'agv';
  readonly state: TuggerState;
  readonly x: number;
  readonly y: number;
  readonly motion: Motion | undefined;
  readonly fullOnBoard: number;
  readonly emptyOnBoard: number;
}

export interface Snapshot {
  readonly time: number;
  readonly stations: readonly {
    readonly id: string;
    readonly state: StationState;
    readonly unit?: string;
    readonly missingParts: readonly string[];
    readonly missingCount: number;
  }[];
  readonly lines: readonly {
    readonly id: string;
    readonly stopped: boolean;
    readonly finished: number;
    /** Stationen, auf die die stehende Linie wartet, mit Zustand und fehlenden Teilen. */
    readonly waitingFor: readonly {
      readonly station: string;
      readonly state: StationState;
      readonly parts: readonly string[];
    }[];
    /**
     * Ursache des laufenden Bandstillstands nach derselben Regel wie die Verbuchung (Befund K1):
     * Störung vor Personalmangel vor Fehlteil vor Taktüberschreitung, bezogen auf den Takt.
     */
    readonly stop?: {
      readonly cause: StopCause;
      readonly station: string;
      readonly parts: readonly string[];
    };
  }[];
  /** Kalenderzustand (US-206): Pause bzw. schichtfreie Zeit mit Ende, aktuelle Schicht. */
  readonly calendar?: {
    readonly weekday: number;
    readonly shiftTypeId: string | undefined;
    readonly pause: 'break' | 'offShift' | undefined;
    readonly pauseUntil: number | undefined;
  };
  /** Erkannte Verklemmungen im Wegenetz (US-204, Befund H4). */
  readonly deadlocks: readonly DeadlockRecord[];
  readonly vehicles: readonly VehicleSnapshot[];
  readonly slots: readonly {
    readonly key: string;
    readonly fullLT: number;
    readonly maxFullLT: number;
    readonly openPcs: number;
  }[];
  readonly kpis: Readonly<Record<string, number>>;
}

const slotKeyOf = (objectId: string, partNo: string) => `${objectId}/${partNo}`;

export class FactoryModel {
  readonly sim: Simulator<ModelEvent>;
  readonly graph: WayGraph;
  private readonly stats = new StatsRegistry();
  private readonly lines: LineRt[] = [];
  private readonly tuggers: TuggerRt[] = [];
  private readonly slots = new Map<string, SlotState>();
  /** Regalplätze an Linienregalen: Bestand je Sachnummer in LT-Äquivalenten (`slot:`, US-301, K2). */
  private readonly lineRackSlots: string[] = [];
  /** Versorgungsbereich je begrenztem Bereitstellplatz für die Bestandskennzahlen (A-64). */
  private readonly slotArea = new Map<string, 'line' | 'supermarket'>();
  private readonly planning: ReadonlyMap<string, SlotPlanning>;
  private readonly slotKeys = new Map<SlotState, string>();
  private readonly slotStation = new Map<string, { line: number; station: number }>();
  private readonly kanbanBySlot = new Map<
    string,
    { trigger: 'onEmpty' | 'onFirstPick'; route: number; stopAp: string; smKey: string | undefined }
  >();
  private readonly logistics: Intralogistics;
  private readonly traffic: TrafficControl;
  /** Fortsetzung eines Fahrzeugs nach Zuteilung eines Wegsegments, je Fahrzeug-ID. */
  private readonly resumeAfterGrant = new Map<string, () => void>();
  /** Umplanung je Fahrzeug bei Deadlock (US-213): Vorrang und Neuplanung der Fahrschritte. */
  private readonly reroutes = new Map<
    string,
    { priority: () => number; replan: (blockedEdge: number) => boolean }
  >();
  /** Störungsmodelle aller Ressourcen nach Ressourcen-ID (US-205). */
  private readonly breakdowns = new Map<string, Breakdown>();
  private smShortages = 0;
  private disruptionsApplied = 0;
  /** JIS-Versorgungen und Zuordnung Sachnummer → Versorgung (US-208). */
  private readonly jis: JisSupply[] = [];
  private readonly jisByPart = new Map<string, JisSupply>();
  /** Kommissionierpool (US-211). */
  private readonly pickers: PickerRt[] = [];
  private readonly pickersBusy: TimeWeighted;
  private readonly shifts: ShiftController;
  private readonly stockStats = new Map<string, TimeWeighted>();
  /**
   * Stückgenaue FIFO-Flussbuchung je Platz für Little an Verbauort und Supermarkt (V-9): Zugänge
   * als (Zeitpunkt, Stück), Abgänge entnehmen von vorn. Grundlage sind die kumulierten Zähler
   * `receivedPcs` und `consumedPcs`, unabhängig von der Bestandsstatistik.
   */
  private readonly flows = new Map<
    string,
    { q: [number, number][]; head: number; received: number; consumed: number }
  >();
  private readonly flowAcc = {
    line: { departedPcs: 0, sojournPcsS: 0, windowPcsS: 0 },
    supermarket: { departedPcs: 0, sojournPcsS: 0, windowPcsS: 0 },
  };
  /**
   * Indikator „Platz nicht lieferfähig“ (0/1) je Regalplatz: Bestand kleiner als der größte Bedarf
   * je Einheit, denn `consume` entnimmt nicht teilweise (V-26). Integral = exakte Leerzeit (K2).
   */
  private readonly emptyStats = new Map<string, TimeWeighted>();
  /** Größter Bedarf je Einheit an einem Platz (Stück); ohne Bedarf 1. */
  private readonly slotMaxNeed = new Map<string, number>();
  private readonly missingEvents = new Map<string, number>();
  private readonly pendingMissing: string[] = [];
  private readonly routes: Map<string, RouteTable> = new Map();
  /** Transportjournal je Beziehung `von|nach|Ladung|Fahrzeugart|AP von|AP nach` (US-305). */
  private readonly transportLog = new Map<
    string,
    {
      fromAp: string;
      toAp: string;
      load: 'full' | 'empty';
      vehicleKind: string;
      lt: number;
      trips: number;
    }
  >();
  private nextUnitId = 0;
  private warmUpDone: boolean;
  private ended = false;
  /** Bestandsverläufe für das Dashboard (US-301). */
  private readonly series: SeriesRecorder;
  private readonly evalStart: number;
  readonly endTime: number;

  constructor(
    private readonly scenario: Scenario,
    private readonly streams: RngStreams,
  ) {
    this.planning = slotPlanning(scenario);
    this.sim = new Simulator<ModelEvent>({ describe: describeEvent });
    this.sim.setHandler((ev) => {
      this.handle(ev.payload);
    });
    this.graph = buildWayGraph(scenario);
    this.traffic = new TrafficControl(
      this.graph,
      new Map(scenario.layout.ways.map((w) => [w.id, w.capacityVehicles])),
      () => this.sim.now,
      (agent) => {
        this.sim.schedule(0, { k: 'trafficGrant', agent });
      },
      () => {
        // Auflösung als eigenes Ereignis zum selben Zeitpunkt, nachdem der Anfragende seinen Plan
        // wiederhergestellt hat (V-22).
        this.sim.schedule(0, { k: 'resolveDeadlock', index: this.traffic.deadlocks.length - 1 });
      },
    );
    this.evalStart = scenario.experiment.warmUpS;
    this.endTime = scenario.experiment.warmUpS + scenario.experiment.runLengthS;
    this.warmUpDone = this.evalStart === 0;
    this.series = new SeriesRecorder(seriesInterval(this.endTime), () => this.seriesValues());
    this.sim.setAdvanceListener((to) => {
      this.series.advanceTo(to);
    });
    this.buildSlots();
    for (const p of scenario.supply) {
      if (p.kind !== 'jis') continue;
      const j = new JisSupply(
        p,
        this.jis.length,
        this.sim,
        this.streams.stream(`jis/${String(this.jis.length)}`),
        (start, d) => this.shifts.afterOperating(start, d),
      );
      this.jis.push(j);
      for (const pn of p.partNos) this.jisByPart.set(pn, j);
    }
    scenario.lines.forEach((l, i) => this.lines.push(this.buildLine(l, i)));
    // Leerindikator mit dem nun bekannten Bedarf je Einheit neu setzen (Zeitpunkt 0, V-26)
    for (const [key, slot] of this.slots) this.recordStock(key, slot);
    scenario.tuggerRoutes.forEach((r, i) => this.tuggers.push(this.buildTugger(r.id, i)));
    this.tuggers.forEach((t, i) => {
      this.traffic.register({ id: t.vehicleId, lengthM: t.type.lengthM });
      this.resumeAfterGrant.set(t.vehicleId, () => {
        this.runNextStep(i);
      });
      this.reroutes.set(t.vehicleId, {
        // Vorrang (US-213): Routenzug vor Stapler; umgeplant wird das Fahrzeug mit dem kleinsten Wert.
        priority: () => 2,
        replan: (blocked) =>
          replanDrives(
            t.plan,
            (st) => (st.kind === 'drive' ? st.edge : undefined),
            (edge) => ({ kind: 'drive' as const, edge }),
            this.graph,
            t.type.kind,
            blocked,
          ),
      });
    });
    this.logistics = new Intralogistics({
      sim: this.sim,
      scenario,
      graph: this.graph,
      streams,
      stats: this.stats,
      traffic: this.traffic,
      registerResume: (agent, resume) => {
        this.resumeAfterGrant.set(agent, resume);
      },
      registerBreakdown: (res, bd) => {
        this.breakdowns.set(res, bd);
      },
      registerReroute: (agent, priority, replan) => {
        this.reroutes.set(agent, { priority, replan });
      },
      vehicleFailed: (agent, widthM) => {
        this.onVehicleFailed(agent, widthM);
      },
      jisDelivered: (supply, rack) => {
        this.onJisDelivered(supply, rack);
      },
      jisTakeEmpty: (supply) => {
        const j = this.jis[supply];
        if (!j || j.emptyRacks === 0) return 0;
        j.emptyRacks--;
        return 1;
      },
      slot: (key) => this.slots.get(key),
      recordTransport: (fromAp, toAp, load, vehicleKind, lt) => {
        this.recordTransport(fromAp, toAp, load, vehicleKind, lt);
      },
      stockChanged: (key) => {
        this.stockChanged(key);
      },
    });
    this.pickersBusy = this.stats.register(new TimeWeighted(0, 0));
    const p = scenario.personnel;
    const pickerCount =
      p && roleModelled(p, 'picker')
        ? Math.max(0, ...this.pickerHeadcounts(scenario))
        : Math.max(1, this.tuggers.length);
    for (let i = 0; i < pickerCount; i++) {
      const pk: PickerRt = {
        index: i,
        job: undefined,
        staffed: true,
        bd: new Breakdown(
          this.sim,
          undefined,
          this.streams.stream(`picker/${String(i)}`),
          `P${String(i)}`,
          {
            onStatus: () => undefined,
          },
        ),
      };
      this.pickers.push(pk);
    }
    this.shifts = new ShiftController(
      scenario,
      {
        sim: this.sim,
        applyPause: (line, logistics) => {
          this.applyPause(line, logistics);
        },
        applyStaffing: (staffing) => {
          this.applyStaffing(staffing);
        },
        busyTotals: () => this.busyTotals(),
        finishedTotal: () => this.lines.reduce((a, l) => a + l.finishedTotal, 0),
      },
      this.evalStart,
      this.endTime,
    );
    for (const key of this.slots.keys()) this.logistics.checkReorder(key);
    if (this.evalStart > 0) this.sim.scheduleAt(this.evalStart, { k: 'warmUpEnd' }, -10);
    // Auswertungszeitraum halboffen [warmUp, Ende): Das Ende-Ereignis hat Vorrang vor gleichzeitigen Ereignissen.
    this.sim.scheduleAt(this.endTime, { k: 'endOfRun' }, -20);
    // Geplante Störereignisse einplanen (US-209); Lieferverzüge wirken in der Anlieferplanung.
    (scenario.disruptions ?? []).forEach((d, index) => {
      if (d.kind !== 'supplierDelay') this.sim.scheduleAt(d.atS, { k: 'disruption', index });
    });
    // Kalenderzustand und Besetzung zu t = 0 vor dem ersten Takt anwenden (US-206, US-211).
    this.shifts.start();
    this.seedSequences();
    // Karten vor dem ersten Takt anlegen: Danach öffnet ST-010 bereits einen Behälter, und die
    // Rechnung cards − volle LT ergäbe eine Karte zu viel (V-12).
    this.seedKanbanLoops();
    this.lines.forEach((l, i) => {
      if (l.spec.mode === 'synchronous') this.transfer(i);
      else this.scheduleArrival(i, 0);
    });
    this.tuggers.forEach((t, i) => {
      t.scheduledDeparture = t.offsetS;
      t.timetable.task(t.offsetS, { k: 'tuggerDeparture', route: i });
    });
  }

  // ---------------------------------------------------------------- Aufbau

  private buildSlots(): void {
    const s = this.scenario;
    const parts = new Map(s.parts.map((p) => [p.partNo, p]));
    const unlimited = new Set(
      s.supply
        .filter((p) => p.kind === 'unlimited')
        .map((p) => slotKeyOf(p.pointOfUseId, p.partNo)),
    );
    const routeIndex = new Map(s.tuggerRoutes.map((r, i) => [r.id, i]));
    for (const o of s.layout.objects) {
      const objSlots =
        o.type === 'lineRack' || o.type === 'stagingArea' || o.type === 'storage'
          ? o.slots
          : o.type === 'supermarket'
            ? (o.slots ?? [])
            : [];
      for (const sl of objSlots) {
        const key = slotKeyOf(o.id, sl.partNo);
        const part = parts.get(sl.partNo);
        if (!part) continue;
        const slot = createSlot(
          sl.partNo,
          part.qtyPerContainer,
          sl.maxFullLT,
          sl.initialFullLT,
          unlimited.has(key),
        );
        this.slots.set(key, slot);
        this.slotKeys.set(slot, key);
        if (o.type === 'lineRack' && !slot.unlimited) this.lineRackSlots.push(key);
        if (!slot.unlimited && (o.type === 'lineRack' || o.type === 'stagingArea'))
          this.slotArea.set(key, 'line');
        if (!slot.unlimited && o.type === 'supermarket') this.slotArea.set(key, 'supermarket');
        this.stockStats.set(key, this.stats.register(new TimeWeighted(0, onHandPcs(slot))));
        if (this.slotArea.has(key)) {
          const pcs = onHandPcs(slot);
          this.flows.set(key, {
            q: pcs > 0 ? [[0, pcs]] : [],
            head: 0,
            received: slot.receivedPcs,
            consumed: slot.consumedPcs,
          });
        }
        this.emptyStats.set(
          key,
          this.stats.register(new TimeWeighted(0, onHandPcs(slot) <= 0 ? 1 : 0)),
        );
      }
    }
    for (const p of s.supply) {
      if (p.kind !== 'kanban') continue;
      const obj = s.layout.objects.find((o) => o.id === p.pointOfUseId);
      const stopAp = obj?.accessPoints[0]?.id;
      const route = routeIndex.get(p.tuggerRouteId);
      if (!stopAp || route === undefined)
        throw new Error(`Kanban ${p.partNo}@${p.pointOfUseId}: keine Haltestelle bzw. Route`);
      const routeSpec = s.tuggerRoutes[route];
      if (!routeSpec?.stops.some((st) => st.accessPointId === stopAp)) {
        throw new Error(
          `Kanban ${p.partNo}@${p.pointOfUseId}: Haltestelle ${stopAp} liegt nicht auf Route ${p.tuggerRouteId}`,
        );
      }
      const smKey = slotKeyOf(p.sourceId, p.partNo);
      this.kanbanBySlot.set(slotKeyOf(p.pointOfUseId, p.partNo), {
        trigger: p.trigger,
        route,
        stopAp,
        smKey: this.slots.has(smKey) ? smKey : undefined,
      });
    }
  }

  private buildLine(spec: AssemblyLine, li: number): LineRt {
    const s = this.scenario;
    // Verbauorte je Station: Linienregale und GLT-Bereitstellflächen
    const pointsOfUse = new Map<string, string[]>();
    for (const o of s.layout.objects) {
      if (o.type === 'lineRack' || o.type === 'stagingArea') {
        pointsOfUse.set(o.stationId, [...(pointsOfUse.get(o.stationId) ?? []), o.id]);
      }
    }
    const stations: StationRt[] = spec.stations.map((st, si) => {
      const needs = new Map<string, Requirement[]>();
      const jisNeed = new Map<string, string>();
      let jisOf: JisSupply | undefined;
      for (const v of s.products) {
        const agg = new Map<string, number>();
        for (const b of s.bom) {
          if (b.stationId !== st.id || (b.productVariantId !== '*' && b.productVariantId !== v.id))
            continue;
          agg.set(b.partNo, (agg.get(b.partNo) ?? 0) + b.qtyPerUnit);
        }
        const reqs: Requirement[] = [];
        for (const [partNo, qty] of agg) {
          const jis = this.jisByPart.get(partNo);
          if (jis) {
            // JIS-Teil: Versorgung über die Sequenz, nicht über einen Bereitstellplatz (US-208).
            jisNeed.set(v.id, partNo);
            jisOf = jis;
            continue;
          }
          const objId = (pointsOfUse.get(st.id) ?? []).find((id) =>
            this.slots.has(slotKeyOf(id, partNo)),
          );
          const slot = objId ? this.slots.get(slotKeyOf(objId, partNo)) : undefined;
          if (!slot || !objId)
            throw new Error(`Station ${st.id}: kein Bereitstellplatz für ${partNo}`);
          this.slotStation.set(slotKeyOf(objId, partNo), { line: li, station: si });
          reqs.push({ slot, qty });
          const key = slotKeyOf(objId, partNo);
          this.slotMaxNeed.set(key, Math.max(this.slotMaxNeed.get(key) ?? 1, qty));
        }
        needs.set(v.id, reqs);
      }
      const holder: { st?: StationRt } = {};
      const bd = new Breakdown(
        this.sim,
        st.failure,
        this.streams.stream(`failure/${st.id}`),
        st.id,
        {
          onStatus: () => {
            const s = holder.st;
            if (!s) return;
            if (s.bd.down) s.failedInCycle = true;
            s.timer.set(this.sim.now, s.bd.display(s.state));
          },
        },
      );
      this.breakdowns.set(st.id, bd);
      const rt: StationRt = {
        id: st.id,
        processTime: st.processTimeS,
        rng: this.streams.stream(`process/${st.id}`),
        needs,
        unit: undefined,
        state: 'empty',
        timer: this.stats.register(new StateTimer<StationState>(0, 'empty')),
        missingInCycle: false,
        missingParts: [],
        missingCount: 0,
        bd,
        failedInCycle: false,
        requiredWorkers: st.requiredWorkers ?? 1,
        staffed: true,
        unstaffedInCycle: false,
        jis: jisOf,
        jisNeed,
        jisOverride: false,
        jisEmergencyPending: false,
        cycleMissing: [],
      };
      holder.st = rt;
      return rt;
    });
    const lineHolder: { l?: LineRt } = {};
    const line: LineRt = {
      spec,
      stations,
      buffers: spec.stations.slice(1).map(() => []),
      bufferCaps: spec.buffersBetween ?? spec.stations.slice(1).map(() => 0),
      queue: [],
      mixRng: this.streams.stream(`program/${spec.id}`),
      arrivalRng: this.streams.stream(`arrival/${spec.id}`),
      due: 0,
      stoppedSince: undefined,
      lineTimer: this.stats.register(
        new StateTimer<'running' | 'stopped' | 'paused'>(0, 'running'),
      ),
      ctl: new Breakdown(this.sim, undefined, this.streams.stream(`line/${spec.id}`), spec.id, {
        onSuspend: () => {
          const l = lineHolder.l;
          if (!l) return;
          l.pausedAt = this.sim.now;
          l.lineTimer.set(this.sim.now, 'paused');
        },
        onResume: () => {
          const l = lineHolder.l;
          if (!l) return;
          // Pausen zählen weder zur Taktzeit noch zum Bandstillstand (A-08).
          const shift = this.sim.now - l.pausedAt;
          l.due += shift;
          if (l.stoppedSince !== undefined) l.stoppedSince += shift;
          l.lineTimer.set(this.sim.now, l.stoppedSince !== undefined ? 'stopped' : 'running');
        },
        onStatus: () => undefined,
      }),
      pausedAt: 0,
      finishedTotal: 0,
      sequence: [],
      lookahead: 0,
      lateStations: [],
      wip: this.stats.register(new TimeWeighted(0, 0)),
      leadTime: this.stats.register(new Tally()),
      finished: 0,
      stops: {
        missingPart: { count: 0, seconds: 0 },
        failure: { count: 0, seconds: 0 },
        staffing: { count: 0, seconds: 0 },
        overrun: { count: 0, seconds: 0 },
      },
      stopsByStation: new Map(),
    };
    lineHolder.l = line;
    return line;
  }

  private buildTugger(routeId: string, ri: number): TuggerRt {
    const s = this.scenario;
    const route = s.tuggerRoutes[ri];
    const vehicle = s.fleet.find((v) => v.id === route?.vehicleId);
    const type = s.catalog.vehicleTypes.find((t) => t.id === vehicle?.typeId);
    const source = s.supply.find((p) => p.kind === 'kanban' && p.tuggerRouteId === routeId);
    const sm = s.layout.objects.find((o) => source?.kind === 'kanban' && o.id === source.sourceId);
    if (!route || !vehicle || !type) throw new Error(`Route ${routeId}: Fahrzeug oder Typ fehlt`);
    if (!this.routes.has(type.kind))
      this.routes.set(type.kind, new RouteTable(this.graph, type.kind));
    const start = this.graph.accessPoints.get(route.startAccessPointId);
    const holder: { t?: TuggerRt } = {};
    const bd = new Breakdown(
      this.sim,
      type.failure,
      this.streams.stream(`failure/${vehicle.id}`),
      vehicle.id,
      {
        onSuspend: () => {
          if (holder.t) freezeMotion(holder.t, this.sim.now);
        },
        onResume: (rest) => {
          if (holder.t) resumeMotion(holder.t, this.sim.now, rest);
        },
        onStatus: () => {
          const t = holder.t;
          if (!t) return;
          t.timer.set(this.sim.now, t.bd.display(t.state));
          this.traffic.setHeld(t.vehicleId, t.bd.held);
          if (t.bd.down && !t.wasDown) this.onVehicleFailed(t.vehicleId, t.type.widthM);
          t.wasDown = t.bd.down;
        },
      },
    );
    this.breakdowns.set(vehicle.id, bd);
    const rt: TuggerRt = {
      routeId,
      vehicleId: vehicle.id,
      type,
      startAp: route.startAccessPointId,
      stopAps: route.stops.map((st) => st.accessPointId),
      intervalS: route.cycle.intervalS,
      offsetS: route.cycle.offsetS,
      pickTime: sm?.type === 'supermarket' ? sm.pickTimePerLtS : { kind: 'const', value: 0 },
      rngHandling: this.streams.stream(`handling/${vehicle.id}`),
      rngPick: this.streams.stream(`picking/${routeId}`),
      mailbox: new Map(route.stops.map((st) => [st.accessPointId, []])),
      pickQueue: [],
      blockedCards: new Set(),
      prepared: [],
      onBoardFull: [],
      onBoardEmpty: 0,
      collected: [],
      plan: [],
      busy: false,
      pendingDeparture: false,
      scheduledDeparture: 0,
      tourStart: 0,
      state: 'idle',
      timer: this.stats.register(new StateTimer<TuggerState>(0, 'idle')),
      motion: undefined,
      position: start ? { ...start.position } : { x: 0, y: 0 },
      distanceLoadedM: 0,
      distanceEmptyM: 0,
      tours: 0,
      lateDepartures: 0,
      tourTime: this.stats.register(new Tally()),
      loadFactor: this.stats.register(new Tally()),
      edgePasses: new Map(),
      bd,
      staffed: true,
      wasDown: false,
      timetable: new Breakdown(
        this.sim,
        undefined,
        this.streams.stream(`timetable/${routeId}`),
        `TT-${routeId}`,
        { onStatus: () => undefined },
      ),
      frozenEnd: undefined,
    };
    holder.t = rt;
    return rt;
  }

  /**
   * Kartenzahl des Regelkreises aus `supply.cards` (V-5): Volle Behälter am Platz zählen als
   * gebundene Karten; die übrigen (cards − Anfangsbestand) liegen zu Beginn in der Kommissionierung.
   */
  private seedKanbanLoops(): void {
    for (const p of this.scenario.supply) {
      if (p.kind !== 'kanban') continue;
      const key = slotKeyOf(p.pointOfUseId, p.partNo);
      const kb = this.kanbanBySlot.get(key);
      const slot = this.slots.get(key);
      const t = kb ? this.tuggers[kb.route] : undefined;
      if (!kb || !slot || !t) continue;
      const extra = p.cards - slot.fullLT;
      if (extra < 0) {
        throw new Error(
          `Kanban ${p.partNo}@${p.pointOfUseId}: Anfangsbestand ${String(slot.fullLT)} LT übersteigt Kartenzahl ${String(p.cards)}`,
        );
      }
      for (let i = 0; i < extra; i++)
        t.pickQueue.push({ partNo: p.partNo, slotKey: key, stopAp: kb.stopAp, smKey: kb.smKey });
    }
    this.startPicking();
  }

  // ---------------------------------------------------------------- Ereignisse

  private handle(ev: ModelEvent): void {
    switch (ev.k) {
      case 'arrival':
        this.onArrival(ev.line);
        break;
      case 'taktDue':
        this.onTaktDue(ev.line);
        break;
      case 'processEnd':
        this.onProcessEnd(ev.line, ev.station);
        break;
      case 'tuggerDeparture':
        this.onDeparture(ev.route);
        break;
      case 'tuggerTaskDone':
        this.runNextStep(ev.route);
        break;
      case 'pickDone':
        this.onPickDone(ev.picker);
        break;
      case 'calendarTick':
        this.shifts.onTick();
        break;
      case 'disruption':
        this.onDisruption(ev.index);
        break;
      case 'resolveDeadlock': {
        const rec = this.traffic.deadlocks[ev.index];
        if (rec) this.resolveDeadlock(rec);
        break;
      }
      case 'jisArrival':
        this.logistics.onJisArrival(ev.supply, ev.rack, this.jis[ev.supply]?.policy);
        break;
      case 'jisEmergency':
        this.onJisEmergency(ev.line, ev.station);
        break;
      case 'forkliftTaskDone':
        this.logistics.onTaskDone(ev.vehicle);
        break;
      case 'truckArrival':
        this.logistics.onTruckArrival(ev.window);
        break;
      case 'truckReady':
        this.logistics.onTruckReady(ev.truck, ev.receiver);
        break;
      case 'trafficGrant':
        this.resumeAfterGrant.get(ev.agent)?.();
        break;
      case 'breakdown':
        this.breakdowns.get(ev.res)?.onBreakdown();
        break;
      case 'repaired':
        this.breakdowns.get(ev.res)?.onRepaired();
        break;
      case 'vehicleRecovered':
        // Bergezeit abgelaufen: Ein noch gestörtes Fahrzeug gibt sein Wegsegment frei (A-40).
        // Ein inzwischen wartendes Fahrzeug bleibt in der Warteschlange (V-24).
        if (this.breakdowns.get(ev.agent)?.down && this.traffic.waitingFor(ev.agent) === undefined)
          this.traffic.leave(ev.agent);
        break;
      case 'replacementDue':
        this.logistics.onReplacementDue(ev.vehicle);
        break;
      case 'warmUpEnd':
        this.onWarmUpEnd();
        break;
      case 'endOfRun':
        this.ended = true;
        this.sim.stop();
        break;
    }
  }

  private onWarmUpEnd(): void {
    const now = this.sim.now;
    this.stats.resetAll(now);
    for (const acc of Object.values(this.flowAcc)) {
      acc.departedPcs = 0;
      acc.sojournPcsS = 0;
      acc.windowPcsS = 0;
    }
    for (const l of this.lines) {
      l.finished = 0;
      l.stops.missingPart = { count: 0, seconds: 0 };
      l.stops.overrun = { count: 0, seconds: 0 };
      l.stops.failure = { count: 0, seconds: 0 };
      l.stops.staffing = { count: 0, seconds: 0 };
      l.stopsByStation.clear();
      for (const st of l.stations) st.missingCount = 0;
      // Ein Fehlteil, das in der Einschwingphase begann und andauert, zählt im Auswertungszeitraum (V-7).
      for (const st of l.stations) {
        if (st.state !== 'missingPart') continue;
        st.missingCount = 1;
        for (const partNo of st.missingParts) this.pendingMissing.push(partNo);
      }
      // Ein laufender Stillstand wird ab dem Ende der Einschwingphase gezählt. Liegt es in einer
      // Pause, verschiebt onResume den Beginn um die ganze Pause; Bezug ist dann der Pausenbeginn,
      // damit der Stillstand ab Pausenende zählt (V-27).
      if (l.stoppedSince !== undefined) l.stoppedSince = l.ctl.held ? l.pausedAt : now;
    }
    for (const t of this.tuggers) {
      t.distanceLoadedM = 0;
      t.distanceEmptyM = 0;
      t.tours = 0;
      t.lateDepartures = 0;
      t.edgePasses.clear();
    }
    this.transportLog.clear();
    this.logistics.resetForWarmUp();
    this.traffic.resetStats();
    this.shifts.onWarmUpEnd();
    for (const j of this.jis) j.resetStats();
    // Wie bei Fehlteilen (V-7): eine andauernde Notversorgung zählt im Auswertungszeitraum.
    for (const l of this.lines) {
      for (const st of l.stations) {
        if (st.jis && st.jisEmergencyPending) {
          st.jis.wrongParts++;
          st.jis.emergencyDeliveries++;
        }
        if (
          st.jis &&
          !st.jisEmergencyPending &&
          st.state === 'missingPart' &&
          st.jis.peek() === undefined
        )
          st.jis.missingPositionEvents++;
      }
    }
    for (const bd of this.breakdowns.values()) bd.resetStats();
    // Fehlbestände, die in der Einschwingphase begannen und andauern, zählen im Auswertungszeitraum.
    this.smShortages = this.tuggers.reduce((a, t) => a + t.blockedCards.size, 0);
    this.missingEvents.clear();
    for (const partNo of this.pendingMissing.splice(0)) {
      this.missingEvents.set(partNo, (this.missingEvents.get(partNo) ?? 0) + 1);
    }
    this.warmUpDone = true;
  }

  /** Fachlicher Zustand; Statistik und Anzeige zeigen Störung bzw. Pause vorrangig. */
  private setStation(st: StationRt, state: StationState): void {
    st.state = state;
    st.timer.set(this.sim.now, st.bd.display(state));
  }

  private newUnit(line: LineRt): WorkUnit {
    const u = line.mixRng.nextFloat();
    let acc = 0;
    let variantId = this.scenario.products[this.scenario.products.length - 1]?.id ?? '';
    for (const p of this.scenario.products) {
      acc += p.mixShare;
      if (u < acc) {
        variantId = p.id;
        break;
      }
    }
    return { id: this.nextUnitId++, variantId, released: this.sim.now };
  }

  /**
   * Nächste Einheit aus der Perlenkette (US-208): Mit JIS an der Linie wird jede Einheit
   * `lookahead` Takte vor dem Einsteuern freigegeben und löst dabei ihren Sequenzabruf aus.
   */
  private nextInSequence(line: LineRt): WorkUnit {
    if (line.lookahead === 0) return this.newUnit(line);
    const u = this.newUnit(line);
    line.sequence.push(u);
    for (const st of line.stations) {
      const pn = st.jisNeed.get(u.variantId);
      if (pn && st.jis) st.jis.callOff(pn, u.id);
    }
    return line.sequence.shift() ?? u;
  }

  /**
   * Einsteuern der nächsten Einheit in die Linie: Die Durchlaufzeit zählt ab hier, nicht ab dem
   * Sequenzabruf der Perlenkette (Befund K-neu-1 des ui-reviewer).
   */
  private enterLine(line: LineRt): WorkUnit {
    const u = this.nextInSequence(line);
    return line.lookahead > 0 ? { ...u, released: this.sim.now } : u;
  }

  /** Perlenkette zu Laufbeginn füllen; die zugehörigen Gestelle stehen bereit bzw. sind unterwegs. */
  private seedSequences(): void {
    this.lines.forEach((line) => {
      const supplies = new Map<JisSupply, JisPosition[]>();
      for (const st of line.stations) if (st.jis) supplies.set(st.jis, []);
      if (supplies.size === 0 || line.spec.release.kind !== 'takt') return;
      const lead = Math.max(...[...supplies.keys()].map((j) => j.policy.callOffLeadTimeS));
      line.lookahead = Math.max(1, Math.ceil(lead / line.spec.taktTimeS));
      for (let i = 0; i < line.lookahead; i++) {
        const u = this.newUnit(line);
        line.sequence.push(u);
        for (const st of line.stations) {
          const pn = st.jisNeed.get(u.variantId);
          if (pn && st.jis) supplies.get(st.jis)?.push({ unitId: u.id, partNo: pn });
        }
      }
      for (const [jis, parts] of supplies) jis.seed(parts, line.spec.taktTimeS);
    });
  }

  /**
   * Sequenzprüfung vor Bearbeitungsbeginn (US-208): Fehlt die nächste Position, wartet die Station
   * (fehlende Sequenzposition); passt die Variante nicht (Vertauschung), wird die Position entnommen
   * und eine Notversorgung ausgelöst. Liefert `true`, wenn die Bearbeitung beginnen kann.
   */
  private takeJis(st: StationRt): number | undefined {
    const unit = st.unit;
    const need = unit ? st.jisNeed.get(unit.variantId) : undefined;
    const jis = st.jis;
    if (!unit || !need || !jis) return 0;
    if (st.jisOverride) {
      st.jisOverride = false;
      return 0;
    }
    if (st.jisEmergencyPending) return undefined;
    const enterMissing = () => {
      if (st.state !== 'missingPart') {
        this.missingEvents.set(need, (this.missingEvents.get(need) ?? 0) + 1);
        st.missingCount++;
      }
      st.missingParts = [need];
      st.cycleMissing = [need];
      st.missingInCycle = true;
      this.setStation(st, 'missingPart');
    };
    const emptyBefore = jis.emptyRacks;
    const r = jis.take(unit.id, need);
    if (jis.emptyRacks > emptyBefore)
      this.logistics.onJisRackEmptied(jis.index, jis.emptyRacks, jis.policy);
    if (r.kind === 'ok') return r.extraS;
    if (r.kind === 'missingPosition') {
      if (st.state !== 'missingPart') jis.missingPositionEvents++;
      enterMissing();
      return undefined;
    }
    // Falschteil: Notversorgung mit dem richtigen Teil (A-47).
    st.jisEmergencyPending = true;
    enterMissing();
    const ref = this.stationRef(st);
    if (ref) {
      this.sim.schedule(jis.emergencyDelay(), {
        k: 'jisEmergency',
        line: ref.line,
        station: ref.station,
      });
    }
    return undefined;
  }

  private stationRef(st: StationRt): { line: number; station: number } | undefined {
    for (let li = 0; li < this.lines.length; li++) {
      const si = this.lines[li]?.stations.indexOf(st) ?? -1;
      if (si >= 0) return { line: li, station: si };
    }
    return undefined;
  }

  private onJisEmergency(li: number, si: number): void {
    const st = this.lines[li]?.stations[si];
    if (!st) return;
    st.jisEmergencyPending = false;
    st.jisOverride = true;
    if (st.state === 'missingPart') this.startWork(li, si);
  }

  /** Gestell am Verbauort bereitgestellt: wartende Stationen erneut prüfen. */
  private onJisDelivered(supply: number, rack: number): void {
    const jis = this.jis[supply];
    if (!jis) return;
    jis.delivered(rack);
    this.lines.forEach((l, li) => {
      l.stations.forEach((st, si) => {
        if (st.jis === jis && st.state === 'missingPart' && !st.jisEmergencyPending)
          this.startWork(li, si);
      });
    });
  }

  private finishUnit(line: LineRt, unit: WorkUnit): void {
    line.finished++;
    line.finishedTotal++;
    line.leadTime.add(this.sim.now - unit.released);
    line.wip.add(this.sim.now, -1);
  }

  /** Startet die Bearbeitung, sofern alle Teile verfügbar sind; sonst Fehlteil. */
  private startWork(li: number, si: number): void {
    const line = this.lines[li];
    const st = line?.stations[si];
    if (!line || !st?.unit) return;
    if (!st.staffed) {
      // Ohne Werker:in keine Bearbeitung; Stillstandsursache Personalmangel (US-211).
      st.unstaffedInCycle = true;
      this.setStation(st, 'unstaffed');
      return;
    }
    const reqs = st.needs.get(st.unit.variantId) ?? [];
    const missing = reqs.filter((r) => availablePcs(r.slot) < r.qty);
    if (missing.length > 0) {
      if (st.state !== 'missingPart') {
        for (const r of missing)
          this.missingEvents.set(r.slot.partNo, (this.missingEvents.get(r.slot.partNo) ?? 0) + 1);
        st.missingCount++;
      }
      st.missingParts = missing.map((r) => r.slot.partNo);
      st.cycleMissing = [...st.missingParts];
      st.missingInCycle = true;
      this.setStation(st, 'missingPart');
      return;
    }
    const jisExtraS = this.takeJis(st);
    if (jisExtraS === undefined) return;
    for (const r of reqs) this.withdraw(r.slot, r.qty);
    st.missingParts = [];
    this.setStation(st, 'working');
    // Sequenzkorrektur am JIS-Gestell verlängert die Bearbeitung (A-47).
    st.bd.task(Math.max(0, sample(st.processTime, st.rng)) + jisExtraS, {
      k: 'processEnd',
      line: li,
      station: si,
    });
    st.bd.setOperating(true);
  }

  /** Bestandsstatistik und Leerzeit eines Platzes nach einer Bestandsänderung fortschreiben. */
  private recordStock(key: string, slot: SlotState): void {
    this.recordFlow(key, slot);
    const pcs = onHandPcs(slot);
    this.stockStats.get(key)?.update(this.sim.now, pcs);
    this.emptyStats.get(key)?.update(this.sim.now, pcs < (this.slotMaxNeed.get(key) ?? 1) ? 1 : 0);
  }

  /** FIFO-Flussbuchung seit der letzten Bestandsänderung fortschreiben (V-9). */
  private recordFlow(key: string, slot: SlotState): void {
    const f = this.flows.get(key);
    const area = this.slotArea.get(key);
    if (!f || !area) return;
    const now = this.sim.now;
    const t0 = this.warmUpDone ? this.evalStart : 0;
    const inPcs = slot.receivedPcs - f.received;
    if (inPcs > 0) f.q.push([now, inPcs]);
    f.received = slot.receivedPcs;
    let out = slot.consumedPcs - f.consumed;
    f.consumed = slot.consumedPcs;
    const acc = this.flowAcc[area];
    while (out > 0 && f.head < f.q.length) {
      const e = f.q[f.head];
      if (!e) break;
      const take = Math.min(out, e[1]);
      if (this.warmUpDone) {
        acc.departedPcs += take;
        acc.sojournPcsS += take * (now - e[0]);
        acc.windowPcsS += take * (now - Math.max(e[0], t0));
      }
      e[1] -= take;
      out -= take;
      if (e[1] === 0) f.head++;
    }
    if (f.head > 64 && f.head * 2 > f.q.length) {
      f.q.splice(0, f.head);
      f.head = 0;
    }
  }

  /**
   * Little je Versorgungsbereich (V-9): L = mittlerer Bestand in Stück, λ = Abgänge je s,
   * W = mittlere Verweildauer der abgegangenen Stücke (FIFO). `littleDeviation` ist die relative
   * Abweichung (L − λW)/L mit Randeffekten des Auswertungsfensters; `flowIdentityError` prüft
   * exakt ∫N dt = Σ Verweildauer im Fenster (abgegangene und am Ende vorhandene Stücke).
   */
  private flowKpis(now: number): Record<string, number> {
    const out: Record<string, number> = {};
    const duration = this.evalDuration();
    const t0 = this.warmUpDone ? this.evalStart : 0;
    for (const area of ['line', 'supermarket'] as const) {
      let integral = 0;
      let residual = 0;
      for (const [key, a] of this.slotArea) {
        if (a !== area) continue;
        integral += this.stockStats.get(key)?.integral(now) ?? 0;
        const f = this.flows.get(key);
        if (!f) continue;
        for (let i = f.head; i < f.q.length; i++) {
          const e = f.q[i];
          if (e) residual += e[1] * (now - Math.max(e[0], t0));
        }
      }
      const acc = this.flowAcc[area];
      const p = area === 'line' ? 'lineSide' : 'supermarket';
      const L = duration > 0 ? integral / duration : Number.NaN;
      const lambda = duration > 0 ? acc.departedPcs / duration : Number.NaN;
      const W = acc.departedPcs > 0 ? acc.sojournPcsS / acc.departedPcs : Number.NaN;
      out[`${p}.stockPcsMean`] = L;
      out[`${p}.departedPcsPerH`] = lambda * 3600;
      out[`${p}.sojournMeanMin`] = W / 60;
      out[`${p}.littleDeviation`] = L > 0 && Number.isFinite(W) ? (L - lambda * W) / L : Number.NaN;
      out[`${p}.flowIdentityError`] =
        integral > 0 ? (integral - acc.windowPcsS - residual) / integral : Number.NaN;
    }
    return out;
  }

  private withdraw(slot: SlotState, qty: number): void {
    const key = this.keyOfSlot(slot);
    const events = consume(slot, qty);
    this.recordStock(key, slot);
    for (const e of events) this.onContainerEvent(key, e);
    this.logistics.checkReorder(key);
  }

  /**
   * Zentrale Reaktion auf Bestandsänderungen eines Platzes: Statistik, wartende Stationen,
   * blockierte Kommissionierung und Bestellpunktprüfung.
   */
  private stockChanged(key: string): void {
    const slot = this.slots.get(key);
    if (!slot) return;
    this.recordStock(key, slot);
    this.onReplenished(key);
    if (slot.fullLT > 0) {
      if (this.tuggers.some((t) => t.blockedCards.size > 0)) this.startPicking();
    }
    this.logistics.checkReorder(key);
  }

  private keyOfSlot(slot: SlotState): string {
    const key = this.slotKeys.get(slot);
    if (key === undefined) throw new Error('unbekannter Bereitstellplatz');
    return key;
  }

  private onContainerEvent(key: string, e: ContainerEvent): void {
    const kb = this.kanbanBySlot.get(key);
    if (!kb) return;
    const fires =
      (kb.trigger === 'onEmpty' && e.kind === 'emptied') ||
      (kb.trigger === 'onFirstPick' && e.kind === 'opened');
    if (!fires) return;
    this.tuggers[kb.route]?.mailbox
      .get(kb.stopAp)
      ?.push({ partNo: e.partNo, slotKey: key, stopAp: kb.stopAp, smKey: kb.smKey });
  }

  // -------- synchrone Linie

  private transfer(li: number): void {
    const line = this.lines[li];
    if (!line) return;
    const now = this.sim.now;
    const n = line.stations.length;
    const last = line.stations[n - 1];
    if (last?.unit) this.finishUnit(line, last.unit);
    for (let i = n - 1; i > 0; i--) {
      const st = line.stations[i];
      const prev = line.stations[i - 1];
      if (st && prev) st.unit = prev.unit;
    }
    const first = line.stations[0];
    if (first) {
      first.unit = line.spec.release.kind === 'takt' ? this.enterLine(line) : line.queue.shift();
      if (first.unit) line.wip.add(now, 1);
    }
    line.stations.forEach((st, si) => {
      st.missingInCycle = false;
      st.failedInCycle = false;
      st.unstaffedInCycle = false;
      st.cycleMissing = [];
      if (st.unit) {
        this.setStation(st, 'empty');
        this.startWork(li, si);
      } else this.setStation(st, 'empty');
    });
    line.due = now + line.spec.taktTimeS;
    line.ctl.task(line.spec.taktTimeS, { k: 'taktDue', line: li });
  }

  private lineReady(line: LineRt): boolean {
    return line.stations.every((st) => st.state === 'done' || st.state === 'empty');
  }

  private onTaktDue(li: number): void {
    const line = this.lines[li];
    if (!line) return;
    // Veraltetes Taktereignis: Die Linie wurde zum selben Zeitpunkt bereits weitergetaktet (V-4).
    if (this.sim.now < line.due) return;
    if (this.lineReady(line)) {
      this.transfer(li);
      return;
    }
    line.stoppedSince = this.sim.now;
    line.lateStations = line.stations.filter((st) => st.state !== 'done' && st.state !== 'empty');
    line.lineTimer.set(this.sim.now, 'stopped');
  }

  /**
   * Ursache eines Bandstillstands über alle zum Taktende nicht fertigen Stationen: Störung vor
   * Personalmangel vor Fehlteil vor Taktüberschreitung (Befund K1). Dieselbe Regel gilt für die
   * Verbuchung und die Anzeige; die Merkmale bleiben bis zum Weitertakten erhalten. Bei einer
   * Taktüberschreitung gilt die zuletzt fertig gewordene Station (`finishing`) als Verursacher:
   * Sie war bis unmittelbar vor dem Weitertakten die angezeigte (Befund V-25).
   */
  private stopCauseOf(
    line: LineRt,
    finishing?: StationRt,
  ): { cause: StopCause; station: StationRt } | undefined {
    const late = line.lateStations;
    const first = (f: (st: StationRt) => boolean) => late.find(f);
    const failed = first((st) => st.failedInCycle);
    if (failed) return { cause: 'failure', station: failed };
    const unstaffed = first((st) => st.unstaffedInCycle);
    if (unstaffed) return { cause: 'staffing', station: unstaffed };
    const missing = first((st) => st.missingInCycle);
    if (missing) return { cause: 'missingPart', station: missing };
    const working =
      first((st) => st.state !== 'done') ??
      (finishing && late.includes(finishing) ? finishing : late[late.length - 1]);
    return working ? { cause: 'overrun', station: working } : undefined;
  }

  private trySyncTransfer(li: number, lastStation: StationRt): void {
    const line = this.lines[li];
    if (!line || this.sim.now < line.due || !this.lineReady(line)) return;
    if (line.stoppedSince !== undefined) {
      const duration = this.sim.now - line.stoppedSince;
      const found = this.stopCauseOf(line, lastStation);
      const cause: StopCause = found?.cause ?? 'overrun';
      const station = found?.station ?? lastStation;
      if (duration > 0) {
        line.stops[cause].count++;
        line.stops[cause].seconds += duration;
        const sk = `${station.id}/${cause}`;
        const rec = line.stopsByStation.get(sk) ?? { count: 0, seconds: 0 };
        rec.count++;
        rec.seconds += duration;
        line.stopsByStation.set(sk, rec);
      }
      line.lateStations = [];
      line.stoppedSince = undefined;
      line.lineTimer.set(this.sim.now, 'running');
    }
    this.transfer(li);
  }

  // -------- asynchrone Linie

  private scheduleArrival(li: number, delay: number): void {
    const line = this.lines[li];
    if (line) line.ctl.task(delay, { k: 'arrival', line: li });
  }

  private onArrival(li: number): void {
    const line = this.lines[li];
    if (!line) return;
    const unit = this.newUnit(line);
    line.wip.add(this.sim.now, 1);
    line.queue.push(unit);
    const rel = line.spec.release;
    const delay =
      rel.kind === 'arrival' ? sample(rel.interArrivalS, line.arrivalRng) : line.spec.taktTimeS;
    this.scheduleArrival(li, Math.max(0, delay));
    this.tryStartAsync(li, 0);
  }

  private takeInput(li: number, si: number): WorkUnit | undefined {
    const line = this.lines[li];
    if (!line) return undefined;
    if (si === 0) return line.queue.shift();
    const buffer = line.buffers[si - 1];
    const prev = line.stations[si - 1];
    if (!buffer || !prev) return undefined;
    if (buffer.length > 0) {
      const u = buffer.shift();
      if (prev.state === 'blocked' && prev.unit) {
        buffer.push(prev.unit);
        prev.unit = undefined;
        this.setStation(prev, 'empty');
        this.tryStartAsync(li, si - 1);
      }
      return u;
    }
    if (prev.state === 'blocked' && prev.unit) {
      const u = prev.unit;
      prev.unit = undefined;
      this.setStation(prev, 'empty');
      this.tryStartAsync(li, si - 1);
      return u;
    }
    return undefined;
  }

  private tryStartAsync(li: number, si: number): void {
    const line = this.lines[li];
    const st = line?.stations[si];
    if (!st || (st.state !== 'empty' && st.state !== 'starved')) return;
    const unit = this.takeInput(li, si);
    if (!unit) {
      this.setStation(st, 'starved');
      return;
    }
    st.unit = unit;
    this.startWork(li, si);
  }

  private onProcessEnd(li: number, si: number): void {
    const line = this.lines[li];
    const st = line?.stations[si];
    if (!line || !st?.unit) return;
    st.bd.setOperating(false);
    if (line.spec.mode === 'synchronous') {
      this.setStation(st, 'done');
      this.trySyncTransfer(li, st);
      return;
    }
    const n = line.stations.length;
    if (si === n - 1) {
      this.finishUnit(line, st.unit);
      st.unit = undefined;
      this.setStation(st, 'empty');
      this.tryStartAsync(li, si);
      return;
    }
    const buffer = line.buffers[si];
    const cap = line.bufferCaps[si] ?? 0;
    this.setStation(st, 'blocked');
    if (buffer && buffer.length < cap) {
      buffer.push(st.unit);
      st.unit = undefined;
      this.setStation(st, 'empty');
      this.tryStartAsync(li, si + 1);
      this.tryStartAsync(li, si);
    } else {
      this.tryStartAsync(li, si + 1);
    }
  }

  /** Nach einer Anlieferung: wartende Stationen erneut prüfen. */
  private onReplenished(slotKey: string): void {
    const ref = this.slotStation.get(slotKey);
    const st = ref ? this.lines[ref.line]?.stations[ref.station] : undefined;
    if (ref && st?.state === 'missingPart') this.startWork(ref.line, ref.station);
  }

  // -------- Routenzug und Kommissionierung

  private onDeparture(ri: number): void {
    const t = this.tuggers[ri];
    if (!t) return;
    t.scheduledDeparture = this.sim.now;
    // Fahrplan in Betriebszeit: Pausen verschieben die nächste Abfahrt wie den Linientakt (V-18).
    t.timetable.task(t.intervalS, { k: 'tuggerDeparture', route: ri });
    // Unterwegs, in der Pause oder ohne Fahrer:in: Abfahrt nachholen, sobald möglich.
    if (t.busy || t.bd.held || !t.staffed) {
      t.pendingDeparture = true;
      return;
    }
    this.startTour(ri);
  }

  private startTour(ri: number): void {
    const t = this.tuggers[ri];
    if (!t) return;
    if (this.sim.now > t.scheduledDeparture) t.lateDepartures++;
    t.busy = true;
    t.tourStart = this.sim.now;
    const rt = this.routes.get(t.type.kind);
    if (!rt) return;
    const plan: TourStep[] = [{ kind: 'loadAtStation' }];
    let from = t.startAp;
    for (const ap of [...t.stopAps, t.startAp]) {
      for (const edge of rt.path(from, ap) ?? []) plan.push({ kind: 'drive', edge });
      plan.push(ap === t.startAp ? { kind: 'unloadAtStation' } : { kind: 'stop', ap });
      from = ap;
    }
    t.plan = plan;
    this.runNextStep(ri);
  }

  /** Fachlicher Zustand; Statistik und Anzeige zeigen Störung bzw. Pause vorrangig. */
  private setTugger(t: TuggerRt, state: TuggerState): void {
    t.state = state;
    t.timer.set(this.sim.now, t.bd.display(state));
  }

  private handling(t: TuggerRt, dist: Dist, n: number): number {
    let total = 0;
    for (let i = 0; i < n; i++) total += Math.max(0, sample(dist, t.rngHandling));
    return total;
  }

  private runNextStep(ri: number): void {
    const t = this.tuggers[ri];
    if (!t) return;
    const step = t.plan.shift();
    t.motion = undefined;
    // Außerhalb einer Fahrt steht das Fahrzeug am Andienpunkt neben dem Fahrweg (Annahme A-34).
    if (step?.kind !== 'drive') this.traffic.leave(t.vehicleId);
    if (!step) {
      t.bd.setOperating(false);
      this.finishTour(ri);
      return;
    }
    const capacity = t.type.capacity.amount;
    let duration = 0;
    switch (step.kind) {
      case 'loadAtStation': {
        const n = Math.min(capacity, t.prepared.length);
        t.onBoardFull = t.prepared.splice(0, n);
        duration = this.handling(t, t.type.loadTimePerLtS, n);
        t.loadFactor.add(n / capacity);
        this.setTugger(t, 'handling');
        break;
      }
      case 'drive': {
        const e = this.graph.edges[step.edge];
        const a = e ? this.graph.nodes[e.from] : undefined;
        const b = e ? this.graph.nodes[e.to] : undefined;
        if (!e || !a || !b) break;
        // Der Schritt bleibt während der Anfrage im Plan, damit eine Umplanung ihn ersetzen kann (V-22).
        t.plan.unshift(step);
        if (!this.traffic.request(t.vehicleId, step.edge)) {
          this.setTugger(t, 'blocked');
          t.bd.setOperating(false);
          return;
        }
        t.plan.shift();
        const loaded = t.onBoardFull.length + t.onBoardEmpty > 0;
        const v = Math.min(
          loaded ? t.type.speedLoadedMps : t.type.speedEmptyMps,
          e.speedLimitMps ?? Number.POSITIVE_INFINITY,
        );
        duration = e.lengthM / v;
        if (loaded) t.distanceLoadedM += e.lengthM;
        else t.distanceEmptyM += e.lengthM;
        t.edgePasses.set(step.edge, (t.edgePasses.get(step.edge) ?? 0) + 1);
        t.motion = {
          x0: a.pos.x,
          y0: a.pos.y,
          x1: b.pos.x,
          y1: b.pos.y,
          t0: this.sim.now,
          t1: this.sim.now + duration,
        };
        t.position = { x: b.pos.x, y: b.pos.y };
        this.setTugger(t, loaded ? 'travelLoaded' : 'travelEmpty');
        break;
      }
      case 'stop': {
        const deliver = t.onBoardFull.filter((c) => c.stopAp === step.ap);
        t.onBoardFull = t.onBoardFull.filter((c) => c.stopAp !== step.ap);
        for (const c of deliver) {
          const slot = this.slots.get(c.slotKey);
          if (!slot) continue;
          receiveFull(slot, 1);
          this.recordStock(c.slotKey, slot);
        }
        if (deliver.length > 0)
          this.recordTransport(t.startAp, step.ap, 'full', t.type.kind, deliver.length);
        let empties = 0;
        for (const [key, slot] of this.slots) {
          if (this.kanbanBySlot.get(key)?.stopAp !== step.ap) continue;
          const free = capacity - t.onBoardFull.length - t.onBoardEmpty - empties;
          empties += takeEmpties(slot, free);
        }
        t.onBoardEmpty += empties;
        // Leergut wird bei Aufnahme gebucht; Ziel ist der Bahnhof der Route (A-66)
        if (empties > 0) this.recordTransport(step.ap, t.startAp, 'empty', t.type.kind, empties);
        const box = t.mailbox.get(step.ap) ?? [];
        t.collected.push(...box.splice(0, box.length));
        duration =
          Math.max(0, sample(t.type.stopOverheadS, t.rngHandling)) +
          this.handling(t, t.type.unloadTimePerLtS, deliver.length) +
          this.handling(t, t.type.loadTimePerLtS, empties);
        this.setTugger(t, 'handling');
        // Die Ware gilt ab Beginn des Halts als bereitgestellt (Vereinfachung).
        for (const c of deliver) this.onReplenished(c.slotKey);
        break;
      }
      case 'unloadAtStation': {
        duration = this.handling(t, t.type.unloadTimePerLtS, t.onBoardEmpty);
        t.onBoardEmpty = 0;
        t.pickQueue.push(...t.collected.splice(0, t.collected.length));
        this.setTugger(t, 'handling');
        this.startPicking();
        break;
      }
    }
    t.bd.task(duration, { k: 'tuggerTaskDone', route: ri });
    t.bd.setOperating(true);
  }

  private finishTour(ri: number): void {
    const t = this.tuggers[ri];
    if (!t) return;
    t.busy = false;
    t.tours++;
    t.tourTime.add(this.sim.now - t.tourStart);
    this.setTugger(t, t.staffed ? 'idle' : 'unstaffed');
    this.departIfPending(ri);
  }

  /** Nachgeholte Abfahrt, sobald der Routenzug frei, nicht angehalten und besetzt ist. */
  private departIfPending(ri: number): void {
    const t = this.tuggers[ri];
    if (!t?.pendingDeparture || t.busy || t.bd.held || !t.staffed) return;
    t.pendingDeparture = false;
    this.startTour(ri);
  }

  /**
   * Kommissionierung in Kartenreihenfolge durch den Kommissionierpool (US-211): Jede freie, besetzte
   * Kommissionierkraft übernimmt die nächste Karte (Routen in Reihenfolge). Ist das Supermarktfach
   * einer Karte leer (Fehlbestand), wird sie übersprungen und nach Nachschub nachgeholt.
   */
  private startPicking(): void {
    for (const pk of this.pickers) {
      if (pk.job || !pk.staffed) continue;
      let job: { ri: number; card: Card } | undefined;
      for (let ri = 0; ri < this.tuggers.length && !job; ri++) {
        const t = this.tuggers[ri];
        if (!t || t.pickQueue.length === 0) continue;
        const idx = t.pickQueue.findIndex((c) => {
          const sm = c.smKey ? this.slots.get(c.smKey) : undefined;
          const ok = !sm || sm.fullLT > 0;
          if (!ok && !t.blockedCards.has(c)) {
            t.blockedCards.add(c);
            this.smShortages++;
          }
          return ok;
        });
        const card = idx >= 0 ? t.pickQueue[idx] : undefined;
        if (!card) continue;
        t.pickQueue.splice(idx, 1);
        t.blockedCards.delete(card);
        job = { ri, card };
      }
      if (!job) return;
      // Erst als beschäftigt markieren, dann Bestand melden: Die Meldung kann startPicking erneut
      // aufrufen und darf die laufende Kommissionierung nicht überschreiben.
      pk.job = job;
      this.pickersBusy.add(this.sim.now, 1);
      const t = this.tuggers[job.ri];
      const sm = job.card.smKey ? this.slots.get(job.card.smKey) : undefined;
      if (job.card.smKey && sm) {
        dispatchFull(sm, 1);
        this.stockChanged(job.card.smKey);
      }
      if (t) {
        pk.bd.task(Math.max(0, sample(t.pickTime, t.rngPick)), {
          k: 'pickDone',
          route: job.ri,
          picker: pk.index,
        });
      }
    }
  }

  private onPickDone(pi: number): void {
    const pk = this.pickers[pi];
    if (!pk?.job) return;
    this.tuggers[pk.job.ri]?.prepared.push(pk.job.card);
    pk.job = undefined;
    this.pickersBusy.add(this.sim.now, -1);
    this.startPicking();
  }

  /** Geplantes Störereignis (US-209): Ausfall eines Fahrzeugs bzw. einer Station für die Dauer. */
  private onDisruption(index: number): void {
    const d = this.scenario.disruptions?.[index];
    if (!d || d.kind === 'supplierDelay') return;
    const id = d.kind === 'vehicleDown' ? d.vehicleId : d.stationId;
    this.breakdowns.get(id)?.forceDown(d.durationS);
    if (this.warmUpDone) this.disruptionsApplied++;
  }

  /**
   * Deadlock auflösen (US-213): Das Fahrzeug mit dem geringsten Vorrang (bei Gleichstand das zuletzt
   * im Fuhrpark aufgeführte) plant per A* ohne die blockierte Kante um. Gelingt das für kein
   * Zyklusmitglied, bleibt der Deadlock protokolliert (Kennzahl traffic.deadlocks − resolved).
   */
  private resolveDeadlock(record: DeadlockRecord): void {
    const order = this.scenario.fleet.map((v) => v.id);
    const candidates = record.agents
      .map((id, i) => ({ id, edge: record.edges[i] ?? -1, r: this.reroutes.get(id) }))
      // nur Fahrzeuge, die noch auf die protokollierte Kante warten
      .filter((c) => c.r && c.edge >= 0 && this.traffic.waitingFor(c.id) === c.edge)
      .sort(
        (a, b) =>
          (a.r?.priority() ?? 0) - (b.r?.priority() ?? 0) ||
          order.indexOf(b.id) - order.indexOf(a.id),
      );
    for (const c of candidates) {
      if (!c.r?.replan(c.edge)) continue;
      this.traffic.withdraw(c.id);
      record.resolvedBy = c.id;
      this.sim.schedule(0, { k: 'trafficGrant', agent: c.id });
      return;
    }
  }

  /**
   * Ausfall eines Fahrzeugs auf dem Wegenetz (A-40): Auf beidseitigen Wegen, die für Begegnungsverkehr
   * breit genug sind, fahren Nachfolger vorbei; sonst ist das Segment bis zum Ende der Bergezeit belegt.
   */
  private onVehicleFailed(agent: string, widthM: number): void {
    const edge = this.traffic.edgeOf(agent);
    if (edge === undefined) return;
    // Wartendes Fahrzeug: behält Kante und Platz in der Warteschlange bis zur Reparatur (A-58, V-24)
    if (this.traffic.waitingFor(agent) !== undefined) return;
    const e = this.graph.edges[edge];
    const way = this.scenario.layout.ways.find((w) => w.id === e?.wayId);
    const r = this.scenario.rules;
    const passable =
      way?.direction === 'both' &&
      way.widthM >= 2 * widthM + 2 * r.sideClearanceM + r.passingClearanceM;
    if (passable) {
      this.traffic.leave(agent);
      return;
    }
    const d = this.scenario.control?.recoveryS ?? {
      kind: 'triangular',
      min: 180,
      mode: 300,
      max: 600,
    };
    const rng = this.streams.stream(`recovery/${agent}`);
    this.sim.schedule(Math.max(0, sample(d, rng)), { k: 'vehicleRecovered', agent });
  }

  // ---------------------------------------------------------------- Schichten und Personal

  /** Kopfzahlen der Kommissionierung über alle Schichten (für die Größe des Pools). */
  private pickerHeadcounts(scenario: Scenario): number[] {
    const p = scenario.personnel;
    if (!p) return [];
    const cal = scenario.calendar;
    const shifts = cal ? compileCalendar(cal, this.endTime) : [];
    const any = {
      key: '-',
      shiftTypeId: '*',
      week: 1,
      weekday: 1,
      startS: 0,
      endS: 0,
      night: false,
      breaks: [],
    };
    return (shifts.length > 0 ? shifts : [any]).map((sh) => headcount(p, sh, 'picker'));
  }

  /** Pausen anwenden (US-206): Linie und Logistik getrennt; Pausen mit scope line nur für die Linie. */
  private applyPause(line: PauseKind | undefined, logistics: PauseKind | undefined): void {
    for (const l of this.lines) {
      l.ctl.setPause(line);
      for (const st of l.stations) st.bd.setPause(line);
    }
    for (const t of this.tuggers) {
      t.bd.setPause(logistics);
      t.timetable.setPause(logistics);
    }
    for (const pk of this.pickers) pk.bd.setPause(logistics);
    this.logistics.setPause(logistics);
    this.tuggers.forEach((_, i) => {
      this.departIfPending(i);
    });
  }

  /**
   * Kopfzahlen anwenden (US-211, A-14): Werker:innen in Linienreihenfolge auf Stationen, Fahrer:innen
   * nach Priorität auf Fahrzeuge; laufende Bearbeitungen und Touren werden zu Ende geführt.
   */
  private applyStaffing(staffing: Staffing): void {
    let assemblers = staffing.assembler ?? Number.POSITIVE_INFINITY;
    for (const l of this.lines) {
      for (const st of l.stations) {
        const ok = assemblers >= st.requiredWorkers;
        if (ok) assemblers -= st.requiredWorkers;
        else assemblers = 0;
        st.staffed = ok;
      }
    }
    const fleet = this.scenario.fleet;
    const prio = (id: string) => {
      const i = fleet.findIndex((v) => v.id === id);
      return fleet[i]?.staffingPriority ?? i;
    };
    const tuggers = [...this.tuggers].sort((a, b) => prio(a.vehicleId) - prio(b.vehicleId));
    let drivers = staffing.tuggerDriver ?? Number.POSITIVE_INFINITY;
    for (const t of tuggers) {
      t.staffed = !t.type.requiresDriver || drivers-- > 0;
      if (!t.busy) this.setTugger(t, t.staffed ? 'idle' : 'unstaffed');
    }
    const pickers = staffing.picker ?? this.pickers.length;
    this.pickers.forEach((pk, i) => {
      pk.staffed = i < pickers;
    });
    this.logistics.setStaffing(staffing.forkliftDriver, staffing.receiving, prio);
    // Wieder besetzte Stationen nehmen die Arbeit auf, liegengebliebene Abfahrten werden nachgeholt.
    this.lines.forEach((l, li) => {
      l.stations.forEach((st, si) => {
        if (st.staffed && st.state === 'unstaffed' && st.unit) this.startWork(li, si);
      });
    });
    this.tuggers.forEach((_, i) => {
      this.departIfPending(i);
    });
    this.startPicking();
  }

  /** Belegungszeit je Rolle (s) seit dem letzten Statistik-Reset, für Personalauslastung. */
  private busyTotals(): Record<PersonnelRoleId, number> {
    const now = this.sim.now;
    let assembler = 0;
    for (const l of this.lines)
      for (const st of l.stations) assembler += st.timer.durations(now).get('working') ?? 0;
    let tugger = 0;
    for (const t of this.tuggers) tugger += vehicleBusy(t.timer.durations(now));
    return {
      assembler,
      tuggerDriver: tugger,
      forkliftDriver: this.logistics.busyTotal(now),
      picker: this.pickersBusy.integral(now),
      receiving: this.logistics.receivingBusy(now),
    };
  }

  // ---------------------------------------------------------------- Lauf und Ergebnisse

  /** Simuliert bis `until` (Standard: Ende des Auswertungszeitraums), höchstens `maxEvents` Ereignisse. */
  advance(until = this.endTime, maxEvents = Number.POSITIVE_INFINITY) {
    if (this.ended) return 'stopped' as const;
    const outcome = this.sim.run(Math.min(until, this.endTime), maxEvents);
    // Nur das Laufende hält den Simulator an (endOfRun); dann die Zeitreihen abschließen
    if (outcome === 'stopped') this.series.finish(this.sim.now);
    return outcome;
  }

  run(): RunResult {
    this.advance();
    return this.results();
  }

  get finished(): boolean {
    return this.ended;
  }

  private evalDuration(): number {
    return Math.max(0, this.sim.now - (this.warmUpDone ? this.evalStart : 0));
  }

  /**
   * Materialbestand je Versorgungsbereich (A-64, Logistik-Review US-303): mittlerer Bestand in
   * LT-Äquivalenten am Verbauort (Linienregal, GLT-Bereitstellung) und im Supermarkt, kleinste
   * Reichweite am Verbauort (Mindestbestand ÷ Planverbrauch, A-61) und Summe der Leerzeiten.
   */
  private stockKpis(now: number): Record<string, number> {
    let lineLt = 0;
    let supermarketLt = 0;
    let emptyS = 0;
    let minReach = Number.POSITIVE_INFINITY;
    for (const [key, area] of this.slotArea) {
      const slot = this.slots.get(key);
      const tw = this.stockStats.get(key);
      if (!slot || !tw) continue;
      const lt = tw.mean(now) / slot.qtyPerContainer;
      if (area === 'supermarket') {
        supermarketLt += lt;
        continue;
      }
      lineLt += lt;
      emptyS += this.emptyStats.get(key)?.integral(now) ?? 0;
      const plan = this.planning.get(key);
      if (plan && plan.planPcsPerMin > 0)
        minReach = Math.min(minReach, tw.min / plan.planPcsPerMin);
    }
    return {
      'stock.lineSideLtMean': lineLt,
      'stock.supermarketLtMean': supermarketLt,
      'stock.minReachMin': Number.isFinite(minReach) ? minReach : Number.NaN,
      'stock.lineSideEmptyMin': emptyS / 60,
    };
  }

  kpis(): Record<string, number> {
    const now = this.sim.now;
    const hours = this.evalDuration() / 3600;
    const out: Record<string, number> = {};
    this.lines.forEach((l, i) => {
      const p = i === 0 ? '' : `${l.spec.id}.`;
      const th = hours > 0 ? l.finished / hours : 0;
      const w = l.leadTime.mean;
      const L = l.wip.mean(now);
      // Laufender Stillstand ohne eine gerade andauernde Pause (A-08)
      const running =
        l.stoppedSince !== undefined
          ? Math.max(0, (l.ctl.held ? l.pausedAt : now) - l.stoppedSince)
          : 0;
      out[`${p}throughputPerH`] = th;
      out[`${p}finishedUnits`] = l.finished;
      out[`${p}leadTimeMeanMin`] = w / 60;
      out[`${p}wipMean`] = L;
      // Little: L = λ·W mit λ = Ausbringung je s und W in s
      out[`${p}littleDeviation`] =
        L > 0 && Number.isFinite(w) ? (L - (th / 3600) * w) / L : Number.NaN;
      // Bezug Betriebszeit der Linie (ohne Pausen und schichtfreie Zeit); ohne Kalender = Auswertungszeit
      const lt = l.lineTimer.durations(now);
      const operatingS = (lt.get('running') ?? 0) + (lt.get('stopped') ?? 0);
      out[`${p}stopMissingPartMin`] = l.stops.missingPart.seconds / 60;
      out[`${p}stopOverrunMin`] = l.stops.overrun.seconds / 60;
      out[`${p}stopFailureMin`] = l.stops.failure.seconds / 60;
      out[`${p}stopStaffingMin`] = l.stops.staffing.seconds / 60;
      out[`${p}stopOngoingMin`] = running / 60;
      const stopped =
        l.stops.missingPart.seconds +
        l.stops.overrun.seconds +
        l.stops.failure.seconds +
        l.stops.staffing.seconds +
        running;
      out[`${p}stopShare`] = operatingS > 0 ? Math.min(1, stopped / operatingS) : 0;
      out[`${p}stopsMissingPart`] = l.stops.missingPart.count;
      out[`${p}stopsFailure`] = l.stops.failure.count;
      out[`${p}stopsStaffing`] = l.stops.staffing.count;
    });
    // Stationsauslastung: Anteil „arbeitet“ an der verfügbaren Zeit (Betriebszeit nach ADR-0014,
    // A-11: ohne Pause, schichtfreie Zeit und unbesetzte Arbeit; Störung zählt als verfügbar),
    // ungewichtetes Mittel aller Stationen aller Linien (UI-Review US-306 H3, Prüflauf 19 V-28)
    const shares: number[] = [];
    for (const l of this.lines)
      for (const st of l.stations) {
        const d = st.timer.durations(now);
        let total = 0;
        for (const [state, v] of d)
          if (state !== 'break' && state !== 'offShift' && state !== 'unstaffed') total += v;
        shares.push(total > 0 ? (d.get('working') ?? 0) / total : 0);
      }
    if (shares.length > 0)
      out['stationUtilization'] = shares.reduce((a, b) => a + b, 0) / shares.length;
    out['missingPartEvents'] = [...this.missingEvents.values()].reduce((a, b) => a + b, 0);
    Object.assign(out, this.stockKpis(now));
    Object.assign(out, this.flowKpis(now));
    out['supermarket.shortageEvents'] = this.smShortages;
    out['disruptions.applied'] = this.disruptionsApplied;
    Object.assign(out, this.logistics.kpis(now, hours));
    Object.assign(out, this.traffic.kpis());
    Object.assign(out, this.shifts.kpis());
    this.jis.forEach((j, i) => {
      const p = i === 0 ? 'jis.' : `jis.${String(i)}.`;
      out[`${p}racksDelivered`] = j.racksDelivered;
      out[`${p}sequenceErrors`] = j.sequenceErrors;
      out[`${p}corrections`] = j.corrections;
      out[`${p}wrongParts`] = j.wrongParts;
      out[`${p}racksAtLine`] = j.racksAtLine;
      out[`${p}missingPositionEvents`] = j.missingPositionEvents;
      out[`${p}emergencyDeliveries`] = j.emergencyDeliveries;
      out[`${p}positionsAtLine`] = j.positionsAtLine;
    });
    this.tuggers.forEach((t, i) => {
      const p = i === 0 ? 'tugger.' : `tugger.${t.routeId}.`;
      const d = t.timer.durations(now);
      out[`${p}utilization`] = vehicleUtilization(d);
      out[`${p}distanceKm`] = (t.distanceLoadedM + t.distanceEmptyM) / 1000;
      out[`${p}emptyRunShare`] =
        t.distanceLoadedM + t.distanceEmptyM > 0
          ? t.distanceEmptyM / (t.distanceLoadedM + t.distanceEmptyM)
          : 0;
      out[`${p}tours`] = t.tours;
      out[`${p}tourTimeMeanMin`] = t.tourTime.mean / 60;
      out[`${p}loadFactorMean`] = t.loadFactor.mean;
      out[`${p}lateDepartures`] = t.lateDepartures;
    });
    return out;
  }

  /** Momentanwerte der Zeitreihen (US-301), siehe `TimeSeriesResult.values`. */
  private *seriesValues(): Generator<readonly [string, number]> {
    for (const l of this.lines) {
      yield [`wip:${l.spec.id}`, l.wip.current];
      // kumulierte Ausbringung ab Kalenderbeginn, nicht zurückgesetzt (Welch-Verfahren, US-307)
      yield [`done:${l.spec.id}`, l.finishedTotal];
    }
    const byObject = new Map<string, number>();
    for (const [key, s] of this.slots) {
      if (s.unlimited) continue;
      const obj = key.slice(0, key.indexOf('/'));
      byObject.set(obj, (byObject.get(obj) ?? 0) + s.fullLT);
    }
    for (const [obj, n] of byObject) yield [`slots:${obj}`, n];
    for (const key of this.lineRackSlots) {
      const s = this.slots.get(key);
      // Behälteräquivalente einschließlich Anbruch: 0 heißt kein Teil am Verbauort
      if (s) yield [`slot:${key}`, onHandPcs(s) / s.qtyPerContainer];
    }
    yield* this.logistics.levels();
  }

  /** Bucht eine abgeschlossene Bewegung von Ladungsträgern ins Transportjournal (US-305). */
  private recordTransport(
    fromAp: string,
    toAp: string,
    load: 'full' | 'empty',
    vehicleKind: string,
    lt: number,
  ): void {
    if (!(lt > 0)) return;
    const key = `${fromAp}|${toAp}|${load}|${vehicleKind}`;
    const e = this.transportLog.get(key);
    if (e) {
      e.lt += lt;
      e.trips += 1;
    } else this.transportLog.set(key, { fromAp, toAp, load, vehicleKind, lt, trips: 1 });
  }

  /** Von-Nach-Beziehungen je Objektpaar mit kürzestem Fahrweg zwischen den Andienpunkten. */
  private transportRecords(): TransportRecord[] {
    const objOf = (ap: string) => this.graph.accessPoints.get(ap)?.objectId ?? ap;
    const merged = new Map<string, { rec: Omit<TransportRecord, 'distanceM'>; ltm: number }>();
    for (const e of this.transportLog.values()) {
      let table = this.routes.get(e.vehicleKind);
      if (!table) {
        table = new RouteTable(this.graph, e.vehicleKind as VehicleKind);
        this.routes.set(e.vehicleKind, table);
      }
      const d = e.fromAp === e.toAp ? 0 : table.distance(e.fromAp, e.toAp);
      const from = objOf(e.fromAp);
      const to = objOf(e.toAp);
      const key = `${from}|${to}|${e.load}|${e.vehicleKind}`;
      const m = merged.get(key);
      const ltm = Number.isFinite(d) ? e.lt * d : Number.NaN;
      if (m) {
        m.rec = { ...m.rec, lt: m.rec.lt + e.lt, trips: m.rec.trips + e.trips };
        m.ltm += ltm;
      } else
        merged.set(key, {
          rec: { from, to, load: e.load, vehicleKind: e.vehicleKind, lt: e.lt, trips: e.trips },
          ltm,
        });
    }
    // Mehrere Andienpunkte je Objektpaar: mittlere Entfernung gewichtet mit den LT
    return [...merged.values()]
      .map(({ rec, ltm }) => ({ ...rec, distanceM: rec.lt > 0 ? ltm / rec.lt : 0 }))
      .sort((a, b) =>
        `${a.from}|${a.to}|${a.load}|${a.vehicleKind}` <
        `${b.from}|${b.to}|${b.load}|${b.vehicleKind}`
          ? -1
          : 1,
      );
  }

  results(): RunResult {
    const now = this.sim.now;
    const states = (timer: StateTimer<string>) => Object.fromEntries(timer.durations(now));
    const stationStates: Record<string, Record<string, number>> = {};
    for (const l of this.lines)
      for (const st of l.stations) stationStates[st.id] = states(st.timer);
    const tuggerStates: Record<string, Record<string, number>> = {};
    const edgePasses: Record<string, number> = {};
    const edgePassesByKind: Record<string, Record<string, number>> = {};
    const addPass = (kind: string, e: number, n: number) => {
      const k = String(e);
      edgePasses[k] = (edgePasses[k] ?? 0) + n;
      const m = (edgePassesByKind[kind] ??= {});
      m[k] = (m[k] ?? 0) + n;
    };
    for (const t of this.tuggers) {
      tuggerStates[t.vehicleId] = states(t.timer);
      for (const [e, n] of t.edgePasses) addPass('tugger', e, n);
    }
    Object.assign(tuggerStates, this.logistics.states(now));
    for (const [kind, m] of this.logistics.edgePassesByKind)
      for (const [e, n] of m) addPass(kind, e, n);
    const edgeWaitS: Record<string, number> = {};
    for (const [e, w] of this.traffic.edgeWaits()) edgeWaitS[String(e)] = w.sumS;
    const stockMean: Record<string, number> = {};
    const stockMin: Record<string, number> = {};
    for (const [key, tw] of this.stockStats) {
      stockMean[key] = tw.mean(now);
      stockMin[key] = tw.min;
    }
    const stockEmptyS: Record<string, number> = {};
    for (const [key, tw] of this.emptyStats) stockEmptyS[key] = tw.integral(now);
    const conservation: ConservationRecord[] = [...this.slots].map(([slotKey, s]) => ({
      slotKey,
      initialPcs: s.initialPcs,
      receivedPcs: s.receivedPcs,
      consumedPcs: s.consumedPcs,
      onHandPcs: onHandPcs(s),
    }));
    const stopsByStation: StopRecord[] = [];
    for (const l of this.lines)
      for (const [key, rec] of l.stopsByStation) {
        const [station = '', cause = 'overrun'] = key.split('/');
        stopsByStation.push({ line: l.spec.id, station, cause: cause as StopCause, ...rec });
      }
    return {
      eventCount: this.sim.eventCount,
      eventLogHash: this.sim.logHash,
      kpis: this.kpis(),
      stationStates,
      tuggerStates,
      missingPartEvents: Object.fromEntries(this.missingEvents),
      stockMean,
      stockMin,
      stockEmptyS,
      edgePasses,
      edgePassesByKind,
      transports: this.transportRecords(),
      edgeWaitS,
      deadlocks: [...this.traffic.deadlocks],
      conservation,
      stopsByStation,
      series: this.series.result(),
    };
  }

  snapshot(): Snapshot {
    const now = this.sim.now;
    return {
      time: now,
      stations: this.lines.flatMap((l) =>
        l.stations.map((st) => ({
          id: st.id,
          state: st.bd.display(st.state),
          ...(st.unit ? { unit: st.unit.variantId } : {}),
          missingParts: [...st.missingParts],
          missingCount: st.missingCount,
        })),
      ),
      lines: this.lines.map((l) => ({
        id: l.spec.id,
        stopped: l.stoppedSince !== undefined,
        finished: l.finished,
        waitingFor:
          l.stoppedSince === undefined
            ? []
            : l.stations
                .filter(
                  (st) =>
                    st.state === 'working' ||
                    st.state === 'missingPart' ||
                    st.state === 'unstaffed',
                )
                .map((st) => ({
                  station: st.id,
                  state: st.bd.display(st.state),
                  parts: [...st.missingParts],
                })),
        ...(() => {
          if (l.stoppedSince === undefined) return {};
          const c = this.stopCauseOf(l);
          return c
            ? {
                stop: { cause: c.cause, station: c.station.id, parts: [...c.station.cycleMissing] },
              }
            : {};
        })(),
      })),
      ...(this.shifts.hasCalendar ? { calendar: this.shifts.status() } : {}),
      deadlocks: [...this.traffic.deadlocks],
      vehicles: [
        ...this.tuggers.map((t) => ({
          id: t.vehicleId,
          kind: 'tugger' as const,
          state: t.bd.display(t.state),
          x: t.position.x,
          y: t.position.y,
          motion: t.motion,
          fullOnBoard: t.onBoardFull.length,
          emptyOnBoard: t.onBoardEmpty,
        })),
        ...this.logistics.snapshots().map((f: ForkliftSnapshot) => ({
          id: f.id,
          kind: f.kind,
          state: f.state,
          x: f.x,
          y: f.y,
          motion: f.motion,
          fullOnBoard: f.carrying,
          emptyOnBoard: f.carryingEmpty,
        })),
      ],
      slots: [...this.slots]
        .filter(
          ([key, s]) => !s.unlimited && (this.slotStation.has(key) || this.kanbanBySlot.has(key)),
        )
        .map(([key, s]) => ({ key, fullLT: s.fullLT, maxFullLT: s.maxFullLT, openPcs: s.openPcs })),
      kpis: this.kpis(),
    };
  }
}
