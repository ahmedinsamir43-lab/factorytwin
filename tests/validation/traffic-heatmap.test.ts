import { describe, expect, it } from 'vitest';
import { buildWayGraph, type WayGraph } from '../../src/domain/layout/way-graph';
import type { Scenario } from '../../src/domain/schema/scenario';
import { trafficSegments, VEHICLE_KINDS } from '../../src/render/traffic';
import type { FactoryModel, RunResult } from '../../src/sim/model/factory-model';
import { TrafficControl } from '../../src/sim/routing/traffic';
import {
  DET_TOL,
  deterministicScenario,
  kpi,
  must,
  newModel,
  relErr,
  runModel,
} from './support/factory-reference';
import { loadDemoV1, withoutCalendar, withoutFailures } from './support/logistics-reference';

/**
 * Prüflauf 17, Prüfgegenstand 1 (US-304, A-65): Verkehrsauswertung je Fahrzeugart und Wegabschnitt.
 *
 * (a) Erhaltung: Σ über Arten `edgePassesByKind` = `edgePasses` je Kante (exakt);
 *     Σ Abschnitte `passesPerH` · h = Σ Kantendurchfahrten; Σ Arten je Abschnitt = `passesPerH`;
 *     Fahrweg-Kennzahlen = Σ Durchfahrten · Kantenlänge je Art (unabhängige Zuordnung der Art).
 * (b) Analytische Referenz Routenzug mit fester Route und Takt T_Z: je Kante m_e · R / T_Z
 *     Durchfahrten (m_e = Anzahl Befahrungen je Umlauf, ganzzahlig), je Befahrung höchstens ±1 am
 *     Rand des Auswertungszeitraums; Σ m_e · Länge = Umlauflänge L = 140 m (demo-szenario.md 6.2).
 * (c) Zählung ab Ende der Einschwingphase für alle Arten: eigene Zählung der Einfahrten aus der
 *     Belegung der Verkehrssteuerung nach jedem Einzelereignis, Art aus dem Fuhrpark.
 * (d) Wartezeit je Abschnitt: Σ = Kennzahl `traffic.waitTotalMin`; Wartezeit nur auf Kanten mit
 *     Durchfahrten (ohne Umplanung nach Verklemmung).
 *
 * (e) Rückwirkungsfreiheit (Log-Hashes gegen 726d7c9) wird außerhalb der Suite im isolierten
 * Abzug geprüft (docs/validierung.md, Prüflauf 17). Interne Felder nur lesend (wie V-9).
 */

function trafficOf(m: FactoryModel): TrafficControl {
  const t = (m as unknown as { traffic?: unknown }).traffic;
  if (!(t instanceof TrafficControl)) throw new Error('Verkehrssteuerung nicht gefunden');
  return t;
}

function kindOf(s: Scenario): Map<string, string> {
  const types = new Map(s.catalog.vehicleTypes.map((t) => [t.id, t.kind]));
  return new Map(s.fleet.map((v) => [v.id, must(types.get(v.typeId), v.typeId)]));
}

function short(s: Scenario, warmUpS = 7200, runLengthS = 28_800): Scenario {
  s.experiment = { ...s.experiment, warmUpS, runLengthS };
  return s;
}

function variants(): { name: string; s: Scenario; rep: number; kinds: string[] }[] {
  const cap1 = short(structuredClone(loadDemoV1()));
  for (const w of cap1.layout.ways) w.capacityVehicles = 1;
  const mixed = short(structuredClone(loadDemoV1()));
  for (const v of mixed.fleet) if (v.id === 'STA-5' || v.id === 'STA-6') v.typeId = 'VT-FTS';
  for (const w of mixed.layout.ways)
    if (w.id.startsWith('F-') && !w.allowedVehicleKinds.includes('agv'))
      w.allowedVehicleKinds.push('agv');
  const congested = short(withoutFailures(withoutCalendar(structuredClone(loadDemoV1()))));
  for (const w of congested.layout.ways) w.capacityVehicles = 1;
  for (let i = 1; i <= 6; i++)
    congested.fleet.push({
      id: `STA-Y${String(i)}`,
      typeId: 'VT-STA',
      homeAccessPointId: 'AP-STO-1',
    });
  return [
    {
      name: 'Demo v1',
      s: short(structuredClone(loadDemoV1())),
      rep: 0,
      kinds: ['tugger', 'forklift'],
    },
    { name: 'Demo v1, Kapazität 1', s: cap1, rep: 1, kinds: ['tugger', 'forklift'] },
    { name: 'Demo v1 mit 2 FTF', s: mixed, rep: 0, kinds: ['tugger', 'forklift', 'agv'] },
    {
      name: 'Demo v1 ohne Kalender, Kapazität 1, 12 Stapler',
      s: congested,
      rep: 2,
      kinds: ['tugger', 'forklift'],
    },
  ];
}

