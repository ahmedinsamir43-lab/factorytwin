import { describe, expect, it } from 'vitest';
import type { Scenario, VehicleType } from '../../src/domain/schema/scenario';
import { scenarioSchema } from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import type { DeadlockRecord } from '../../src/sim/routing/traffic';
import { DET_TOL, kpi, must, newModel, relErr } from './support/factory-reference';
import {
  gltMinimal,
  loadDemoV1,
  withoutCalendar,
  withoutFailures,
} from './support/logistics-reference';

/**
 * Kennzahlen des Transportpools und Schemaregeln nach den Korrekturen aus Prüflauf 9 (Prüflauf 10).
 *
 * - H-neu-3: `forklift.utilization` nur über bemannte Stapler, `agv.utilization` nur über FTS;
 *   unabhängig nachgerechnet aus den Zustandszeiten: Auslastung = Σ belegt / Σ verfügbar mit
 *   belegt = alle Zustände außer Leerlauf, Pause, schichtfreie Zeit, unbesetzt; verfügbar = alle
 *   Zustände außer Pause, schichtfreie Zeit, unbesetzt (A-11). Kennzahl fehlt ohne Fahrzeuge der Art.
 * - Auftragsarten (A-51): Schema weist Pools ohne `truck` bei Wareneingang bzw. ohne `storageRack`
 *   bei Bestellpunktversorgung ab; die Laufzeitmeldung unterscheidet Auftragsart und Erreichbarkeit.
 * - H-neu-1: `traffic.deadlocksOpen` = Protokolle ohne `resolvedBy` = deadlocks − deadlocksResolved.
 */
const ALL: ('truck' | 'storageRack' | 'floor')[] = ['truck', 'storageRack', 'floor'];
const UNAVAILABLE = new Set(['break', 'offShift', 'unstaffed']);

type States = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** Auslastung einer Fahrzeuggruppe, unabhängig aus den Zustandszeiten berechnet. */
function utilOf(states: States, ids: readonly string[]): number {
  let busy = 0;
  let avail = 0;
  for (const id of ids)
    for (const [k, v] of Object.entries(must(states[id], id))) {
      if (UNAVAILABLE.has(k)) continue;
      avail += v;
      if (k !== 'idle') busy += v;
    }
  return avail > 0 ? busy / avail : 0;
}

function agvType(s: Scenario): VehicleType {
  return must(
    s.catalog.vehicleTypes.find((t) => t.kind === 'agv'),
    'FTS-Typ',
  );
}

function kindOf(s: Scenario, vehicleId: string): string | undefined {
  const v = s.fleet.find((x) => x.id === vehicleId);
  return s.catalog.vehicleTypes.find((t) => t.id === v?.typeId)?.kind;
}

/** GLT-Minimalfall mit FTS (wie agv-transport.test.ts), FTS auf allen Staplerwegen zugelassen. */
function agvCase(opts: {
  fleet: readonly { id: string; type: 'agv' | 'forklift'; home: string }[];
  jobKinds?: ('truck' | 'storageRack' | 'floor')[];
  agvWays?: readonly string[];
}): Scenario {
  const s = gltMinimal({ fleet: opts.fleet.map((f) => ({ id: f.id, home: f.home })) });
  const agv = agvType(s);
  delete agv.failure;
  if (opts.jobKinds) agv.jobKinds = opts.jobKinds;
  for (const v of s.fleet)
    if (opts.fleet.find((f) => f.id === v.id)?.type === 'agv') v.typeId = agv.id;
  const ways = new Set(opts.agvWays ?? ['F-N', 'F-E', 'F-S', 'F-W']);
  for (const w of s.layout.ways)
    if (ways.has(w.id) && !w.allowedVehicleKinds.includes('agv')) w.allowedVehicleKinds.push('agv');
  return s;
}

