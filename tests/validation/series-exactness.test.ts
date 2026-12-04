import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel, RunResult } from '../../src/sim/model/factory-model';
import { seriesInterval } from '../../src/sim/model/series';
import {
  ci95,
  contains,
  DET_TOL,
  deterministicScenario,
  fmt,
  kpi,
  lineOnly,
  loadDemo,
  must,
  newModel,
  relErr,
} from './support/factory-reference';
import { loadDemoV1 } from './support/logistics-reference';

/**
 * Prüflauf 13 (US-301, A-59, A-60): Zeitreihen und Stillstand je Station, unabhängig von
 * `tests/validation/series.test.ts`.
 *
 * (b) Jeder Rasterwert aller Reihen (`wip:`, `done:`, `slots:`, `storage:`, `empties:`) ist exakt der Zustand
 *     nach dem letzten verarbeiteten Ereignis mit t ≤ g. Referenz ist eine eigene Zählung nach
 *     jedem Einzelereignis: Linie aus Warteschlange, Puffern und belegten Stationen (nicht aus dem
 *     WIP-Zähler), Lager aus den Plätzen nach ⌈LT / LT je LE⌉ (nicht aus dem Füllstandszähler).
 *     Die Reihen sind unabhängig von der Aufteilung des Laufs (ein Stück, Einzelschritte,
 *     Zeitscheiben wie im Worker mit Zielzeit zwischen Rasterpunkten, Halt genau auf Rasterpunkten).
 * (c) Erhaltung: Rasterwert je Objekt = Σ (Anfang + Zugang − Abgang − Anbruch) / LT-Inhalt aus den
 *     Bilanzen (`results().conservation`) zum Rasterzeitpunkt.
 * (d) Little: zeitgewichtetes Mittel der WIP-Rasterwerte über [Einschwingende, Laufende) gegen
 *     `wipMean`; Bewertung der Rasterabweichung (Stichprobenfehler, kein systematischer Fehler).
 * (e) `stopsByStation` gegen die Ursachenkennzahlen zu beliebigen Zeitpunkten und nach dem Reset
 *     am Ende der Einschwingphase.
 *
 * Interne Felder werden nur lesend verwendet (wie V-9).
 */

interface UnitHolder {
  readonly unit: unknown;
}
interface LineView {
  readonly spec: { readonly id: string };
  readonly stations: readonly UnitHolder[];
  readonly buffers: readonly (readonly unknown[])[];
  readonly queue: readonly unknown[];
  readonly finishedTotal: number;
}
interface SlotView {
  readonly qtyPerContainer: number;
  readonly unlimited: boolean;
  readonly fullLT: number;
  readonly openPcs: number;
}
interface View {
  readonly lines: readonly LineView[];
  readonly slots: ReadonlyMap<string, SlotView>;
  readonly logistics: {
    readonly storages: ReadonlyMap<
      string,
      { readonly keys: readonly string[]; readonly perLE: ReadonlyMap<string, number> }
    >;
    readonly empties: ReadonlyMap<string, { readonly stock: number }>;
  };
}

function view(m: FactoryModel): View {
  const v = m as unknown as Partial<View>;
  if (
    !Array.isArray(v.lines) ||
    !(v.slots instanceof Map) ||
    !(v.logistics?.storages instanceof Map) ||
    !(v.logistics.empties instanceof Map)
  )
    throw new Error('Interne Struktur des Fabrikmodells hat sich geändert (White-box-Zugriff)');
  return v as View;
}

const objOf = (key: string) => key.slice(0, key.indexOf('/'));
const partOf = (key: string) => key.slice(key.indexOf('/') + 1);