/** Eigene Zählung: Einfahrt = Wechsel der belegten Kante eines Fahrzeugs auf eine andere Kante. */
function observeEntries(
  m: FactoryModel,
  s: Scenario,
): { byKind: Map<string, Map<number, number>>; allTime: number } {
  const tc = trafficOf(m);
  const kinds = kindOf(s);
  const ids = s.fleet.map((v) => v.id);
  const last = new Map<string, number | undefined>(ids.map((id) => [id, tc.edgeOf(id)]));
  const byKind = new Map<string, Map<number, number>>();
  let allTime = 0;
  const W = s.experiment.warmUpS;
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    for (const id of ids) {
      const e = tc.edgeOf(id);
      if (e !== undefined && e !== last.get(id)) {
        allTime++;
        // warmUpEnd (Priorität −10) ist das erste Ereignis zur Zeit W
        if (m.sim.now >= W) {
          const k = must(kinds.get(id), id);
          const mk = byKind.get(k) ?? new Map<number, number>();
          mk.set(e, (mk.get(e) ?? 0) + 1);
          byKind.set(k, mk);
        }
      }
      last.set(id, e);
    }
  }
  return { byKind, allTime };
}

const sum = (xs: Iterable<number>) => {
  let a = 0;
  for (const x of xs) a += x;
  return a;
};

function passLength(g: WayGraph, m: Readonly<Record<string, number>> | undefined): number {
  let d = 0;
  for (const [e, n] of Object.entries(m ?? {})) d += n * must(g.edges[Number(e)], 'Kante').lengthM;
  return d;
}

