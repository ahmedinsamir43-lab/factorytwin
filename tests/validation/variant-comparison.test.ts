import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../src/domain/schema/scenario';
import { RngStreams, Xoshiro128ss } from '../../src/sim/core/rng';
import { runReplication, type ReplicationResult } from '../../src/sim/experiment/batch';
import { comparePaired, type PairedKpi } from '../../src/sim/experiment/compare';
import type { BatchWorkerLike } from '../../src/sim/experiment/pool';
import { runReplications } from '../../src/sim/experiment/replications';
import { FactoryModel } from '../../src/sim/model/factory-model';
import { BatchRunner } from '../../src/sim/worker/batch-runner';
import { configureComparisonStore, useComparisonStore } from '../../src/store/comparison-store';
import { must, relErr } from './support/factory-reference';
import { loadDemoV1 } from './support/logistics-reference';
import {
  coverageBand,
  fCdfEqualEvenRef,
  fQuantileEqualEvenRef,
  meanRef,
  tQuantileRef,
  varPairwise,
} from './support/stat-reference';

/**
 * Prüflauf 16: Variantenvergleich mit gemeinsamen Zufallszahlen (US-303).
 *
 * (1) comparePaired gegen eine unabhängige Referenz (t-Quantil in geschlossener Form, Varianz über
 *     paarweise Differenzen); Paarung bei abweichender Reihenfolge; fehlende und nicht endliche
 *     Kennzahlen; Randfälle.
 * (2) Gemeinsame Zufallszahlen: Stromzuordnung je Quelle bei typischen Änderungen
 *     (Staplerdisposition, verschobene Bereitstellfläche, zusätzliches Fahrzeug), exakte
 *     Gleichheit unberührter Kennzahlen und Varianzreduktion gegen unabhängige Ströme (F-Test).
 * (3) Selbstvergleich A = B über den Vergleichs-Store: Differenz exakt 0, nicht signifikant,
 *     identische Ereignisprotokolle.
 * (4) Überdeckung des gepaarten 95-%-Intervalls per Monte-Carlo: bekannte Differenz mit teilweise
 *     gemeinsamen Strömen, H0 mit unabhängigen Strömen, H0 im Fabrikmodell.
 * (5) Variante A übernimmt den Versuchsrahmen von B ohne Rückwirkung auf die festgehaltene Kopie.
 */

const REL_TOL = 1e-9;

const demo = loadDemoV1();

function withExperiment(s: Scenario, exp: Partial<Scenario['experiment']>): Scenario {
  const c = structuredClone(s);
  c.experiment = { ...c.experiment, ...exp };
  return c;
}

/** Demo v1, Kurzlauf 2 h Einschwingen, 6 h Auswertung (wie Prüflauf 15). */
const short = withExperiment(demo, { warmUpS: 7200, runLengthS: 21_600 });

/**
 * Engpassvariante: nur k Stapler und k Staplerfahrer:innen. Im Demo mit 6 Staplern begrenzt die
 * Staplerversorgung die Linie nicht; mit k = 2 schon (Ausbringung ≈ 32 statt ≈ 39 E/h), sodass
 * Änderungen an Staplern auf die Linienkennzahlen durchschlagen.
 */
function fewForklifts(s: Scenario, k: number): Scenario {
  const c = structuredClone(s);
  const keep = new Set(['RZ-1', ...Array.from({ length: k }, (_, i) => `STA-${String(i + 1)}`)]);
  c.fleet = c.fleet.filter((v) => keep.has(v.id));
  for (const st of must(c.personnel, 'Personal').staffing)
    st.headcount = { ...st.headcount, forkliftDriver: k };
  return c;
}