/** Unabhängige Zählung des Momentanzustands je Reihe. */
function observe(m: FactoryModel, racks: ReadonlySet<string>): Map<string, number> {
  const v = view(m);
  const out = new Map<string, number>();
  for (const l of v.lines) {
    const units =
      l.queue.length +
      l.buffers.reduce((a, b) => a + b.length, 0) +
      l.stations.filter((st) => st.unit !== undefined).length;
    out.set(`wip:${l.spec.id}`, units);
    // kumulierte Ausbringung ab Kalenderbeginn (US-307)
    out.set(`done:${l.spec.id}`, l.finishedTotal);
  }
  for (const [key, s] of v.slots) {
    if (s.unlimited) continue;
    const k = `slots:${objOf(key)}`;
    out.set(k, (out.get(k) ?? 0) + s.fullLT);
    // Platz je Sachnummer an Linienregalen (UI-Review K2)
    if (racks.has(objOf(key))) {
      // Bestand je Platz in LT-Äquivalenten einschließlich Anbruch (UI-Review K2); `_pcs:` nur Referenz
      const pcs = s.openPcs + s.fullLT * s.qtyPerContainer;
      out.set(`slot:${key}`, pcs / s.qtyPerContainer);
      out.set(`_pcs:${key}`, pcs);
    }
  }
  for (const [id, st] of v.logistics.storages) {
    let n = 0;
    for (const key of st.keys)
      n += Math.ceil((v.slots.get(key)?.fullLT ?? 0) / (st.perLE.get(partOf(key)) ?? 1));
    out.set(`storage:${id}`, n);
  }
  for (const [id, e] of v.logistics.empties) out.set(`empties:${id}`, e.stock);
  return out;
}

const rackIds = (s: Scenario): Set<string> =>
  new Set(s.layout.objects.filter((o) => o.type === 'lineRack').map((o) => o.id));

interface TracePoint {
  readonly t: number;
  readonly v: Map<string, number>;
}

/** Einzelschrittlauf; Zustand nach jedem Ereignis. */
function traceRun(s: Scenario, seed: number, rep: number): { trace: TracePoint[]; r: RunResult } {
  const m = newModel(s, seed, rep);
  const racks = rackIds(s);
  const trace: TracePoint[] = [{ t: 0, v: observe(m, racks) }];
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    trace.push({ t: m.sim.now, v: observe(m, racks) });
  }
  return { trace, r: m.results() };
}

