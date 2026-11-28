import type { Dist } from '../../../src/domain/schema/dist';
import type { Scenario } from '../../../src/domain/schema/scenario';
import { RngStreams } from '../../../src/sim/core/rng';
import {
  confidenceInterval,
  type ConfidenceInterval,
} from '../../../src/sim/experiment/confidence';
import { FactoryModel, type RunResult } from '../../../src/sim/model/factory-model';
import { loadDemo } from './routing-reference';

/**
 * Hilfsfunktionen für die Validierung des Fabrikmodells (US-108 bis US-111).
 * Alle Referenzgrößen werden aus den Szenariodaten unabhängig vom Modellcode hergeleitet;
 * das Modell wird ausschließlich über seine öffentliche Schnittstelle beobachtet
 * (run, advance, kpis, results, snapshot).
 */

/** Deterministische Fälle: relative Toleranz 1e-9 (docs/validierung.md, Prüfregeln). */
export const DET_TOL = 1e-9;

export { loadDemo };

export const c = (value: number): Dist => ({ kind: 'const', value });

export function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`${what} fehlt`);
  return value;
}

export function relErr(actual: number, expected: number): number {
  if (expected === 0) return Math.abs(actual);
  return Math.abs(actual - expected) / Math.abs(expected);
}

export const fmt = (ci: ConfidenceInterval, digits = 4): string =>
  `${ci.mean.toFixed(digits)} [${ci.low.toFixed(digits)}; ${ci.high.toFixed(digits)}]`;

export const contains = (ci: ConfidenceInterval, x: number): boolean => ci.low <= x && x <= ci.high;

export const ci95 = (values: readonly number[]): ConfidenceInterval => confidenceInterval(values);

export function newModel(s: Scenario, seed = 1, rep = 0): FactoryModel {
  return new FactoryModel(s, new RngStreams(seed, rep));
}

export function runModel(s: Scenario, seed = 1, rep = 0): RunResult {
  return newModel(s, seed, rep).run();
}

export function kpi(r: { kpis: Readonly<Record<string, number>> }, key: string): number {
  const v = r.kpis[key];
  if (v === undefined) throw new Error(`Kennzahl ${key} fehlt`);
  return v;
}

/** Demo ohne Stückliste mit den ersten `times.length` Stationen und konstanten Zeiten. */
export function lineOnly(
  times: readonly number[],
  mode: 'synchronous' | 'asynchronous',
  opts: {
    interArrival?: Dist;
    buffers?: readonly number[];
    processTimes?: readonly Dist[];
    warmUpS?: number;
    runLengthS?: number;
  } = {},
): Scenario {
  const s = structuredClone(loadDemo());
  s.bom = [];
  const line = must(s.lines[0], 'Linie');
  line.mode = mode;
  line.stations = line.stations.slice(0, times.length).map((st, i) => ({
    ...st,
    processTimeS: opts.processTimes?.[i] ?? c(times[i] ?? Number.NaN),
  }));
  line.release = opts.interArrival
    ? { kind: 'arrival', interArrivalS: opts.interArrival }
    : { kind: 'takt' };
  if (mode === 'asynchronous')
    line.buffersBetween = [...(opts.buffers ?? times.slice(1).map(() => 0))];
  s.experiment = {
    ...s.experiment,
    warmUpS: opts.warmUpS ?? 3600,
    runLengthS: opts.runLengthS ?? 36_000,
  };
  return s;
}

/** Kanban-Regelkreis mit Bereitstellplatz, Haltestelle und Nennbedarf aus den Szenariodaten. */
export interface KanbanLoop {
  readonly key: string;
  readonly partNo: string;
  readonly rackId: string;
  readonly stationId: string;
  readonly qtyPerContainer: number;
  /** Nennbedarf in Stück je Stunde bei 3600/Takt Einheiten je Stunde und Mixanteilen. */
  readonly demandPerH: number;
  readonly slot: { maxFullLT: number; initialFullLT: number };
  readonly policy: { cards: number; trigger: 'onEmpty' | 'onFirstPick' };
}

export function kanbanLoops(s: Scenario): KanbanLoop[] {
  const line = must(s.lines[0], 'Linie');
  const rate = 3600 / line.taktTimeS;
  const share = (id: string) =>
    id === '*' ? 1 : (s.products.find((p) => p.id === id)?.mixShare ?? 0);
  const out: KanbanLoop[] = [];
  for (const sp of s.supply) {
    if (sp.kind !== 'kanban') continue;
    const rack = s.layout.objects.find((o) => o.id === sp.pointOfUseId);
    if (rack?.type !== 'lineRack') continue;
    const slot = must(
      rack.slots.find((x) => x.partNo === sp.partNo),
      `Platz ${sp.partNo}`,
    );
    const demandPerH = s.bom
      .filter((b) => b.partNo === sp.partNo && b.stationId === rack.stationId)
      .reduce((a, b) => a + rate * share(b.productVariantId) * b.qtyPerUnit, 0);
    out.push({
      key: `${rack.id}/${sp.partNo}`,
      partNo: sp.partNo,
      rackId: rack.id,
      stationId: rack.stationId,
      qtyPerContainer: must(
        s.parts.find((p) => p.partNo === sp.partNo),
        `Teil ${sp.partNo}`,
      ).qtyPerContainer,
      demandPerH,
      slot,
      policy: sp,
    });
  }
  return out;
}