/** Typische Änderungen für Variante B. */
const changes = {
  /** Staplerdisposition Linienvorrang → FCFS. */
  dispatch: (s: Scenario): Scenario => {
    const c = structuredClone(s);
    c.control = { ...c.control, forkliftDispatch: 'fcfs' };
    return c;
  },
  /** GLT-Bereitstellfläche BF-010 um 4 m nach links; Andienpunkt bleibt am Staplerring (F-S). */
  movedRack: (s: Scenario): Scenario => {
    const c = structuredClone(s);
    const bf = must(
      c.layout.objects.find((o) => o.id === 'BF-010'),
      'BF-010',
    );
    bf.rect = { ...bf.rect, x: bf.rect.x - 4 };
    return c;
  },
  /** Zusätzlicher Stapler STA-(k + 1) mit zusätzlicher Fahrer:in (Engpassvariante: k = 2 → 3). */
  extraVehicle: (s: Scenario): Scenario => {
    const c = structuredClone(s);
    const proto = must(
      c.fleet.find((v) => v.id === 'STA-1'),
      'STA-1',
    );
    const k = c.fleet.filter((v) => v.id.startsWith('STA-')).length;
    c.fleet = [...c.fleet, { ...proto, id: `STA-${String(k + 1)}` }];
    for (const st of must(c.personnel, 'Personal').staffing)
      st.headcount = { ...st.headcount, forkliftDriver: (st.headcount.forkliftDriver ?? 0) + 1 };
    return c;
  },
} as const;

const rep = (replication: number, kpis: Record<string, number>): ReplicationResult => ({
  replication,
  kpis,
  eventLogHash: '',
  eventCount: 0,
});