/** Index des letzten Spurpunkts mit t ≤ g (binäre Suche). */
function lastAtOrBefore(trace: readonly TracePoint[], g: number): number {
  let lo = 0;
  let hi = trace.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (must(trace[mid], 'Spur').t <= g) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

type Mode = 'full' | 'worker' | 'grid' | 'warmUpSplit';

function runMode(s: Scenario, seed: number, rep: number, mode: Mode): RunResult {
  const m = newModel(s, seed, rep);
  const dt = seriesInterval(m.endTime);
  if (mode === 'full') m.advance();
  else if (mode === 'worker') {
    // Zeitscheiben wie im Worker: Zielzeit zwischen zwei Rasterpunkten, Ereignisbudget
    for (let k = 0; !m.finished; k++) m.advance(m.sim.now + 97.3 + (k % 7) * 41.9, 5000);
  } else if (mode === 'grid') {
    // Halt genau auf jedem Rasterpunkt
    for (let g = 0; !m.finished; g += dt) m.advance(g);
  } else {
    m.advance(s.experiment.warmUpS);
    m.advance(s.experiment.warmUpS + 1e-3);
    m.advance();
  }
  return m.results();
}

const sameSeries = (a: RunResult, b: RunResult) => {
  expect(b.series.t).toEqual(a.series.t);
  expect(Object.keys(b.series.values).sort()).toEqual(Object.keys(a.series.values).sort());
  for (const [k, v] of Object.entries(a.series.values)) expect(b.series.values[k], k).toEqual(v); // toEqual vergleicht NaN als gleich
};

function shortV1(runLengthS: number, warmUpS = 12_600): Scenario {
  const s = loadDemoV1();
  s.experiment = { ...s.experiment, warmUpS, runLengthS };
  return s;
}

/** Fälle für (b): Raster 60 s bzw. 180 s, Laufende auf bzw. neben dem Raster, mit/ohne Einschwingen. */
const exactCases: readonly { name: string; s: () => Scenario; seed: number; rep: number }[] = [
  { name: 'Demo v1 voll (Raster 180 s)', s: loadDemoV1, seed: 2026, rep: 0 },
  { name: 'Demo v1 6 h (Raster 60 s)', s: () => shortV1(6 * 3600), seed: 2026, rep: 1 },
  {
    name: 'Demo v1 ohne Einschwingen, Ende neben dem Raster',
    s: () => shortV1(6 * 3600 + 77, 0),
    seed: 7,
    rep: 0,
  },
  {
    name: 'Demo v0 deterministisch (Takt auf dem Raster)',
    s: deterministicScenario,
    seed: 1,
    rep: 0,
  },
  { name: 'Demo v0 stochastisch', s: loadDemo, seed: 2026, rep: 2 },
];

describe('Prüflauf 13 (b): Rasterwerte exakt = Zustand nach dem letzten Ereignis mit t ≤ g', () => {
  it.each(exactCases)('$name: alle Reihen, alle Rasterpunkte', ({ s: mk, seed, rep }) => {
    const s = mk();
    const { trace, r } = traceRun(s, seed, rep);
    const { t, values, intervalS } = r.series;
    const end = s.experiment.warmUpS + s.experiment.runLengthS;
    // Raster: 0, Δ, 2Δ, … ≤ Ende, dazu das Ende selbst (ohne Doppelpunkt)
    expect(intervalS).toBe(seriesInterval(end));
    const regular = Math.floor(end / intervalS) + 1;
    const n = end % intervalS === 0 ? regular : regular + 1;
    expect(t.length).toBe(n);
    t.forEach((g, i) => {
      expect(g).toBe(i < regular ? i * intervalS : end);
    });
    // Reihensatz = beobachtete Objekte
    const keys = [...must(trace[0], 'Spur').v.keys()].filter((k) => !k.startsWith('_')).sort();
    expect(Object.keys(values).sort()).toEqual(keys);
    let onGrid = 0;
    let checked = 0;
    const eventTimes = new Set(trace.map((p) => p.t));
    t.forEach((g, i) => {
      if (eventTimes.has(g)) onGrid++;
      const ref = must(trace[lastAtOrBefore(trace, g)], 'Spur').v;
      for (const k of keys) {
        expect(values[k]?.[i], `${k} bei t=${String(g)}`).toBe(ref.get(k));
        checked++;
      }
    });
    // Endwert = Zustand bei Laufende (nach endOfRun, Halboffenheit [W, E))
    const last = must(trace[trace.length - 1], 'Spur');
    expect(last.t).toBe(end);
    for (const k of keys) expect(values[k]?.[n - 1]).toBe(last.v.get(k));
    console.info(
      `[P13 b] ${String(t.length)} Rasterpunkte × ${String(keys.length)} Reihen = ${String(checked)} Werte exakt; ` +
        `${String(onGrid)} Rasterpunkte mit Ereignis genau auf g; Reihen: ${keys.join(', ')}`,
    );
    expect(checked).toBe(t.length * keys.length);
    // slot: Rasterwert × LT-Inhalt = onHandPcs zum Rasterzeitpunkt; stockMin ≤ Rasterminimum
    const W = s.experiment.warmUpS;
    const slotKeys = keys.filter((k) => k.startsWith('slot:'));
    expect(slotKeys.length).toBeGreaterThan(0);
    let bitExact = 0;
    let products = 0;
    let minBetween = 0;
    for (const k of slotKeys) {
      const key = k.slice('slot:'.length);
      const q = must(
        s.parts.find((x) => x.partNo === partOf(key)),
        key,
      ).qtyPerContainer;
      let rasterMin = Number.POSITIVE_INFINITY;
      t.forEach((g, i) => {
        const pcs = must(trace[lastAtOrBefore(trace, g)], 'Spur').v.get(`_pcs:${key}`);
        const x = must(values[k]?.[i], k) * q;
        products++;
        if (x === pcs) bitExact++;
        expect(Math.abs(x - must(pcs, key)), `${k} bei t=${String(g)}`).toBeLessThanOrEqual(
          DET_TOL * Math.max(1, must(pcs, key)),
        );
        expect(Math.round(x)).toBe(pcs);
        if (g >= W) rasterMin = Math.min(rasterMin, Math.round(x));
      });
      const min = must(r.stockMin[key], `stockMin ${key}`);
      expect(min, key).toBeLessThanOrEqual(rasterMin);
      if (min < rasterMin) minBetween++;
    }
    console.info(
      `[P13 K2] slot: ${String(products)} Produkte Rasterwert × Inhalt, davon ${String(bitExact)} bitgleich ` +
        `(Rest < 1e-9 rel.); stockMin < Rasterminimum bei ${String(minBetween)} von ${String(slotKeys.length)} Plätzen`,
    );
  });

  it('Ereignisse genau auf Rasterpunkten kommen vor (Grenzfall abgedeckt)', () => {
    const { trace, r } = traceRun(deterministicScenario(), 1, 0);
    const times = new Set(trace.map((p) => p.t));
    expect(r.series.t.filter((g) => times.has(g)).length).toBeGreaterThan(100);
  });

  it.each([
    { name: 'Demo v1 voll', s: loadDemoV1, seed: 2026, rep: 3 },
    {
      name: 'Demo v1 Ende neben dem Raster',
      s: () => shortV1(6 * 3600 + 77, 0),
      seed: 2026,
      rep: 0,
    },
    { name: 'Demo v0', s: loadDemo, seed: 2026, rep: 1 },
  ])('$name: Reihen unabhängig von der Aufteilung des Laufs', ({ s: mk, seed, rep }) => {
    const full = runMode(mk(), seed, rep, 'full');
    const step = traceRun(mk(), seed, rep).r;
    for (const other of [
      step,
      runMode(mk(), seed, rep, 'worker'),
      runMode(mk(), seed, rep, 'grid'),
      runMode(mk(), seed, rep, 'warmUpSplit'),
    ]) {
      expect(other.eventLogHash).toBe(full.eventLogHash);
      expect(other.kpis).toEqual(full.kpis);
      sameSeries(full, other);
    }
  });

  it('Zwischenstand im Worker: Reihen enden vor der Zielzeit, Raster wird fortgesetzt', () => {
    const s = shortV1(6 * 3600);
    const m = newModel(s, 2026, 0);
    const dt = seriesInterval(m.endTime);
    const until = 50 * dt + dt / 2;
    m.advance(until);
    const mid = m.results().series;
    expect(mid.t[mid.t.length - 1]).toBe(50 * dt);
    m.advance();
    const fin = m.results().series;
    expect(fin.t.slice(0, mid.t.length)).toEqual(mid.t);
    for (const [k, v] of Object.entries(mid.values))
      expect(fin.values[k]?.slice(0, v.length), k).toEqual(v);
    // nach dem Ende bleibt alles stehen
    expect(m.advance()).toBe('stopped');
    expect(m.results().series).toEqual(fin);
  });
});

describe('Prüflauf 13 (c): Rasterwerte der Regale passen zu den Bilanzen', () => {
  it.each([
    { s: () => shortV1(6 * 3600), rep: 0 },
    { s: () => shortV1(6 * 3600), rep: 1 },
    { s: loadDemo, rep: 0 },
  ])(
    'Rep. $rep: Σ (Anfang + Zugang − Abgang − Anbruch) / Inhalt = Rasterwert',
    ({ s: mk, rep }) => {
      const s = mk();
      const m = newModel(s, 2026, rep);
      const dt = seriesInterval(m.endTime);
      const racks = new Set(s.layout.objects.filter((o) => o.type === 'lineRack').map((o) => o.id));
      const expected: Map<string, number>[] = [];
      for (let g = 0; g <= m.endTime; g += dt) {
        m.advance(g);
        const v = view(m);
        const byObj = new Map<string, number>();
        for (const c of m.results().conservation) {
          const sl = must(v.slots.get(c.slotKey), c.slotKey);
          if (sl.unlimited) continue;
          // Erhaltung je Platz ohne Rest
          expect(c.initialPcs + c.receivedPcs - c.consumedPcs).toBe(c.onHandPcs);
          const lt = (c.onHandPcs - sl.openPcs) / sl.qtyPerContainer;
          expect(Number.isInteger(lt), c.slotKey).toBe(true);
          byObj.set(objOf(c.slotKey), (byObj.get(objOf(c.slotKey)) ?? 0) + lt);
        }
        expected.push(byObj);
      }
      const { t, values } = m.results().series;
      let rackChecks = 0;
      expected.forEach((byObj, i) => {
        expect(t[i]).toBe(i * dt);
        for (const [obj, n] of byObj) {
          expect(values[`slots:${obj}`]?.[i], `${obj} bei ${String(i * dt)}`).toBe(n);
          if (racks.has(obj)) rackChecks++;
        }
      });
      expect(rackChecks).toBeGreaterThan(1000);
    },
  );
});

/** Zeitgewichtetes Mittel der Treppenfunktion aus Rasterwerten über [from, to). */
function rasterMean(t: readonly number[], v: readonly number[], from: number, to: number): number {
  let area = 0;
  for (let i = 0; i < t.length; i++) {
    const a = Math.max(must(t[i], 't'), from);
    const b = Math.min(t[i + 1] ?? to, to);
    if (b > a) area += must(v[i], 'v') * (b - a);
  }
  return area / (to - from);
}

/** Wie das Dashboard: ungewichtetes Mittel aller Rasterpunkte mit t ≥ Einschwingende. */
function uiMean(t: readonly number[], v: readonly number[], from: number): number {
  const x = t.flatMap((g, i) => (g >= from ? [must(v[i], 'v')] : []));
  return x.reduce((a, b) => a + b, 0) / x.length;
}

describe('Prüflauf 13 (d): Little – WIP-Rastermittel gegen wipMean', () => {
  it('deterministische Linie: Rastermittel = wipMean = 7 (rel. 1e-9)', () => {
    const s = deterministicScenario();
    const r = newModel(s, 1, 0).run();
    const W = s.experiment.warmUpS;
    const E = W + s.experiment.runLengthS;
    const v = must(r.series.values[`wip:${must(s.lines[0], 'Linie').id}`], 'wip');
    const rm = rasterMean(r.series.t, v, W, E);
    expect(relErr(rm, kpi(r, 'wipMean'))).toBeLessThan(DET_TOL);
    expect(relErr(rm, 7)).toBeLessThan(DET_TOL);
  });

  it('Demo v1 (synchron, Fehlteile, Störungen), 10 Rep.: Abweichung im KI um 0', () => {
    const s = loadDemoV1();
    const W = s.experiment.warmUpS;
    const E = W + s.experiment.runLengthS;
    const d: number[] = [];
    const dUi: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const r = newModel(s, 2026, rep).run();
      const v = must(r.series.values[`wip:${must(s.lines[0], 'Linie').id}`], 'wip');
      const L = kpi(r, 'wipMean');
      d.push(rasterMean(r.series.t, v, W, E) - L);
      dUi.push(uiMean(r.series.t, v, W) - L);
    }
    const ci = ci95(d);
    console.info(
      `[P13 d] Demo v1: Rastermittel − wipMean = ${fmt(ci, 6)}; Dashboard-Mittel − wipMean = ${fmt(ci95(dUi), 6)}`,
    );
    expect(contains(ci, 0)).toBe(true);
  });

  it('M/M/1 ρ = 0,8 (asynchron), 10 Rep.: Rastermittel erwartungstreu, L = 4 im KI', () => {
    const s = lineOnly([0], 'asynchronous', {
      interArrival: { kind: 'exponential', mean: 90 },
      processTimes: [{ kind: 'exponential', mean: 72 }],
      warmUpS: 200_000,
      runLengthS: 2_000_000,
    });
    const W = s.experiment.warmUpS;
    const E = W + s.experiment.runLengthS;
    const L: number[] = [];
    const R: number[] = [];
    const d: number[] = [];
    let interval = 0;
    for (let rep = 0; rep < 10; rep++) {
      const r = newModel(s, 20261313, rep).run();
      interval = r.series.intervalS;
      const v = must(r.series.values[`wip:${must(s.lines[0], 'Linie').id}`], 'wip');
      const l = kpi(r, 'wipMean');
      const rm = rasterMean(r.series.t, v, W, E);
      L.push(l);
      R.push(rm);
      d.push(rm - l);
    }
    const ci = { L: ci95(L), R: ci95(R), d: ci95(d) };
    console.info(
      `[P13 d] M/M/1 (Raster ${String(interval)} s): wipMean = ${fmt(ci.L)}; Rastermittel = ${fmt(ci.R)}; ` +
        `Differenz = ${fmt(ci.d)}; erwartet L = 4`,
    );
    expect(contains(ci.d, 0)).toBe(true);
    expect(contains(ci.R, 4)).toBe(true);
    expect(contains(ci.L, 4)).toBe(true);
  });
});

