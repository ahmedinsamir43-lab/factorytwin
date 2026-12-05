import { describe, expect, it } from 'vitest';
import type { Scenario, VehicleType } from '../../src/domain/schema/scenario';
import { scenarioSchema } from '../../src/domain/schema/scenario';
import { DET_TOL, kpi, must, newModel, relErr } from './support/factory-reference';
import {
  constValue,
  gltMinimal,
  loadDemoV1,
  ringDistance,
  storageHandling,
} from './support/logistics-reference';

/**
 * FTS im Transportpool (US-212), Prüflauf 9, deterministisch mit rel. Toleranz 1e-9.
 *
 * Minimalfall GLT-Bereitstellung im Doppelspiel wie in forklift-transport.test.ts, aber mit dem
 * Katalogtyp VT-FTS (1,0 m/s beladen und leer, 30 s je Lastwechsel, ohne Fahrerpflicht). Die
 * Staplerwege werden für FTS freigegeben; Störungen sind entfernt.
 *
 * Auftragsarten (A-51, Commit 4a8f885): FTS standardmäßig nur `floor`. Der Nachschub aus dem Lager
 * ist `storageRack`; für die Fahrzeitprüfung erhält das FTS deshalb alle Auftragsarten.
 */
const ALL: ('truck' | 'storageRack' | 'floor')[] = ['truck', 'storageRack', 'floor'];

const T = 600;
const FIRST_K = 2;
const ordersIn = (R: number) => Math.ceil(R / T) - FIRST_K;

function agvType(s: Scenario): VehicleType {
  return must(
    s.catalog.vehicleTypes.find((t) => t.kind === 'agv'),
    'FTS-Typ',
  );
}

/** Minimalfall mit FTS (und optional Stapler); `agvWays` legt fest, auf welchen Wegen FTS fahren. */
function agvCase(opts: {
  fleet: readonly { id: string; type: 'agv' | 'forklift'; home: string }[];
  agvWays?: readonly string[];
  /** Zulässige Auftragsarten des FTS (A-51); Standard im Katalog: nur Bodenübergabe. */
  jobKinds?: ('truck' | 'storageRack' | 'floor')[];
}): Scenario {
  const s = gltMinimal({ fleet: opts.fleet.map((f) => ({ id: f.id, home: f.home })) });
  const agv = agvType(s);
  delete agv.failure;
  if (opts.jobKinds) agv.jobKinds = opts.jobKinds;
  for (const v of s.fleet) {
    const spec = opts.fleet.find((f) => f.id === v.id);
    if (spec?.type === 'agv') v.typeId = agv.id;
  }
  const ways = new Set(opts.agvWays ?? ['F-N', 'F-E', 'F-S', 'F-W']);
  for (const w of s.layout.ways)
    if (ways.has(w.id) && !w.allowedVehicleKinds.includes('agv')) w.allowedVehicleKinds.push('agv');
  return s;
}

function params(s: Scenario) {
  const t = agvType(s);
  const tl = constValue(t.loadTimePerLtS, 'Aufnahme');
  const tu = constValue(t.unloadTimePerLtS, 'Abgabe');
  const h = constValue(storageHandling(s), 'Lagerzuschlag');
  const L1 = ringDistance(s, 'STO-1', 'BF-020');
  const L2 = ringDistance(s, 'BF-020', 'EMP-1');
  const L3 = ringDistance(s, 'EMP-1', 'STO-1');
  const handling = tl + h + tu + tl + tu;
  return {
    t,
    handling,
    loaded: (L1 + L2) / t.speedLoadedMps,
    empty: L3 / t.speedEmptyMps,
    km: (L1 + L2 + L3) / 1000,
  };
}

describe('FTS: Fahr- und Umschlagzeiten (deterministisch)', () => {
  it('Katalogtyp VT-FTS: 1,0 m/s, keine Fahrerpflicht; Szenario gültig', () => {
    const s = agvCase({ fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }], jobKinds: ALL });
    const t = agvType(s);
    expect([t.speedEmptyMps, t.speedLoadedMps, t.requiresDriver]).toEqual([1, 1, false]);
    expect(scenarioSchema.safeParse(s).success).toBe(true);
  });

  it('Zustandszeiten, Fahrstrecke und Auslastung exakt', () => {
    const s = agvCase({ fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }], jobKinds: ALL });
    const p = params(s);
    const n = ordersIn(s.experiment.runLengthS);
    const r = newModel(s).run();
    const st = must(r.tuggerStates['FTS-1'], 'FTS-1');
    expect(relErr(st['handling'] ?? 0, n * p.handling)).toBeLessThan(DET_TOL);
    expect(relErr(st['travelLoaded'] ?? 0, n * p.loaded)).toBeLessThan(DET_TOL);
    expect(relErr(st['travelEmpty'] ?? 0, (n - 1) * p.empty)).toBeLessThan(DET_TOL);
    const busy = n * (p.handling + p.loaded) + (n - 1) * p.empty;
    expect(relErr(kpi(r, 'agv.utilization'), busy / s.experiment.runLengthS)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'forklift.distanceKm'), n * p.km - p.empty / 1000)).toBeLessThan(DET_TOL);
    expect(kpi(r, 'empties.deliveredLT')).toBe(n);
  });
});