describe('Auslastung Stapler und FTS getrennt (H-neu-3)', () => {
  it('FTS fährt alles, Stapler leer: Stapler 0, FTS = Zustandszeiten', () => {
    const s = agvCase({
      fleet: [
        { id: 'STA-1', type: 'forklift', home: 'AP-DOCK-1' },
        { id: 'FTS-1', type: 'agv', home: 'AP-STO-1' },
      ],
      jobKinds: ALL,
    });
    const r = newModel(s).run();
    expect(kpi(r, 'forklift.utilization')).toBe(0);
    const u = utilOf(r.tuggerStates, ['FTS-1']);
    expect(u).toBeGreaterThan(0.1);
    expect(relErr(kpi(r, 'agv.utilization'), u)).toBeLessThan(DET_TOL);
  });

  it('nur FTS im Pool: forklift.utilization fehlt, agv.utilization vorhanden', () => {
    const s = agvCase({ fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }], jobKinds: ALL });
    const r = newModel(s).run();
    expect('forklift.utilization' in r.kpis).toBe(false);
    expect(relErr(kpi(r, 'agv.utilization'), utilOf(r.tuggerStates, ['FTS-1']))).toBeLessThan(
      DET_TOL,
    );
  });

  it('nur Stapler im Pool: agv.utilization fehlt, forklift.utilization = Zustandszeiten', () => {
    const s = gltMinimal();
    const r = newModel(s).run();
    expect('agv.utilization' in r.kpis).toBe(false);
    expect(relErr(kpi(r, 'forklift.utilization'), utilOf(r.tuggerStates, ['STA-1']))).toBeLessThan(
      DET_TOL,
    );
  });

  it.each([0, 1])(
    'Demo v1 mit Kalender und 2 FTS, Rep. %i: beide Kennzahlen = Zustandszeiten je Art',
    (rep) => {
      const s = structuredClone(loadDemoV1());
      const agv = agvType(s);
      for (const w of s.layout.ways)
        if (w.id.startsWith('F-') && !w.allowedVehicleKinds.includes('agv'))
          w.allowedVehicleKinds.push('agv');
      s.fleet.push(
        { id: 'FTS-1', typeId: agv.id, homeAccessPointId: 'AP-DOCK-1' },
        { id: 'FTS-2', typeId: agv.id, homeAccessPointId: 'AP-DOCK-1' },
      );
      const r = newModel(s, 2026, rep).run();
      const sta = s.fleet.filter((v) => kindOf(s, v.id) === 'forklift').map((v) => v.id);
      const fts = s.fleet.filter((v) => kindOf(s, v.id) === 'agv').map((v) => v.id);
      expect(sta.length).toBeGreaterThan(0);
      expect(fts).toEqual(['FTS-1', 'FTS-2']);
      // Nichtverfügbare Zeiten treten auf, sonst wäre der Bezug auf die verfügbare Zeit ungeprüft
      const unavail = sta.reduce(
        (a, id) =>
          a + [...UNAVAILABLE].reduce((b, k) => b + (must(r.tuggerStates[id], id)[k] ?? 0), 0),
        0,
      );
      expect(unavail).toBeGreaterThan(0);
      expect(relErr(kpi(r, 'forklift.utilization'), utilOf(r.tuggerStates, sta))).toBeLessThan(
        DET_TOL,
      );
      expect(relErr(kpi(r, 'agv.utilization'), utilOf(r.tuggerStates, fts))).toBeLessThan(DET_TOL);
    },
  );
});

describe('Auftragsarten: Schemaregeln und Laufzeitmeldung (A-51)', () => {
  const messages = (s: Scenario): string => {
    const res = scenarioSchema.safeParse(s);
    return res.success ? '' : res.error.issues.map((i) => i.message).join('\n');
  };

  it('nur FTS (Standard: Bodenübergabe) bei Bestellpunktversorgung: Schemafehler Regal', () => {
    const s = agvCase({ fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }] });
    expect(messages(s)).toMatch(/jobKinds storageRack/);
    expect(messages(s)).not.toMatch(/jobKinds truck/);
    expect(() => newModel(s).run()).toThrow(/darf die Auftragsart „storageRack“/);
  });

  it('nur FTS mit allen Auftragsarten: Szenario gültig', () => {
    const s = agvCase({ fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }], jobKinds: ALL });
    expect(scenarioSchema.safeParse(s).success).toBe(true);
  });

  it.each([
    { jobs: ['storageRack', 'floor'] as const, bad: /jobKinds truck/, ok: /jobKinds storageRack/ },
    { jobs: ['truck', 'floor'] as const, bad: /jobKinds storageRack/, ok: /jobKinds truck/ },
  ])(
    'Demo v1, Stapler nur $jobs: genau die fehlende Auftragsart wird gemeldet',
    ({ jobs, bad, ok }) => {
      const s = structuredClone(loadDemoV1());
      for (const t of s.catalog.vehicleTypes) if (t.kind === 'forklift') t.jobKinds = [...jobs];
      expect(messages(s)).toMatch(bad);
      expect(messages(s)).not.toMatch(ok);
    },
  );

  it('Auftragsart zulässig, Ziel unerreichbar: Meldung nennt die Erreichbarkeit', () => {
    const s = agvCase({
      fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }],
      jobKinds: ALL,
      agvWays: ['F-N', 'F-E', 'F-W'],
    });
    expect(() => newModel(s).run()).toThrow(/Kein Stapler bzw. FTS erreicht/);
  });
});