const CAUSES = ['missingPart', 'overrun', 'failure', 'staffing'] as const;
const CAUSE_KPI: Record<(typeof CAUSES)[number], [string, string | undefined]> = {
  missingPart: ['stopMissingPartMin', 'stopsMissingPart'],
  overrun: ['stopOverrunMin', undefined],
  failure: ['stopFailureMin', 'stopsFailure'],
  staffing: ['stopStaffingMin', 'stopsStaffing'],
};

function checkStops(r: RunResult, stationIds: ReadonlySet<string>): number {
  for (const x of r.stopsByStation) {
    expect(stationIds.has(x.station), x.station).toBe(true);
    expect(CAUSES as readonly string[]).toContain(x.cause);
    expect(x.count).toBeGreaterThan(0);
    expect(x.seconds).toBeGreaterThan(0);
  }
  const keys = r.stopsByStation.map((x) => `${x.line}/${x.station}/${x.cause}`);
  expect(new Set(keys).size).toBe(keys.length);
  let total = 0;
  for (const c of CAUSES) {
    const [minKey, countKey] = CAUSE_KPI[c];
    const sel = r.stopsByStation.filter((x) => x.cause === c);
    const sec = sel.reduce((a, x) => a + x.seconds, 0);
    expect(Math.abs(sec / 60 - kpi(r, minKey))).toBeLessThanOrEqual(
      DET_TOL * Math.max(1, kpi(r, minKey)),
    );
    if (countKey) expect(sel.reduce((a, x) => a + x.count, 0)).toBe(kpi(r, countKey));
    total += sec;
  }
  return total;
}