/** Setzt die Kartenzahl K eines Regelkreises konsistent (Karten = Anfangsbestand ≤ Regalplätze). */
export function setCards(loop: KanbanLoop, k: number): void {
  loop.policy.cards = k;
  loop.slot.initialFullLT = k;
  loop.slot.maxFullLT = Math.max(loop.slot.maxFullLT, k);
}

/**
 * Deterministischer Fall: Demo mit konstanten Bearbeitungszeiten (< Takt) und entweder nur
 * Gleichteilen (Stücklistenzeilen '*') oder genau einer Produktvariante (Mixanteil 1).
 */
export function deterministicScenario(
  opts: {
    variant?: string;
    processTimeS?: number;
    qtyPerContainer?: Readonly<Record<string, number>>;
    offsetS?: number;
    trigger?: 'onEmpty' | 'onFirstPick';
    warmUpS?: number;
    runLengthS?: number;
  } = {},
): Scenario {
  const s = structuredClone(loadDemo());
  if (opts.variant) {
    const v = must(
      s.products.find((p) => p.id === opts.variant),
      'Variante',
    );
    s.products = [{ ...v, mixShare: 1 }];
    s.bom = s.bom.filter((b) => b.productVariantId === '*' || b.productVariantId === v.id);
  } else {
    s.bom = s.bom.filter((b) => b.productVariantId === '*');
  }
  for (const st of must(s.lines[0], 'Linie').stations) st.processTimeS = c(opts.processTimeS ?? 60);
  for (const p of s.parts) {
    const q = opts.qtyPerContainer?.[p.partNo];
    if (q !== undefined) p.qtyPerContainer = q;
  }
  const route = must(s.tuggerRoutes[0], 'Route');
  route.cycle.offsetS = opts.offsetS ?? 0;
  for (const sp of s.supply) if (sp.kind === 'kanban' && opts.trigger) sp.trigger = opts.trigger;
  s.experiment = {
    ...s.experiment,
    warmUpS: opts.warmUpS ?? 3 * 3600,
    runLengthS: opts.runLengthS ?? 86_400,
  };
  return s;
}

/**
 * Lauf mit Verbrauchsmessung im Auswertungszeitraum: Stand der Zähler zum Ende der
 * Einschwingphase und zum Laufende (results().conservation ist kumuliert seit t = 0).
 */
export function runWithEvalConsumption(
  s: Scenario,
  seed: number,
  rep: number,
): { result: RunResult; consumed: Map<string, number>; evalHours: number } {
  const m = newModel(s, seed, rep);
  m.advance(s.experiment.warmUpS);
  const before = new Map(m.results().conservation.map((x) => [x.slotKey, x.consumedPcs]));
  const result = m.run();
  const consumed = new Map(
    result.conservation.map((x) => [x.slotKey, x.consumedPcs - (before.get(x.slotKey) ?? 0)]),
  );
  return { result, consumed, evalHours: s.experiment.runLengthS / 3600 };
}

/** Ein beobachteter Routenzugumlauf (aus Snapshots nach jedem Ereignis). */
export interface ObservedTour {
  readonly start: number;
  readonly end: number;
  /** Volle KLT nach dem Beladen am Bahnhof (= an der Linie entladen). */
  readonly full: number;
  /** Leergut an Bord bei Rückkehr (= an der Linie aufgenommen und am Bahnhof abgeladen). */
  readonly empty: number;
  /** Fahrstrecke beladen bzw. leer, aus den Bewegungskoordinaten (achsparallel). */
  readonly loadedM: number;
  readonly emptyM: number;
}

/**
 * Beobachtet alle Umläufe des ersten Routenzugs, indem das Modell Ereignis für Ereignis
 * fortgeschaltet und nach jedem Ereignis der Snapshot gelesen wird.
 */
export function observeTours(m: FactoryModel): ObservedTour[] {
  const tours: ObservedTour[] = [];
  let prev = 'idle';
  let cur: { start: number; full: number; empty: number; loadedM: number; emptyM: number } = {
    start: 0,
    full: 0,
    empty: 0,
    loadedM: 0,
    emptyM: 0,
  };
  let lastMotion: unknown;
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    const v = must(m.snapshot().vehicles[0], 'Fahrzeug');
    const now = m.sim.now;
    if (prev === 'idle' && v.state !== 'idle') {
      cur = { start: now, full: v.fullOnBoard, empty: 0, loadedM: 0, emptyM: 0 };
    }
    cur.full = Math.max(cur.full, v.fullOnBoard);
    cur.empty = Math.max(cur.empty, v.emptyOnBoard);
    if (v.motion && v.motion !== lastMotion) {
      const d = Math.abs(v.motion.x1 - v.motion.x0) + Math.abs(v.motion.y1 - v.motion.y0);
      if (v.state === 'travelLoaded') cur.loadedM += d;
      else cur.emptyM += d;
    }
    lastMotion = v.motion;
    if (prev !== 'idle' && v.state === 'idle') tours.push({ ...cur, end: now });
    prev = v.state;
  }
  return tours;
}