describe('Prüflauf 17 (a), (c), (d): Erhaltung, Zählbeginn und Wartezeit je Abschnitt', () => {
  it.each(variants())('$name', ({ s, rep, kinds }) => {
    const g = buildWayGraph(s);
    const m = newModel(s, 2026, rep);
    const obs = observeEntries(m, s);
    const r = m.results();
    const hours = s.experiment.runLengthS / 3600;

    // (a) Σ Arten = edgePasses je Kante, nur bekannte Arten
    expect(Object.keys(r.edgePassesByKind).sort()).toEqual([...kinds].sort());
    for (const k of Object.keys(r.edgePassesByKind)) expect(VEHICLE_KINDS).toContain(k);
    const edges = new Set([
      ...Object.keys(r.edgePasses),
      ...Object.values(r.edgePassesByKind).flatMap((x) => Object.keys(x)),
    ]);
    let mismatch = 0;
    for (const e of edges) {
      const byKind = sum(Object.values(r.edgePassesByKind).map((x) => x[e] ?? 0));
      if (byKind !== (r.edgePasses[e] ?? 0)) mismatch++;
    }
    expect(mismatch).toBe(0);

    // (c) eigene Zählung ab Ende der Einschwingphase = Modell, je Art und Kante exakt
    const total = sum(Object.values(r.edgePasses));
    expect(sum([...obs.byKind.values()].flatMap((x) => [...x.values()]))).toBe(total);
    for (const k of kinds) {
      const own = Object.fromEntries(
        [...(obs.byKind.get(k) ?? new Map<number, number>())].map(([e, n]) => [String(e), n]),
      );
      expect(r.edgePassesByKind[k] ?? {}).toEqual(own);
    }
    expect(obs.allTime).toBeGreaterThan(total);

    // (a) Fahrweg-Kennzahlen = Σ Durchfahrten · Länge je Art (Routenzug bzw. Stapler + FTF)
    expect(
      relErr(passLength(g, r.edgePassesByKind['tugger']), kpi(r, 'tugger.distanceKm') * 1000),
    ).toBeLessThan(DET_TOL);
    const fl =
      passLength(g, r.edgePassesByKind['forklift']) + passLength(g, r.edgePassesByKind['agv']);
    expect(relErr(fl, kpi(r, 'forklift.distanceKm') * 1000)).toBeLessThan(DET_TOL);

    // (a) Wegabschnitte: unabhängige Zusammenfassung je ungeordnetem Knotenpaar
    const segs = trafficSegments(g, r, hours);
    const ref = new Map<
      string,
      { passes: number; wait: number; kind: number[]; ways: Set<string> }
    >();
    for (const e of g.edges) {
      const key = `${String(Math.min(e.from, e.to))}-${String(Math.max(e.from, e.to))}`;
      const a = ref.get(key) ?? { passes: 0, wait: 0, kind: [0, 0, 0], ways: new Set<string>() };
      const k = String(e.index);
      a.passes += r.edgePasses[k] ?? 0;
      a.wait += r.edgeWaitS[k] ?? 0;
      VEHICLE_KINDS.forEach((kind, i) => {
        a.kind[i] = (a.kind[i] ?? 0) + (r.edgePassesByKind[kind]?.[k] ?? 0);
      });
      a.ways.add(e.wayId);
      ref.set(key, a);
    }
    // Jedes Knotenpaar gehört zu genau einem Verkehrsweg (sonst würden Wege vermischt)
    expect([...ref.values()].filter((a) => a.ways.size > 1)).toHaveLength(0);
    const used = [...ref].filter(([, a]) => a.passes > 0 || a.wait > 0);
    expect(segs.map((x) => x.key).sort()).toEqual(used.map(([k]) => k).sort());
    for (const seg of segs) {
      const a = must(ref.get(seg.key), seg.key);
      expect(relErr(seg.passesPerH * hours, a.passes)).toBeLessThan(DET_TOL);
      expect(relErr(seg.waitMinPerH * 60 * hours, a.wait)).toBeLessThan(DET_TOL);
      expect(
        relErr(seg.byKind.tugger + seg.byKind.forklift + seg.byKind.agv, seg.passesPerH),
      ).toBeLessThan(DET_TOL);
      VEHICLE_KINDS.forEach((kind, i) => {
        expect(relErr(seg.byKind[kind] * hours, a.kind[i] ?? 0)).toBeLessThan(DET_TOL);
      });
    }
    expect(relErr(sum(segs.map((x) => x.passesPerH)) * hours, total)).toBeLessThan(DET_TOL);

    // (d) Σ Wartezeit der Abschnitte = Kennzahl; Wartezeit nur auf befahrenen Kanten
    const waitS = sum(Object.values(r.edgeWaitS));
    expect(relErr(sum(segs.map((x) => x.waitMinPerH)) * 60 * hours, waitS)).toBeLessThan(DET_TOL);
    expect(Math.abs(kpi(r, 'traffic.waitTotalMin') * 60 - waitS)).toBeLessThan(1e-6);
    const resolved = kpi(r, 'traffic.deadlocksResolved');
    const waitOnly = Object.keys(r.edgeWaitS).filter((e) => !((r.edgePasses[e] ?? 0) > 0));
    if (resolved === 0) expect(waitOnly).toEqual([]);
    console.info(
      `[P17 Verkehr] ${String(total)} Durchfahrten (${kinds
        .map((k) => `${k} ${String(sum(Object.values(r.edgePassesByKind[k] ?? {})))}`)
        .join(
          ', ',
        )}), ${String(segs.length)} Abschnitte, Wartezeit ${(waitS / 60).toFixed(2)} min auf ${String(Object.keys(r.edgeWaitS).length)} Kanten, Einfahrten gesamt ${String(obs.allTime)}`,
    );
  });

  it('(c) Zurücksetzen symmetrisch: Einschwingphase W gegen W = 0 mit gleichem Ende', () => {
    // Gleicher Seed, gleiche Gesamtdauer: mit W = 0 wird ab t = 0 gezählt, mit W > 0 nur der Rest.
    const base = short(structuredClone(loadDemoV1()), 0, 36_000);
    for (const v of base.fleet) if (v.id === 'STA-6') v.typeId = 'VT-FTS';
    for (const w of base.layout.ways)
      if (w.id.startsWith('F-') && !w.allowedVehicleKinds.includes('agv'))
        w.allowedVehicleKinds.push('agv');
    const all = runModel(base, 2026, 0);
    const split = structuredClone(base);
    split.experiment = { ...split.experiment, warmUpS: 7200, runLengthS: 28_800 };
    const m = newModel(split, 2026, 0);
    m.advance(7200);
    const atW = m.results();
    // Nach warmUpEnd sind höchstens die Einfahrten zum Zeitpunkt W selbst gezählt
    for (const k of VEHICLE_KINDS) {
      const n = sum(Object.values(atW.edgePassesByKind[k] ?? {}));
      expect(n).toBeLessThanOrEqual(split.fleet.length);
    }
    const rest = m.run();
    // Ereignisfolge unabhängig von W (Einschwingende greift nicht in den Ablauf ein)
    const mAll = newModel(base, 2026, 0);
    mAll.advance(7200);
    const before = mAll.results();
    const fullAll = mAll.run();
    expect(fullAll.eventLogHash).toBe(all.eventLogHash);
    for (const k of VEHICLE_KINDS) {
      const a = all.edgePassesByKind[k] ?? {};
      const b = before.edgePassesByKind[k] ?? {};
      const c = rest.edgePassesByKind[k] ?? {};
      const keys = new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(c)]);
      for (const e of keys) {
        // Einfahrten genau bei t = W zählen in beiden Zerlegungen (vorher bzw. nachher)
        const diff = (a[e] ?? 0) - (b[e] ?? 0) - (c[e] ?? 0);
        const atWk = atW.edgePassesByKind[k]?.[e] ?? 0;
        expect(diff + atWk).toBe(0);
      }
    }
    expect(sum(Object.values(rest.edgePassesByKind['agv'] ?? {}))).toBeGreaterThan(0);
    expect(sum(Object.values(rest.edgePassesByKind['forklift'] ?? {}))).toBeGreaterThan(0);
    expect(sum(Object.values(rest.edgePassesByKind['tugger'] ?? {}))).toBeGreaterThan(0);
  });
});