describe('Prüflauf 13 (e): Stillstand je Station und Ursache', () => {
  it('Demo v1, 10 Rep.: alle vier Ursachen (Dauer und Anzahl) und Zwischenstände', () => {
    const s = loadDemoV1();
    const ids = new Set(must(s.lines[0], 'Linie').stations.map((st) => st.id));
    const seen = new Set<string>();
    for (let rep = 0; rep < 10; rep++) {
      const m = newModel(s, 2026, rep);
      // Zwischenstände im Auswertungszeitraum (nur abgeschlossene Stillstände in beiden Größen)
      for (const f of [0.25, 0.5, 0.75]) {
        m.advance(s.experiment.warmUpS + f * s.experiment.runLengthS + 13.7);
        checkStops(m.results(), ids);
      }
      const r = m.run();
      checkStops(r, ids);
      for (const x of r.stopsByStation) seen.add(x.cause);
      // Bandstillstand gesamt = Σ Ursachen + laufender Stillstand (stopShare-Zähler)
    }
    console.info(`[P13 e] Ursachen im Pareto: ${[...seen].join(', ')}`);
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  it('Reset am Ende der Einschwingphase: vorher Einträge, danach leer und Kennzahlen 0', () => {
    const s = loadDemoV1();
    const ids = new Set(must(s.lines[0], 'Linie').stations.map((st) => st.id));
    let before = 0;
    for (let rep = 0; rep < 5; rep++) {
      const m = newModel(s, 2026, rep);
      m.advance(s.experiment.warmUpS - 1);
      const r0 = m.results();
      before += r0.stopsByStation.length;
      checkStops(r0, ids); // Einschwingphase: Pareto = Ursachenkennzahlen (seit t = 0)
      m.advance(s.experiment.warmUpS);
      const r1 = m.results();
      expect(r1.stopsByStation).toEqual([]);
      for (const c of CAUSES) expect(kpi(r1, must(CAUSE_KPI[c][0], c))).toBe(0);
      const r = m.run();
      checkStops(r, ids);
    }
    expect(before).toBeGreaterThan(0);
  });

  /** Demo v1 mit Personalmangel in der Spätschicht (6 von 7 Werker:innen), wie stop-causes.test.ts. */
  function staffingShortage(): Scenario {
    const s = structuredClone(loadDemoV1());
    must(s.personnel, 'Personal').staffing.push({
      shiftTypeId: 'S',
      weekday: '*',
      headcount: { assembler: 6 },
    });
    return s;
  }

  it.each([
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((rep) => ({
      name: `Demo v1, Rep. ${String(rep)}`,
      s: loadDemoV1,
      rep,
    })),
    { name: 'Demo v1 mit Personalmangel, Rep. 0', s: staffingShortage, rep: 0 },
    { name: 'Demo v1 mit Personalmangel, Rep. 1', s: staffingShortage, rep: 1 },
    { name: 'Demo v0, Rep. 0', s: loadDemo, rep: 0 },
  ])('$name: Zuordnung je Station und Ursache aus dem Snapshot nachgebildet', ({ s: mk, rep }) => {
    const s = mk();
    const W = s.experiment.warmUpS;
    const m = newModel(s, 2026, rep);
    // Stillstand ohne Pausen ab Einschwingende aufsummieren; beim Stillstandsende der zuletzt
    // angezeigten Station und Ursache zuordnen (Anzeige und Verbuchung nach derselben Regel, K1)
    const ref = new Map<string, { count: number; seconds: number }>();
    let acc = 0;
    let shown: { station: string; cause: string } | undefined;
    // Stationen, die zu Stillstandsbeginn nicht fertig waren (verspätet); die verursachende
    // Station einer Taktüberschreitung muss darunter sein (Randfall zu V-25)
    let lateAtStart = new Set<string>();
    let outsideLate = 0;
    let last = m.sim.now;
    while (!m.finished) {
      const snap = m.snapshot();
      const line = must(snap.lines[0], 'Linie');
      const paused = snap.calendar?.pause !== undefined;
      if (line.stop) shown = { station: line.stop.station, cause: line.stop.cause };
      m.advance(Number.POSITIVE_INFINITY, 1);
      const now = m.sim.now;
      if (line.stopped && !paused) acc += Math.max(0, now - Math.max(last, W));
      last = now;
      const after = must(m.snapshot().lines[0], 'Linie');
      if (after.stopped && !line.stopped)
        lateAtStart = new Set(after.waitingFor.map((w) => w.station));
      if (line.stopped && !after.stopped) {
        if (shown?.cause === 'overrun' && !lateAtStart.has(shown.station)) outsideLate++;
        if (acc > 0 && shown) {
          const k = `${shown.station}/${shown.cause}`;
          const rec = ref.get(k) ?? { count: 0, seconds: 0 };
          rec.count++;
          rec.seconds += acc;
          ref.set(k, rec);
        }
        acc = 0;
        shown = undefined;
      }
    }
    expect(outsideLate).toBe(0);
    const r = m.results();
    const ids = new Set(must(s.lines[0], 'Linie').stations.map((st) => st.id));
    checkStops(r, ids);
    if (s.personnel?.staffing.some((x) => x.headcount['assembler'] === 6))
      expect(r.stopsByStation.some((x) => x.cause === 'staffing')).toBe(true);
    const got = new Map(r.stopsByStation.map((x) => [`${x.station}/${x.cause}`, x]));
    const keys = new Set([...got.keys(), ...ref.keys()]);
    const diff = [...keys].sort().flatMap((k) => {
      const g = got.get(k) ?? { count: 0, seconds: 0 };
      const e = ref.get(k) ?? { count: 0, seconds: 0 };
      return g.count === e.count && Math.abs(g.seconds - e.seconds) < 1e-6 * Math.max(1, e.seconds)
        ? []
        : [
            `${k}: Pareto ${String(g.count)} × ${g.seconds.toFixed(3)} s, Anzeige ${String(e.count)} × ${e.seconds.toFixed(3)} s`,
          ];
    });
    console.info(
      `[P13 e] ${[...ref].map(([k, e]) => `${k}: ${String(e.count)} × ${(e.seconds / 60).toFixed(1)} min`).join('; ')}`,
    );
    // Befund V-25: Taktüberschreitung mehrerer Stationen wird der letzten Station in Linienreihenfolge
    // statt der zuletzt fertigen (zuvor angezeigten) Station zugeordnet.
    expect(diff, 'Pareto ≠ Anzeige vor Stillstandsende (V-25)').toEqual([]);
  });
});

interface StockView {
  readonly stockStats: ReadonlyMap<string, { readonly current: number; readonly min: number }>;
}

describe('Prüflauf 13, Nachlauf (UI-Review K2): stockMin je Platz', () => {
  it.each([
    { name: 'Demo v1, Rep. 0', s: loadDemoV1, rep: 0 },
    { name: 'Demo v1, Rep. 1', s: loadDemoV1, rep: 1 },
    { name: 'Demo v1 ohne Einschwingen', s: () => shortV1(6 * 3600 + 77, 0), rep: 0 },
    { name: 'Demo v0, Rep. 0', s: loadDemo, rep: 0 },
  ])(
    '$name: stockMin = Minimum von onHandPcs nach jedem Ereignis ab Einschwingende',
    ({ s: mk, rep }) => {
      const s = mk();
      const W = s.experiment.warmUpS;
      const m = newModel(s, 2026, rep);
      const raw: unknown = (m as unknown as Partial<StockView>).stockStats;
      if (!(raw instanceof Map)) throw new Error('stockStats nicht gefunden (White-box-Zugriff)');
      const stats = raw as StockView['stockStats'];
      const v = view(m);
      const ref = new Map<string, number>();
      let staleUpdates = 0;
      const visit = () => {
        for (const [key, sl] of v.slots) {
          const pcs = sl.openPcs + sl.fullLT * sl.qtyPerContainer;
          // Zähler des Bestands stimmt nach jedem Ereignis mit dem Platz überein
          if (stats.get(key)?.current !== pcs) staleUpdates++;
          if (m.sim.now >= W) ref.set(key, Math.min(ref.get(key) ?? Number.POSITIVE_INFINITY, pcs));
        }
      };
      visit();
      while (!m.finished) {
        m.advance(Number.POSITIVE_INFINITY, 1);
        visit();
      }
      expect(staleUpdates).toBe(0);
      const r = m.results();
      expect(Object.keys(r.stockMin).sort()).toEqual([...v.slots.keys()].sort());
      const onHand = new Map(r.conservation.map((c) => [c.slotKey, c.onHandPcs]));
      for (const [key, min] of Object.entries(r.stockMin)) {
        expect(min, key).toBe(ref.get(key));
        expect(min, key).toBeLessThanOrEqual(must(onHand.get(key), key));
      }
    },
  );
});