function gaussian(g: Xoshiro128ss): number {
  const u1 = g.nextOpen01();
  const u2 = g.nextOpen01();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function shuffled<T>(x: readonly T[], g: Xoshiro128ss): T[] {
  const y = [...x];
  for (let i = y.length - 1; i > 0; i--) {
    const j = g.nextUint32() % (i + 1);
    const t = y[i] as T;
    y[i] = y[j] as T;
    y[j] = t;
  }
  return y;
}

/** Unabhängige Referenz des gepaarten Vergleichs aus Spalten (Index = Replikationsnummer). */
function pairedRef(a: readonly number[], b: readonly number[], level: number) {
  const n = a.length;
  const d = b.map((bi, i) => bi - (a[i] ?? Number.NaN));
  const mean = meanRef(d);
  const sd = Math.sqrt(varPairwise(d));
  const h = (tQuantileRef(1 - (1 - level) / 2, n - 1) * sd) / Math.sqrt(n);
  const meanA = meanRef(a);
  const ref = Math.abs(meanA);
  const sum = varPairwise(a) + varPairwise(b);
  return {
    n,
    meanA,
    meanB: meanRef(b),
    mean,
    sd,
    h,
    low: mean - h,
    high: mean + h,
    significant: mean - h > 0 || mean + h < 0,
    rel: ref > 0 ? mean / ref : undefined,
    relHalfWidth: ref > 0 ? h / ref : undefined,
    varianceRatio: sum > 0 ? varPairwise(d) / sum : undefined,
  };
}

/** Größter relativer Fehler eines PairedKpi gegen die Referenz. */
function worstError(c: PairedKpi, r: ReturnType<typeof pairedRef>): number {
  const e = (x: number | undefined, y: number | undefined) => {
    if (x === undefined || y === undefined) return x === y ? 0 : Number.POSITIVE_INFINITY;
    return relErr(x, y);
  };
  return Math.max(
    e(c.meanA, r.meanA),
    e(c.meanB, r.meanB),
    e(c.diff.mean, r.mean),
    e(c.diff.sd, r.sd),
    e(c.diff.halfWidth, r.h),
    e(c.diff.low, r.low),
    e(c.diff.high, r.high),
    e(c.rel, r.rel),
    e(c.relHalfWidth, r.relHalfWidth),
    e(c.varianceRatio, r.varianceRatio),
  );
}

const report: string[] = [];
afterAll(() => {
  if (report.length > 0) console.info(`[Prüflauf 16]\n  ${report.join('\n  ')}`);
});

// ---------------------------------------------------------------- (1) Gepaartes KI

describe('(1) comparePaired gegen unabhängige Referenz', () => {
  it('Handrechnung n = 3: d = (1, 2, 2), t_{0,975; 2} = 0,95/√(2 · 0,975 · 0,025)', () => {
    const a = [rep(0, { x: 10 }), rep(1, { x: 12 }), rep(2, { x: 11 })];
    const b = [rep(1, { x: 14 }), rep(2, { x: 13 }), rep(0, { x: 11 })];
    const c = must(comparePaired(a, b)['x'], 'x');
    // ν = 2: t_p = (2p − 1) / √(2p(1 − p))
    const t = 0.95 / Math.sqrt(2 * 0.975 * 0.025);
    const sd = Math.sqrt(1 / 3);
    const h = (t * sd) / Math.sqrt(3);
    expect(relErr(c.diff.mean, 5 / 3)).toBeLessThanOrEqual(REL_TOL);
    expect(relErr(c.diff.sd, sd)).toBeLessThanOrEqual(REL_TOL);
    expect(relErr(c.diff.halfWidth, h)).toBeLessThanOrEqual(REL_TOL);
    expect(relErr(c.diff.low, 5 / 3 - h)).toBeLessThanOrEqual(REL_TOL);
    expect(c.diff.significant).toBe(true); // 5/3 − 1,4342 > 0
    expect(c.n).toBe(3);
    expect(relErr(must(c.rel, 'rel'), 5 / 3 / 11)).toBeLessThanOrEqual(REL_TOL);
    // Var(d) = 1/3, Var(A) = 1, Var(B) = 7/3 ⇒ 1/3 / (10/3) = 0,1
    expect(relErr(must(c.varianceRatio, 'Verhältnis'), 0.1)).toBeLessThanOrEqual(REL_TOL);
  });

  it('n = 2, 3, 10, 30, 100, Niveau 0,90/0,95/0,99, beide Seiten gemischt geliefert (rel. 1e-9)', () => {
    const g = Xoshiro128ss.fromSeed(303);
    let worst = 0;
    let cases = 0;
    let sigMismatch = 0;
    for (const n of [2, 3, 10, 30, 100]) {
      // x: hoch korreliert (CRN-typisch), y: unabhängig, z: negatives Mittel A
      const common = Array.from({ length: n }, () => gaussian(g));
      const cols = {
        x: {
          a: common.map((c) => 40 + 3 * c),
          b: common.map((c) => 41 + 3 * c + 0.4 * gaussian(g)),
        },
        y: {
          a: Array.from({ length: n }, () => 250 + 40 * gaussian(g)),
          b: Array.from({ length: n }, () => 255 + 40 * gaussian(g)),
        },
        z: {
          a: Array.from({ length: n }, () => -2 + 0.5 * gaussian(g)),
          b: Array.from({ length: n }, () => -2.1 + 0.5 * gaussian(g)),
        },
      };
      const runsA = Array.from({ length: n }, (_, r) =>
        rep(r, { x: cols.x.a[r] ?? 0, y: cols.y.a[r] ?? 0, z: cols.z.a[r] ?? 0 }),
      );
      const runsB = Array.from({ length: n }, (_, r) =>
        rep(r, { x: cols.x.b[r] ?? 0, y: cols.y.b[r] ?? 0, z: cols.z.b[r] ?? 0 }),
      );
      for (const level of [0.9, 0.95, 0.99]) {
        const sorted = comparePaired(runsA, runsB, level);
        const mixed = comparePaired(shuffled(runsA, g), shuffled(runsB, g), level);
        for (const [key, col] of Object.entries(cols)) {
          const r = pairedRef(col.a, col.b, level);
          for (const c of [sorted[key], mixed[key]]) {
            const k = must(c, key);
            worst = Math.max(worst, worstError(k, r));
            expect(k.n).toBe(n);
            expect(k.diff.n).toBe(n);
            expect(k.diff.level).toBe(level);
            if (k.diff.significant !== r.significant) sigMismatch++;
            cases++;
          }
        }
      }
    }
    report.push(
      `(1) ${String(cases)} Fälle gegen Referenz: größter rel. Fehler ${worst.toExponential(2)}`,
    );
    expect(sigMismatch).toBe(0);
    expect(worst).toBeLessThanOrEqual(REL_TOL);
  });

  it('fehlende oder nicht endliche Werte in einer Replikation einer Variante: Kennzahl entfällt, übrige unberührt', () => {
    const a = [
      rep(0, { ok: 1, missA: 1, nanB: 1, infA: 1, ninfB: 1, last: 1 }),
      rep(1, { ok: 2, nanB: 2, infA: 2, ninfB: 2, last: 2, onlyB: 1 }),
      rep(2, { ok: 4, missA: 3, nanB: 3, infA: Number.POSITIVE_INFINITY, ninfB: 3, last: 3 }),
    ];
    const b = [
      rep(2, { ok: 5, missA: 3, nanB: 3, infA: 3, ninfB: 3, last: Number.NaN, onlyB: 2 }),
      rep(0, { ok: 3, missA: 1, nanB: Number.NaN, infA: 1, ninfB: 1, last: 1, onlyB: 1 }),
      rep(1, { ok: 3, missA: 2, nanB: 2, infA: 2, ninfB: Number.NEGATIVE_INFINITY, last: 2 }),
    ];
    const c = comparePaired(a, b);
    expect(Object.keys(c)).toEqual(['ok']);
    const r = pairedRef([1, 2, 4], [3, 3, 5], 0.95);
    expect(worstError(must(c['ok'], 'ok'), r)).toBeLessThanOrEqual(REL_TOL);
  });

  it('Randfälle: n < 2 ohne Ergebnis; abweichende Replikationsnummern oder Anzahl sind ein Fehler', () => {
    expect(comparePaired([], [])).toEqual({});
    expect(comparePaired([rep(4, { x: 1 })], [rep(4, { x: 2 })])).toEqual({});
    expect(() => comparePaired([rep(0, {}), rep(1, {})], [rep(1, {}), rep(2, {})])).toThrow(
      RangeError,
    );
    expect(() => comparePaired([rep(0, {}), rep(1, {})], [rep(0, {})])).toThrow(RangeError);
    expect(() => comparePaired([rep(0, {})], [rep(0, {}), rep(1, {})])).toThrow(RangeError);
  });

  it('nicht bei 0 beginnende Replikationsnummern (z. B. 5 … 9) werden korrekt gepaart', () => {
    const g = Xoshiro128ss.fromSeed(55);
    const a = [5, 6, 7, 8, 9].map((r) => rep(r, { x: 10 + gaussian(g) }));
    const b = a.map((x) => rep(x.replication, { x: (x.kpis['x'] ?? 0) + 1 + 0.1 * gaussian(g) }));
    const c = must(comparePaired(shuffled(a, g), b)['x'], 'x');
    const r = pairedRef(
      a.map((x) => x.kpis['x'] ?? 0),
      b.map((x) => x.kpis['x'] ?? 0),
      0.95,
    );
    expect(worstError(c, r)).toBeLessThanOrEqual(REL_TOL);
  });
});

// ---------------------------------------------------------------- (2) Gemeinsame Zufallszahlen

/** RngStreams, die die angeforderten Quellen protokollieren. */
class RecordingStreams extends RngStreams {
  readonly requested = new Set<string>();
  override stream(sourceId: string): Xoshiro128ss {
    this.requested.add(sourceId);
    return super.stream(sourceId);
  }
}

function sources(s: Scenario, seed: number, r: number): Set<string> {
  const rec = new RecordingStreams(seed, r);
  new FactoryModel(s, rec).run();
  return rec.requested;
}

const LINE_KPIS = [
  'finishedUnits',
  'throughputPerH',
  'leadTimeMeanMin',
  'wipMean',
  'stopMissingPartMin',
  'stopOverrunMin',
  'stopFailureMin',
  'stopShare',
  'stopsMissingPart',
  'stopsFailure',
  'missingPartEvents',
  'tugger.tours',
  'tugger.distanceKm',
] as const;

describe('(2) Gemeinsame Zufallszahlen bei typischen Änderungen', () => {
  const stressed = fewForklifts(short, 2);

  it('alle Varianten sind gültige Szenarien (Anbindung der verschobenen Fläche, Flotte, Personal)', () => {
    for (const base of [short, stressed])
      for (const f of Object.values(changes)) {
        const r = scenarioSchema.safeParse(f(base));
        expect(r.success, JSON.stringify(r.error?.issues.slice(0, 3))).toBe(true);
      }
  });

  it('Stromzuordnung je Quelle: Disposition und verschobene Fläche ändern keine Quelle; zusätzliches Fahrzeug fügt nur eigene Quellen hinzu', () => {
    for (const r of [0, 7]) {
      const qa = sources(stressed, 2026, r);
      expect(qa.size).toBeGreaterThan(10);
      for (const name of ['dispatch', 'movedRack'] as const)
        expect([...sources(changes[name](stressed), 2026, r)].sort()).toEqual([...qa].sort());
      const qb = sources(changes.extraVehicle(stressed), 2026, r);
      const added = [...qb].filter((id) => !qa.has(id)).sort();
      const removed = [...qa].filter((id) => !qb.has(id));
      expect(removed).toEqual([]);
      expect(added.length).toBeGreaterThan(0);
      for (const id of added) expect(id).toMatch(/\/STA-3$/);
      if (r === 0)
        report.push(`(2) Quellen A: ${String(qa.size)}; zusätzlich in B: ${added.join(', ')}`);
    }
  });

  it('Demo v1 (6 Stapler, Linie nicht staplerbegrenzt): Disposition und verschobene Fläche lassen Linienkennzahlen je Replikation exakt gleich', () => {
    const n = 10;
    const ra = Array.from({ length: n }, (_, r) => runReplication(short, 2026, r));
    for (const name of ['dispatch', 'movedRack'] as const) {
      const sb = changes[name](short);
      const rb = Array.from({ length: n }, (_, r) => runReplication(sb, 2026, r));
      // Die Änderung wirkt: andere Ereignisprotokolle …
      expect(rb.filter((x, i) => x.eventLogHash === ra[i]?.eventLogHash)).toEqual([]);
      // … aber die Linie sieht dieselben Zufallszahlen und dieselbe Versorgung
      for (let r = 0; r < n; r++)
        for (const key of LINE_KPIS)
          expect(rb[r]?.kpis[key], `${name} r${String(r)} ${key}`).toBe(ra[r]?.kpis[key]);
      const c = must(comparePaired(ra, rb)['throughputPerH'], 'throughputPerH');
      expect(c.diff.mean).toBe(0);
      expect(c.diff.halfWidth).toBe(0);
      expect(c.diff.significant).toBe(false);
      expect(c.varianceRatio).toBe(0);
    }
  });

  it('Engpassvariante (2 Stapler): Varianzreduktion gegenüber unabhängigen Strömen, F-Test α = 0,05, n = 41', () => {
    const n = 41;
    const seed = 303;
    const m = n - 1;
    const fCrit = fQuantileEqualEvenRef(0.95, m);
    // Referenz plausibel: Tabellenwert F_{0,95; 40, 40} = 1,693
    expect(Math.abs(fCrit - 1.693)).toBeLessThan(5e-4);
    expect(Math.abs(fCdfEqualEvenRef(1, m) - 0.5)).toBeLessThan(1e-12);
    const runs = (s: Scenario, offset: number) =>
      Array.from({ length: n }, (_, r) => ({
        ...runReplication(s, seed, offset + r),
        replication: r,
      }));
    // CRN: A und B mit (seed, r); unabhängig: A mit r + 20 000, B mit r + 10 000 (disjunkte Ströme)
    const a = runs(stressed, 0);
    const aInd = runs(stressed, 20_000);
    const keys = ['throughputPerH', 'leadTimeMeanMin', 'stopShare', 'forklift.distanceKm'];
    const failures: string[] = [];
    for (const [name, f] of Object.entries(changes)) {
      const sb = f(stressed);
      const b = runs(sb, 0);
      const bInd = runs(sb, 10_000);
      const crn = comparePaired(a, b);
      const ind = comparePaired(aInd, bInd);
      for (const key of keys) {
        const c = must(crn[key], `${name}/${key}`);
        const i = must(ind[key], `${name}/${key}`);
        const fStat = (i.diff.sd / c.diff.sd) ** 2;
        report.push(
          `(2) ${name.padEnd(12)} ${key.padEnd(20)} Var(B−A)/(VarA+VarB): CRN ${must(c.varianceRatio, 'v').toFixed(3)}, unabh. ${must(i.varianceRatio, 'v').toFixed(3)}; F = ${fStat.toFixed(2)} (krit. ${fCrit.toFixed(3)}); Δ CRN ${c.diff.mean.toFixed(3)} ± ${c.diff.halfWidth.toFixed(3)}, unabh. ${i.diff.mean.toFixed(3)} ± ${i.diff.halfWidth.toFixed(3)}`,
        );
        if (!(fStat > fCrit)) failures.push(`${name}/${key}: F = ${fStat.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  }, 120_000);
});

// ---------------------------------------------------------------- (3) Selbstvergleich

function fakeWorker(): BatchWorkerLike {
  const w: BatchWorkerLike = {
    onmessage: null,
    postMessage(msg) {
      setTimeout(() => {
        runner.handle(msg);
      }, 0);
    },
    terminate() {
      w.onmessage = null;
    },
  };
  const runner = new BatchRunner((m) => {
    w.onmessage?.({ data: m });
  });
  return w;
}

const settled = () =>
  new Promise<void>((resolve) => {
    const unsub = useComparisonStore.subscribe((s) => {
      if (s.status === 'done' || s.status === 'cancelled' || s.status === 'error') {
        unsub();
        resolve();
      }
    });
  });

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

describe('(3) Selbstvergleich A = B über den Vergleichs-Store', () => {
  beforeEach(() => {
    configureComparisonStore({
      factory: fakeWorker,
      clock: () => 0,
      wallClock: () => 42,
      poolSize: () => 3,
    });
    useComparisonStore.getState().reset();
  });

  it('A mit anderem Versuchsrahmen festgehalten, B = A mit Rahmen (2026, 10 Rep., 2 h/6 h): Differenz exakt 0, nicht signifikant, gleiche Protokolle', async () => {
    const a = withExperiment(short, { seed: 1, replications: 2, warmUpS: 0, runLengthS: 3600 });
    useComparisonStore.getState().capture(a);
    const b = structuredClone(short);
    b.experiment = { ...b.experiment, replications: 10 };
    b.meta = { ...b.meta, name: 'B (nur Metadaten geändert)' };
    const done = settled();
    useComparisonStore.getState().start(b, 1);
    await done;
    const s = useComparisonStore.getState();
    expect(s.status).toBe('done');
    expect(s.runsA.length).toBe(10);
    for (let r = 0; r < 10; r++) {
      const x = must(s.runsA[r], `A${String(r)}`);
      const y = must(s.runsB[r], `B${String(r)}`);
      expect(x.replication).toBe(r);
      expect(y.eventLogHash).toBe(x.eventLogHash);
      expect(y.eventCount).toBe(x.eventCount);
      expect(y.kpis).toEqual(x.kpis);
    }
    expect(new Set(s.runsA.map((x) => x.eventLogHash)).size).toBe(10);
    const entries = Object.entries(s.result);
    expect(entries.length).toBeGreaterThan(50);
    let constant = 0;
    for (const [key, c] of entries) {
      expect(c.diff.mean, key).toBe(0);
      expect(c.diff.sd, key).toBe(0);
      expect(c.diff.halfWidth, key).toBe(0);
      expect(c.diff.low, key).toBe(0);
      expect(c.diff.high, key).toBe(0);
      expect(c.diff.significant, key).toBe(false);
      expect(c.meanB, key).toBe(c.meanA);
      if (c.rel !== undefined) expect(c.rel, key).toBe(0);
      if (c.varianceRatio === undefined) constant++;
      else expect(c.varianceRatio, key).toBe(0);
    }
    report.push(
      `(3) Selbstvergleich: ${String(entries.length)} Kennzahlen, alle Δ = 0 und nicht signifikant (${String(constant)} ohne Streuung in A und B)`,
    );
  });
});

// ---------------------------------------------------------------- (4) Überdeckung

describe('(4) Überdeckung des gepaarten 95-%-Intervalls (Monte-Carlo)', () => {
  /** Mittel aus 30 Exponentialwerten (Inversion), Mittelwert `mean`. */
  const expMean = (g: Xoshiro128ss, mean: number) => {
    let s = 0;
    for (let i = 0; i < 30; i++) s += -mean * Math.log(g.nextOpen01());
    return s / 30;
  };

  function coverage(
    runA: (st: RngStreams) => number,
    runB: (st: RngStreams) => number,
    truth: number,
    e: number,
    n: number,
  ) {
    let hit = 0;
    let sig = 0;
    for (let k = 0; k < e; k++) {
      const toResults = (run: (st: RngStreams) => number) =>
        runReplications((st) => ({ x: run(st) }), { seed: k, replications: n }).runs.map(
          (kpis, r) => rep(r, { ...kpis }),
        );
      const c = must(comparePaired(toResults(runA), toResults(runB))['x'], 'x');
      if (c.diff.low <= truth && truth <= c.diff.high) hit++;
      if (c.diff.significant) sig++;
    }
    return { cov: hit / e, sigRate: sig / e };
  }

  const E = 4000;
  const band = coverageBand(0.95, E);

  it('bekannte Differenz 0,3 mit teilweise gemeinsamen Strömen (Quelle x gemeinsam, Quelle z nur in B), n = 10 und n = 2', () => {
    const runA = (st: RngStreams) => expMean(st.stream('x'), 1);
    const runB = (st: RngStreams) => expMean(st.stream('x'), 1.2) + expMean(st.stream('z'), 0.1);
    for (const n of [10, 2]) {
      const { cov } = coverage(runA, runB, 0.3, E, n);
      report.push(
        `(4) bekannte Differenz 0,3, CRN teilweise, n = ${String(n)}: Überdeckung ${cov.toFixed(4)} (Soll 0,95 ± ${band.toFixed(4)})`,
      );
      expect(Math.abs(cov - 0.95)).toBeLessThan(band);
    }
  });

  it('H0 mit unabhängigen Strömen (Quelle x in A, Quelle y in B, gleiche Verteilung), n = 10', () => {
    const { cov, sigRate } = coverage(
      (st) => expMean(st.stream('x'), 1),
      (st) => expMean(st.stream('y'), 1),
      0,
      E,
      10,
    );
    report.push(
      `(4) H0 unabhängig, n = 10: Überdeckung ${cov.toFixed(4)}, Anteil signifikant ${sigRate.toFixed(4)}`,
    );
    expect(Math.abs(cov - 0.95)).toBeLessThan(band);
    expect(sigRate).toBeCloseTo(1 - cov, 12);
  });

  it('H0 im Fabrikmodell: Engpassvariante gegen sich selbst mit disjunkten Strömen, 60 Versuche × n = 10 (Kurzlauf 1 h/3 h)', () => {
    const s = withExperiment(fewForklifts(short, 2), { warmUpS: 3600, runLengthS: 10_800 });
    const e = 60;
    const n = 10;
    const keys = ['throughputPerH', 'leadTimeMeanMin', 'stopShare', 'forklift.distanceKm'];
    const hits = new Map(keys.map((k) => [k, 0]));
    for (let k = 0; k < e; k++) {
      const a = Array.from({ length: n }, (_, r) => runReplication(s, 2026, k * n + r));
      const b = Array.from({ length: n }, (_, r) => ({
        ...runReplication(s, 2026, 500_000 + k * n + r),
        replication: k * n + r,
      }));
      const c = comparePaired(a, b);
      for (const key of keys) {
        const d = must(c[key], key).diff;
        if (d.low <= 0 && 0 <= d.high) hits.set(key, (hits.get(key) ?? 0) + 1);
      }
    }
    const bandE = coverageBand(0.95, e);
    for (const key of keys) {
      const cov = (hits.get(key) ?? 0) / e;
      report.push(
        `(4) Fabrik H0, ${key}: Überdeckung ${cov.toFixed(3)} (Soll 0,95 ± ${bandE.toFixed(3)})`,
      );
      expect(Math.abs(cov - 0.95)).toBeLessThan(bandE);
    }
  }, 300_000);
});

// ---------------------------------------------------------------- (5) Versuchsrahmen

describe('(5) Variante A übernimmt den Versuchsrahmen von B ohne Rückwirkung', () => {
  beforeEach(() => {
    configureComparisonStore({
      factory: fakeWorker,
      clock: () => 0,
      wallClock: () => 7,
      poolSize: () => 2,
    });
    useComparisonStore.getState().reset();
  });

  it('festgehaltene Kopie bleibt unverändert (tief eingefroren), A rechnet mit dem Rahmen von B, auch beim zweiten Start', async () => {
    const a0 = withExperiment(fewForklifts(short, 2), {
      seed: 1,
      replications: 2,
      warmUpS: 0,
      runLengthS: 3600,
    });
    const snapshot = JSON.stringify(a0);
    useComparisonStore.getState().capture(a0);
    const base = must(useComparisonStore.getState().baseline, 'Variante A');
    deepFreeze(base.scenario);
    // Änderungen am Original nach dem Festhalten wirken nicht auf A
    a0.experiment.seed = 999;
    must(a0.fleet[0], 'Fahrzeug').id = 'X';

    for (const frame of [
      { seed: 303, replications: 4, warmUpS: 3600, runLengthS: 10_800 },
      { seed: 7, replications: 3, warmUpS: 1800, runLengthS: 7200 },
    ]) {
      const b = deepFreeze(withExperiment(changes.dispatch(fewForklifts(short, 2)), frame));
      const done = settled();
      useComparisonStore.getState().start(b, 2);
      await done;
      const s = useComparisonStore.getState();
      expect(s.status, s.error).toBe('done');
      expect(s.baseline).toBe(base);
      expect(JSON.stringify(s.baseline?.scenario)).toBe(snapshot);
      expect(s.baseline?.scenario.experiment).toEqual({
        seed: 1,
        replications: 2,
        warmUpS: 0,
        runLengthS: 3600,
      });
      expect(s.config).toMatchObject(frame);
      const aWithFrame = withExperiment(JSON.parse(snapshot) as Scenario, frame);
      const aOwnFrame = JSON.parse(snapshot) as Scenario;
      expect(s.runsA.length).toBe(frame.replications);
      for (let r = 0; r < frame.replications; r++) {
        const direct = runReplication(aWithFrame, frame.seed, r);
        const x = must(s.runsA[r], `A${String(r)}`);
        expect(x.eventLogHash).toBe(direct.eventLogHash);
        expect(x.kpis).toEqual(direct.kpis);
        // Gegenprobe: mit dem eigenen Rahmen von A entstünde ein anderer Lauf
        expect(x.eventLogHash).not.toBe(runReplication(aOwnFrame, frame.seed, r).eventLogHash);
        expect(must(s.runsB[r], `B${String(r)}`).eventLogHash).toBe(
          runReplication(b, frame.seed, r).eventLogHash,
        );
      }
    }
  });
});