/** Befahrungen je Umlauf m_e aus einem Lauf mit ganzzahligem R / T_Z (R / T_Z Umläufe je Kante). */
function multiplicities(r: RunResult, tours: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const [e, n] of Object.entries(r.edgePassesByKind['tugger'] ?? {})) {
    expect(n % tours).toBe(0);
    out.set(Number(e), n / tours);
  }
  return out;
}

describe('Prüflauf 17 (b): Routenzug mit fester Route und Takt T_Z', () => {
  const L = 140;

  it('deterministisch (Demo v0, konstante Zeiten): R / T_Z ganzzahlig und halbzahlig', () => {
    const s = deterministicScenario();
    const g = buildWayGraph(s);
    const T = must(s.tuggerRoutes[0], 'Route').cycle.intervalS;
    const R = s.experiment.runLengthS;
    expect(R % T).toBe(0);
    const r = runModel(s, 2026, 0);
    expect(kpi(r, 'tugger.lateDepartures')).toBe(0);
    expect(Object.keys(r.edgePassesByKind)).toEqual(['tugger']);
    const mult = multiplicities(r, R / T);
    // Σ m_e · Länge = Umlauflänge
    let len = 0;
    for (const [e, k] of mult) len += k * must(g.edges[e], 'Kante').lengthM;
    expect(relErr(len, L)).toBeLessThan(DET_TOL);
    // passesPerH je Abschnitt = Σ m_e (beide Richtungen) · 3600 / T_Z
    const hours = R / 3600;
    for (const seg of trafficSegments(g, r, hours)) {
      const [lo, hi] = seg.key.split('-').map(Number);
      let mSeg = 0;
      for (const [e, k] of mult) {
        const ed = must(g.edges[e], 'Kante');
        if (Math.min(ed.from, ed.to) === lo && Math.max(ed.from, ed.to) === hi) mSeg += k;
      }
      expect(relErr(seg.passesPerH, (mSeg * 3600) / T)).toBeLessThan(DET_TOL);
      expect(seg.byKind.tugger).toBe(seg.passesPerH);
    }

    // halbzahliges R / T_Z: je Befahrung ⌊R/T_Z⌋ oder ⌈R/T_Z⌉
    const s2 = deterministicScenario({ runLengthS: R - T / 2 });
    const r2 = runModel(s2, 2026, 0);
    expect(kpi(r2, 'tugger.lateDepartures')).toBe(0);
    const ratio = (R - T / 2) / T;
    let maxDev = 0;
    for (const [e, k] of mult) {
      const n = r2.edgePassesByKind['tugger']?.[String(e)] ?? 0;
      expect(n).toBeGreaterThanOrEqual(k * Math.floor(ratio));
      expect(n).toBeLessThanOrEqual(k * Math.ceil(ratio));
      maxDev = Math.max(maxDev, Math.abs(n - k * ratio) / k);
    }
    expect(Object.keys(r2.edgePassesByKind['tugger'] ?? {}).length).toBe(mult.size);
    expect(maxDev).toBeLessThanOrEqual(0.5);
    console.info(
      `[P17 Routenzug] ${String(mult.size)} Kanten, Σ m_e·l = ${len.toFixed(3)} m, max. m_e = ${String(Math.max(...mult.values()))}, R/T_Z = ${String(R / T)} bzw. ${String(ratio)}`,
    );
  });

  it('stochastische Bearbeitungszeiten (Demo v1 ohne Kalender): je Replikation m_e · R / T_Z', () => {
    const s = withoutCalendar(structuredClone(loadDemoV1()));
    const T = must(s.tuggerRoutes[0], 'Route').cycle.intervalS;
    const R = s.experiment.runLengthS;
    let ref: Map<number, number> | undefined;
    const late: number[] = [];
    const lateRuns: RunResult[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const r = runModel(s, 2026, rep);
      late.push(kpi(r, 'tugger.lateDepartures'));
      if (kpi(r, 'tugger.lateDepartures') > 0) {
        lateRuns.push(r);
        continue;
      }
      const mult = multiplicities(r, R / T);
      if (!ref) ref = mult;
      else expect([...mult].sort()).toEqual([...ref].sort());
    }
    const mult = must(ref, 'Replikation ohne verspätete Abfahrt');
    // Verspätete Abfahrten verschieben Umläufe; je Befahrung bleibt die Zahl in [R/T_Z − 1; R/T_Z]
    for (const r of lateRuns) {
      expect(Object.keys(r.edgePassesByKind['tugger'] ?? {}).length).toBe(mult.size);
      for (const [e, k] of mult) {
        const n = (r.edgePassesByKind['tugger']?.[String(e)] ?? 0) / k;
        expect(n).toBeGreaterThanOrEqual(R / T - 1);
        expect(n).toBeLessThanOrEqual(R / T);
      }
    }
    console.info(
      `[P17 Routenzug v1 ohne Kalender] verspätete Abfahrten je Replikation: ${late.join(', ')}`,
    );
  });

  it('Demo v1 mit Schichtkalender: Durchfahrten je Kalenderstunde ≤ m_e · 3600 / T_Z (A-65)', () => {
    const s = loadDemoV1();
    const g = buildWayGraph(s);
    const T = must(s.tuggerRoutes[0], 'Route').cycle.intervalS;
    const R = s.experiment.runLengthS;
    const free = runModel(withoutCalendar(structuredClone(loadDemoV1())), 2026, 0);
    const mult = multiplicities(free, R / T);
    const r = runModel(s, 2026, 0);
    const tours = kpi(r, 'tugger.tours');
    let ratioMin = Number.POSITIVE_INFINITY;
    let ratioMax = 0;
    for (const [e, k] of mult) {
      const n = r.edgePassesByKind['tugger']?.[String(e)] ?? 0;
      expect(n).toBeLessThanOrEqual((k * R) / T + k);
      ratioMin = Math.min(ratioMin, n / k);
      ratioMax = Math.max(ratioMax, n / k);
    }
    // Abweichung je Befahrung höchstens ±1 gegen die Zahl der Umläufe
    expect(ratioMax - tours).toBeLessThanOrEqual(1);
    expect(tours - ratioMin).toBeLessThanOrEqual(1);
    const segs = trafficSegments(g, r, R / 3600);
    console.info(
      `[P17 Routenzug v1 Kalender] Umläufe ${String(tours)} (R/T_Z = ${String(R / T)}), Durchfahrten je Befahrung ${String(ratioMin)} bis ${String(ratioMax)}, max. passesPerH ${Math.max(...segs.map((x) => x.byKind.tugger)).toFixed(3)}`,
    );
  });
});