describe('FTS: Disposition nach Erreichbarkeit', () => {
  it('FTS näher am Lager und auf allen Wegen zugelassen: FTS fährt alle Aufträge', () => {
    const s = agvCase({
      fleet: [
        { id: 'STA-1', type: 'forklift', home: 'AP-DOCK-1' },
        { id: 'FTS-1', type: 'agv', home: 'AP-STO-1' },
      ],
      jobKinds: ALL,
    });
    const r = newModel(s).run();
    expect(Object.keys(must(r.tuggerStates['STA-1'], 'STA-1'))).toEqual(['idle']);
    expect(must(r.tuggerStates['FTS-1'], 'FTS-1')['handling'] ?? 0).toBeGreaterThan(0);
  });

  it('FTS erreicht die Bereitstellfläche nicht (F-S ohne FTS-Freigabe): Stapler fährt alle Aufträge', () => {
    const s = agvCase({
      fleet: [
        { id: 'STA-1', type: 'forklift', home: 'AP-DOCK-1' },
        { id: 'FTS-1', type: 'agv', home: 'AP-STO-1' },
      ],
      agvWays: ['F-N', 'F-E', 'F-W'],
      jobKinds: ALL,
    });
    const r = newModel(s).run();
    expect(Object.keys(must(r.tuggerStates['FTS-1'], 'FTS-1'))).toEqual(['idle']);
    const n = ordersIn(s.experiment.runLengthS);
    expect(kpi(r, 'empties.deliveredLT')).toBe(n);
    for (const x of r.conservation)
      expect(x.initialPcs + x.receivedPcs - x.consumedPcs).toBe(x.onHandPcs);
  });
});

describe('FTS: keine Personalbindung (A-14)', () => {
  it('Kopfzahl Staplerfahrer:innen 0: FTS fährt unverändert, Stapler bleibt unbesetzt', () => {
    const withStaff = (s: Scenario) => {
      s.personnel = structuredClone(must(loadDemoV1().personnel, 'Personal'));
      s.personnel.staffing = [
        { shiftTypeId: '*', weekday: '*', headcount: { forkliftDriver: 0, assembler: 7 } },
      ];
      return s;
    };
    const agvOnly = agvCase({
      fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }],
      jobKinds: ALL,
    });
    const a = newModel(agvOnly).run();
    const b = newModel(withStaff(structuredClone(agvOnly))).run();
    expect(b.tuggerStates['FTS-1']).toEqual(a.tuggerStates['FTS-1']);
    const fork = withStaff(gltMinimal());
    const rf = newModel(fork).run();
    expect(kpi(rf, 'empties.deliveredLT')).toBe(0);
    expect(must(rf.tuggerStates['STA-1'], 'STA-1')['unstaffed'] ?? 0).toBeGreaterThan(0);
  });
});

describe('FTS: zulässige Auftragsarten (A-51)', () => {
  it('Standard (nur Bodenübergabe): FTS erhält keinen Lagernachschub, obwohl es näher steht', () => {
    const s = agvCase({
      fleet: [
        { id: 'STA-1', type: 'forklift', home: 'AP-DOCK-1' },
        { id: 'FTS-1', type: 'agv', home: 'AP-STO-1' },
      ],
    });
    const r = newModel(s).run();
    expect(Object.keys(must(r.tuggerStates['FTS-1'], 'FTS-1'))).toEqual(['idle']);
    expect(kpi(r, 'empties.deliveredLT')).toBe(ordersIn(s.experiment.runLengthS));
  });

  it('Demo v1 mit 2 FTS: FTS fahren nur JIS-Gestelle und Leergestelle, nie LKW- oder Regalaufträge', () => {
    const s = structuredClone(loadDemoV1());
    const agv = agvType(s);
    for (const w of s.layout.ways)
      if (w.id.startsWith('F-') && !w.allowedVehicleKinds.includes('agv'))
        w.allowedVehicleKinds.push('agv');
    s.fleet.push(
      { id: 'FTS-1', typeId: agv.id, homeAccessPointId: 'AP-DOCK-1' },
      { id: 'FTS-2', typeId: agv.id, homeAccessPointId: 'AP-DOCK-1' },
    );
    expect(scenarioSchema.safeParse(s).success).toBe(true);
    const m = newModel(s, 2026, 0);
    const lg = (
      m as unknown as { logistics: { start: (f: { id: string }, o: { kind: string }) => void } }
    ).logistics;
    const start = lg.start;
    const kinds = new Map<string, number>();
    lg.start = (f: { id: string }, o: { kind: string }) => {
      if (f.id.startsWith('FTS')) kinds.set(o.kind, (kinds.get(o.kind) ?? 0) + 1);
      start.call(lg, f, o);
    };
    m.run();
    expect([...kinds.keys()].filter((k) => k !== 'jisRack' && k !== 'jisEmpty')).toEqual([]);
    expect(kinds.get('jisRack') ?? 0).toBeGreaterThan(0);
  });

  it('nur FTS im Pool, Lagernachschub erforderlich: klare Fehlermeldung statt stillem Stillstand', () => {
    const s = agvCase({ fleet: [{ id: 'FTS-1', type: 'agv', home: 'AP-STO-1' }] });
    expect(() => newModel(s).run()).toThrow(/Stapler|FTS/);
  });
});