interface TrafficModelView {
  readonly traffic: {
    readonly deadlocks: readonly DeadlockRecord[];
    waitingFor(agentId: string): number | undefined;
  };
  readonly logistics: { readonly forklifts: readonly { readonly id: string }[] };
  resolveDeadlock: (record: DeadlockRecord) => void;
}

function trafficView(m: FactoryModel): TrafficModelView {
  const v = m as unknown as Partial<TrafficModelView>;
  if (!v.traffic || typeof v.resolveDeadlock !== 'function' || !v.logistics)
    throw new Error('Interne Struktur des Fabrikmodells hat sich geändert (White-box-Zugriff)');
  return v as TrafficModelView;
}

/** Demo ohne Kalender und Störungen, Kapazität 1; ohne Ausweichweg als Einbahnring (wie Prüflauf 8). */
function congested(detour: boolean): Scenario {
  const s = withoutFailures(withoutCalendar(structuredClone(loadDemoV1())));
  for (const w of s.layout.ways) w.capacityVehicles = 1;
  if (!detour) {
    for (const w of s.layout.ways) if (w.id.startsWith('F-')) w.direction = 'forward';
  } else {
    s.layout.ways.push({
      id: 'F-X',
      from: { x: 40, y: 10 },
      to: { x: 40, y: 48 },
      widthM: 4,
      usage: 'vehicle',
      direction: 'both',
      allowedVehicleKinds: ['forklift'],
    });
  }
  return s;
}

/**
 * Protokolliert eine Wartesituation nach 1 h als Verklemmung (wie `detectDeadlock`) und löst sie
 * über das Modell auf; liefert das Protokoll.
 */
function injectDeadlock(m: FactoryModel, wantResolved: boolean): DeadlockRecord {
  const v = trafficView(m);
  const log = v.traffic.deadlocks as DeadlockRecord[];
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    if (m.sim.now < 3600) continue;
    for (const f of v.logistics.forklifts) {
      const edge = v.traffic.waitingFor(f.id);
      if (edge === undefined) continue;
      const record: DeadlockRecord = { timeS: m.sim.now, agents: [f.id], edges: [edge] };
      log.push(record);
      v.resolveDeadlock(record);
      if ((record.resolvedBy !== undefined) === wantResolved) return record;
      log.pop();
    }
  }
  throw new Error('keine passende Wartesituation');
}

describe('Ungelöste Verklemmungen (H-neu-1)', () => {
  it('Demo v1: Kennzahl vorhanden, = deadlocks − deadlocksResolved', () => {
    const r = newModel(structuredClone(loadDemoV1()), 2026, 0).run();
    expect(kpi(r, 'traffic.deadlocksOpen')).toBe(
      kpi(r, 'traffic.deadlocks') - kpi(r, 'traffic.deadlocksResolved'),
    );
  });

  it.each([
    { detour: true, resolved: 1, open: 0 },
    { detour: false, resolved: 0, open: 1 },
  ])('Ausweichweg $detour: aufgelöst $resolved, ungelöst $open', ({ detour, resolved, open }) => {
    const m = newModel(congested(detour), 2026, 0);
    const record = injectDeadlock(m, resolved === 1);
    m.run();
    const r = m.results();
    expect(r.kpis['traffic.deadlocks']).toBe(1);
    expect(r.kpis['traffic.deadlocksResolved']).toBe(resolved);
    expect(r.kpis['traffic.deadlocksOpen']).toBe(open);
    expect(record.resolvedBy === undefined).toBe(open === 1);
  });
});
