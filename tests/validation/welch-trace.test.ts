import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { Xoshiro128ss } from '../../src/sim/core/rng';
import { runReplication, type ReplicationResult } from '../../src/sim/experiment/batch';
import { runPool, type BatchWorkerLike } from '../../src/sim/experiment/pool';
import type { FactoryModel, RunResult } from '../../src/sim/model/factory-model';
import { seriesInterval } from '../../src/sim/model/series';
import type { FromBatchWorker, ToBatchWorker } from '../../src/sim/worker/batch-protocol';
import { BatchRunner } from '../../src/sim/worker/batch-runner';
import {
  defaultWindow,
  observations,
  settleTime,
  welch,
  welchMovingAverage,
} from '../../src/ui/welch';
import {
  DET_TOL,
  c,
  deterministicScenario,
  kpi,
  lineOnly,
  must,
  newModel,
  relErr,
} from './support/factory-reference';
import { loadDemoV1, referenceBase, withoutFailures } from './support/logistics-reference';

/**
 * Prüflauf 20 (US-307, A-59, A-69): Reihe `done:` und Welch-Verfahren, unabhängig von
 * `src/sim/model/factory-model.test.ts`, `tests/validation/series-exactness.test.ts` und
 * `src/ui/welch.test.ts`.
 *
 * (a) Exaktheit: Jeder Rasterwert `done:<Linie>` = Zahl der Einheiten, die die Linie bis zum
 *     letzten verarbeiteten Ereignis mit t ≤ g verlassen haben. Referenz ist eine eigene Zählung
 *     nach jedem Einzelereignis über die Einheitennummern in Warteschlange, Puffern und Stationen
 *     (nicht über `finishedTotal`).
 * (b) Konsistenz mit `finishedUnits` je Linie im halboffenen Zeitraum [W, E):
 *     finishedUnits = done(E−) − done(W−). Der Rasterwert bei W ist rechtsstetig (enthält
 *     Fertigmeldungen genau bei W), der Endwert ist done(E−) (endOfRun hat Vorrang).
 * (c) Analytischer Referenzfall: deterministische getaktete Linie mit n Stationen, Takt T, Raster
 *     Δ = k · T. Erste Fertigmeldung bei n · T, danach Ausbringung je Intervall Δ / T.
 * (d) Welch-Formeln (Law 2015, Abschn. 9.5.1) gegen eine eigene Umsetzung; Beobachtungen aus der
 *     unabhängigen Zählung.
 * (e) Reproduzierbarkeit des Trace über Batch-Worker und Pool: gleiche (seed, r) → gleicher Trace.
 *
 * Interne Felder werden nur lesend verwendet (wie V-9).
 */

interface UnitRef {
  readonly id: number;
}
interface LineView {
  readonly spec: { readonly id: string };
  readonly stations: readonly { readonly unit: UnitRef | undefined }[];
  readonly buffers: readonly (readonly UnitRef[])[];
  readonly queue: readonly UnitRef[];
}

const linesOf = (m: FactoryModel) => (m as unknown as { lines: readonly LineView[] }).lines;

interface DonePoint {
  readonly t: number;
  readonly done: ReadonlyMap<string, number>;
}

/** Einzelschrittlauf; nach jedem Ereignis Zahl der Einheiten, die die Linie verlassen haben. */
function traceDone(s: Scenario, seed: number, rep: number): { pts: DonePoint[]; r: RunResult } {
  const m = newModel(s, seed, rep);
  const ever = new Map<string, Set<number>>();
  const look = (): DonePoint => {
    const done = new Map<string, number>();
    for (const l of linesOf(m)) {
      const cur = new Set<number>();
      for (const u of l.queue) cur.add(u.id);
      for (const b of l.buffers) for (const u of b) cur.add(u.id);
      for (const st of l.stations) if (st.unit) cur.add(st.unit.id);
      let seen = ever.get(l.spec.id);
      if (!seen) {
        seen = new Set();
        ever.set(l.spec.id, seen);
      }
      for (const id of cur) seen.add(id);
      done.set(l.spec.id, seen.size - cur.size);
    }
    return { t: m.sim.now, done };
  };
  const pts: DonePoint[] = [look()];
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    pts.push(look());
  }
  return { pts, r: m.results() };
}

/** Index des letzten Spurpunkts mit t ≤ g bzw. t < g. */
function lastIndex(pts: readonly DonePoint[], g: number, strict = false): number {
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const t = must(pts[mid], 'Spur').t;
    if (strict ? t < g : t <= g) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const doneAt = (pts: readonly DonePoint[], line: string, g: number, strict = false) =>
  must(must(pts[lastIndex(pts, g, strict)], 'Spur').done.get(line), line);

const H = 3600;

/** Demo v1 mit Kalender, Störungen und Material, verkürzt. */
function shortV1(warmUpS: number, runLengthS: number): Scenario {
  const s = loadDemoV1();
  s.experiment = { ...s.experiment, warmUpS, runLengthS };
  return s;
}

/** Zwei synchrone Linien (Takt 72 s / 90 s), W = 3600 s und E = 39 600 s liegen auf Taktenden beider Linien. */
function twoLines(): Scenario {
  const s = referenceBase();
  s.bom = [];
  const l0 = must(s.lines[0], 'Linie');
  for (const st of l0.stations) st.processTimeS = c(60);
  const l1 = structuredClone(l0);
  l1.id = 'L-2';
  l1.taktTimeS = 90;
  l1.stations = [
    { ...structuredClone(must(l0.stations[0], 'ST-010')), id: 'X-010', processTimeS: c(45) },
    { ...structuredClone(must(l0.stations[1], 'ST-020')), id: 'X-020', processTimeS: c(81) },
  ];
  s.lines.push(l1);
  s.experiment = { ...s.experiment, warmUpS: 3600, runLengthS: 36_000 };
  return s;
}

/** Asynchrone Linie mit Poisson-Ankünften, exponentiellen Zeiten und Störung an Station 2. */
function asyncFailure(): Scenario {
  const ex = (mean: number) => ({ kind: 'exponential' as const, mean });
  const s = lineOnly([60, 50, 40], 'asynchronous', {
    interArrival: ex(120),
    processTimes: [ex(60), ex(50), ex(40)],
    buffers: [5, 5],
    warmUpS: 2 * H,
    runLengthS: 10 * H,
  });
  must(must(s.lines[0], 'Linie').stations[1], 'Station 2').failure = {
    mtbfS: ex(3600),
    mttrS: ex(300),
  };
  return s;
}

/**
 * Demo v1 ohne Störungen und ohne Material, mit Kalender (Pausen, Schichtwechsel): W wird auf eine
 * Fertigmeldung nach der ersten Pause gelegt, die zugleich auf einem Rasterpunkt liegt.
 */
function calendarOnW(): Scenario {
  const E = 12 * H;
  const base = withoutFailures(structuredClone(loadDemoV1()));
  base.bom = [];
  for (const st of must(base.lines[0], 'Linie').stations) st.processTimeS = c(60);
  const probe = structuredClone(base);
  probe.experiment = { ...probe.experiment, warmUpS: 0, runLengthS: E };
  const { pts } = traceDone(probe, 1, 0);
  const line = must(base.lines[0], 'Linie').id;
  const dt = seriesInterval(E);
  let W: number | undefined;
  for (let i = 1; i < pts.length; i++) {
    const p = must(pts[i], 'Spur');
    const q = must(pts[i - 1], 'Spur');
    if (p.t < 3 * H || p.t > 8 * H || p.t % dt !== 0) continue;
    if ((p.done.get(line) ?? 0) > (q.done.get(line) ?? 0)) {
      W = p.t;
      break;
    }
  }
  const s = structuredClone(base);
  const w = must(W, 'Fertigmeldung auf einem Rasterpunkt');
  s.experiment = { ...s.experiment, warmUpS: w, runLengthS: E - w };
  return s;
}

/**
 * Deterministische getaktete Linie: n = 7 Stationen (t = 100 s), Takt T = 150 s, Raster
 * Δ = 600 s = 4 T (E = 360 000 s), kein Kalender, keine Störungen, keine Stückliste.
 */
const N = 7;
const T = 150;
function taktLine(runLengthS = 356_400): Scenario {
  const s = lineOnly(
    Array.from({ length: N }, () => 100),
    'synchronous',
    { warmUpS: H, runLengthS },
  );
  must(s.lines[0], 'Linie').taktTimeS = T;
  return s;
}

const exactCases: readonly { name: string; s: () => Scenario; seed: number; rep: number }[] = [
  {
    name: 'Demo v1 (Kalender, Störungen, Fehlteile), W = 3,5 h, R = 6 h',
    s: () => shortV1(12_600, 6 * H),
    seed: 2026,
    rep: 1,
  },
  { name: 'Zwei Linien, Ereignisse genau auf W und E', s: twoLines, seed: 1, rep: 0 },
  { name: 'Asynchron mit Störung', s: asyncFailure, seed: 2026, rep: 0 },
  { name: 'Kalender, Fertigmeldung genau auf W', s: calendarOnW, seed: 1, rep: 0 },
  {
    name: 'Demo v0 deterministisch',
    s: () => deterministicScenario({ runLengthS: 6 * H }),
    seed: 1,
    rep: 0,
  },
];

describe('Prüflauf 20 (a)/(b): Reihe done: exakt und konsistent mit finishedUnits', () => {
  it.each(exactCases)('$name', ({ s: mk, seed, rep }) => {
    const s = mk();
    const W = s.experiment.warmUpS;
    const E = W + s.experiment.runLengthS;
    const { pts, r } = traceDone(s, seed, rep);
    const { t, values } = r.series;
    const report: string[] = [];
    s.lines.forEach((line, li) => {
      const done = must(values[`done:${line.id}`], `done:${line.id}`);
      expect(done.length).toBe(t.length);
      // (a) jeder Rasterwert exakt
      t.forEach((g, i) => {
        expect(done[i], `done:${line.id} bei t=${String(g)}`).toBe(doneAt(pts, line.id, g));
      });
      expect(done[0]).toBe(doneAt(pts, line.id, 0));
      for (let i = 1; i < done.length; i++)
        expect(must(done[i], 'd')).toBeGreaterThanOrEqual(must(done[i - 1], 'd'));
      // (b) [W, E): finishedUnits = done(E−) − done(W−); Endwert = done(E−)
      const p = li === 0 ? '' : `${line.id}.`;
      const finished = kpi(r, `${p}finishedUnits`);
      const beforeW = doneAt(pts, line.id, W, true);
      const beforeE = doneAt(pts, line.id, E, true);
      expect(finished, `${line.id} finishedUnits`).toBe(beforeE - beforeW);
      expect(done[done.length - 1], `${line.id} Endwert = done(E−)`).toBe(beforeE);
      const atW = W === 0 ? 0 : doneAt(pts, line.id, W) - beforeW;
      const iW = t.indexOf(W);
      if (iW >= 0) {
        // Rasterwert bei W rechtsstetig: Zuwachs aus dem Raster = finishedUnits − Fertigmeldungen genau bei W
        expect(must(done[done.length - 1], 'E') - must(done[iW], 'W')).toBe(finished - atW);
      }
      report.push(
        `${line.id}: finishedUnits ${String(finished)}, done(W−) ${String(beforeW)}, Fertigmeldungen genau bei W ${String(atW)}`,
      );
    });
    console.info(`[P20 a/b] ${String(t.length)} Rasterpunkte; ${report.join('; ')}`);
  });

  it('Grenzfall tritt auf: Fertigmeldung genau bei W in beiden Linien und im Kalenderfall', () => {
    for (const s of [twoLines(), calendarOnW()]) {
      const W = s.experiment.warmUpS;
      const { pts } = traceDone(s, 1, 0);
      for (const line of s.lines)
        expect(doneAt(pts, line.id, W) - doneAt(pts, line.id, W, true), line.id).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------- (c) analytischer Referenzfall

/** done(g) der deterministischen Taktlinie: Takte bei k · T, Fertigmeldung ab k = n. */
const doneRef = (g: number) => Math.max(0, Math.floor(g / T) - N + 1);

describe('Prüflauf 20 (c): deterministische getaktete Linie', () => {
  it('Rasterwerte done und wip = analytische Treppenfunktion (alle Punkte vor E)', () => {
    const s = taktLine();
    const tr = must(runReplication(s, 1, 0).trace, 'Trace');
    const E = s.experiment.warmUpS + s.experiment.runLengthS;
    expect(tr.intervalS).toBe(4 * T);
    tr.t.forEach((g, i) => {
      if (g === E) return;
      expect(tr.done[i], `done bei ${String(g)}`).toBe(doneRef(g));
      expect(tr.wip[i], `wip bei ${String(g)}`).toBe(Math.min(N, Math.floor(g / T) + 1));
    });
  });

  it('Anlauf: erste Fertigmeldung genau bei n · T', () => {
    const { pts } = traceDone(taktLine(36_000), 1, 0);
    const first = pts.find((p) => (p.done.get('L-CP') ?? 0) > 0);
    expect(must(first, 'erste Fertigmeldung').t).toBe(N * T);
  });

  it('Ausbringung je Intervall = Δ / T nach dem Anlauf, auch im letzten Intervall', () => {
    const s = taktLine();
    const E = s.experiment.warmUpS + s.experiment.runLengthS;
    const tr = must(runReplication(s, 1, 0).trace, 'Trace');
    const o = observations(tr, 'throughput');
    const full = 3600 / T;
    const expected = o.t.map(
      (g) => ((doneRef(g) - doneRef(g - tr.intervalS)) / tr.intervalS) * 3600,
    );
    // Anlauf: Intervall 1 leer, Intervall 2 mit 2 von 4 Einheiten, ab Intervall 3 voll
    expect(expected.slice(0, 3)).toEqual([0, full / 2, full]);
    // alle Intervalle außer dem letzten exakt
    expect(o.y.slice(0, -1)).toEqual(expected.slice(0, -1));
    console.info(
      `[P20 c] Δ = ${String(tr.intervalS)} s, m = ${String(o.y.length)}, letztes Intervall (${String(E - tr.intervalS)}, ${String(E)}]: ` +
        `erwartet ${String(expected[expected.length - 1])}/h, simuliert ${String(o.y[o.y.length - 1])}/h`,
    );
    // Referenz: Ausbringung im letzten ausgewerteten Intervall = Δ / T; das Intervall, das bei E
    // endet, entfällt (Korrektur V-29)
    expect(o.y[o.y.length - 1]).toBe(full);
    expect(o.t[o.t.length - 1]).toBe(E - tr.intervalS);
  });

  it('verkürztes letztes Intervall entfällt (E nicht auf dem Raster)', () => {
    const s = taktLine(356_400 - 77);
    const tr = must(runReplication(s, 1, 0).trace, 'Trace');
    const o = observations(tr, 'throughput');
    const E = s.experiment.warmUpS + s.experiment.runLengthS;
    expect(tr.t[tr.t.length - 1]).toBe(E);
    expect(o.t[o.t.length - 1]).toBe(Math.floor(E / tr.intervalS) * tr.intervalS);
    expect(o.y.every((y, i) => i < 2 || y === 3600 / T)).toBe(true);
  });

  it('Welch über 10 Replikationen: Mittel = Einzelwerte, geglätteter Verlauf erreicht 3600/T', () => {
    const s = taktLine(356_400 - 77);
    const reps = Array.from({ length: 10 }, (_x, r) => runReplication(s, 2026, r));
    const res = must(
      welch(
        reps.map((x) => x.trace),
        'throughput',
      ),
      'Welch',
    );
    const full = 3600 / T;
    expect(res.replications).toBe(10);
    expect(res.window).toBe(defaultWindow(res.mean.length));
    expect(res.mean.slice(2).every((y) => y === full)).toBe(true);
    // Randbereich: Ȳ_i(w) = 24 − 36/(2i − 1) für 2 ≤ i ≤ w (Y_1 = 0, Y_2 = 12, sonst 24)
    for (let i = 2; i <= res.window; i++)
      expect(
        relErr(must(res.smooth[i - 1], 'smooth'), full - (1.5 * full) / (2 * i - 1)),
      ).toBeLessThanOrEqual(DET_TOL);
    // Lesehilfe mit Toleranzband μ ± max(2s; 5 % μ) (UI-Review US-307 H1): μ = 24/h, s = 0, also
    // Band [22,8; 25,2]. Analytisch erster Index i mit Ȳ_i(w) ≥ 0,95 · 24 aus den Formeln für den
    // Randbereich (24 − 36/(2i − 1)) bzw. das volle Fenster ((2w + 1) · 24 − 36)/(2w + 1).
    const analytic = (i: number) =>
      i <= res.window ? full - 36 / (2 * i - 1) : full - 36 / (2 * res.window + 1);
    let iRef = 1;
    while (analytic(iRef) < 0.95 * full - 1e-12) iRef++;
    const reading = settleTime(res);
    expect(reading.kind).toBe('settled');
    if (reading.kind !== 'settled') throw new Error('Lesehilfe fehlt');
    const settle = reading;
    expect(settle.t).toBe(iRef * 4 * T);
    console.info(
      `[P20 c] Welch: w = ${String(res.window)}, m = ${String(res.mean.length)}, Lesehilfe ${String(settle.t)} s, Bereich [${String(settle.lo)}; ${String(settle.hi)}]`,
    );
  });
});

// ---------------------------------------------------------------- (d) Welch-Formeln

/** Eigene Umsetzung von Law (2015), Abschn. 9.5.1, Schritt 3, Indizes 1-basiert. */
function lawMovingAverage(Y: readonly number[], w: number): number[] {
  const m = Y.length;
  const y = (i: number) => must(Y[i - 1], `Y_${String(i)}`);
  const out: number[] = [];
  for (let i = 1; i <= m - w; i++) {
    let sum = 0;
    if (i >= w + 1) {
      for (let s = -w; s <= w; s++) sum += y(i + s);
      out.push(sum / (2 * w + 1));
    } else {
      for (let s = -(i - 1); s <= i - 1; s++) sum += y(i + s);
      out.push(sum / (2 * i - 1));
    }
  }
  return out;
}

describe('Prüflauf 20 (d): Welch-Formeln und Beobachtungen', () => {
  it('gleitender Mittelwert = eigene Umsetzung nach Law, 200 Zufallsvektoren, alle w ≤ m/4', () => {
    const rng = Xoshiro128ss.fromSeed(20);
    let n = 0;
    for (let k = 0; k < 200; k++) {
      const m = 4 + (rng.nextUint32() % 120);
      const Y = Array.from({ length: m }, () => rng.nextFloat() * 100 - 20);
      for (let w = 1; w <= Math.floor(m / 4); w++) {
        const a = welchMovingAverage(Y, w);
        const b = lawMovingAverage(Y, w);
        expect(a.length).toBe(m - w);
        a.forEach((v, i) => {
          expect(relErr(v, must(b[i], 'Law'))).toBeLessThanOrEqual(DET_TOL);
        });
        n++;
      }
    }
    console.info(`[P20 d] ${String(n)} Kombinationen (m, w) geprüft`);
  });

  it('Demo v1, 10 Replikationen über runReplication: Ȳ_i und Ȳ_i(w) aus unabhängiger Zählung', () => {
    const s = shortV1(2 * H, 6 * H);
    const reps = Array.from({ length: 10 }, (_x, r) => runReplication(s, 2026, r));
    const line = must(s.lines[0], 'Linie').id;
    const refY: number[][] = [];
    const refWip: number[][] = [];
    let grid: readonly number[] = [];
    for (let r = 0; r < 10; r++) {
      const { pts, r: res } = traceDone(s, 2026, r);
      expect(res.eventLogHash).toBe(must(reps[r], 'rep').eventLogHash);
      grid = res.series.t;
      const dt = res.series.intervalS;
      const y: number[] = [];
      for (let i = 1; i < grid.length; i++) {
        const g1 = must(grid[i], 'g');
        const g0 = must(grid[i - 1], 'g');
        if (g1 - g0 !== dt) continue;
        y.push(((doneAt(pts, line, g1) - doneAt(pts, line, g0)) / dt) * 3600);
      }
      refY.push(y);
      refWip.push(observations(must(reps[r]?.trace, 'Trace'), 'wip').y);
    }
    const full = must(refY[0], 'Y').length;
    const res = must(
      welch(
        reps.map((x) => x.trace),
        'throughput',
      ),
      'Welch',
    );
    // Alle vollen Intervalle; zulässig ist nur, das Intervall bis zum Laufende E wegzulassen (V-29)
    const m = res.mean.length;
    const E = s.experiment.warmUpS + s.experiment.runLengthS;
    expect(m === full || (m === full - 1 && grid[grid.length - 1] === E)).toBe(true);
    expect(res.t).toEqual(grid.slice(1, m + 1));
    const meanRef = Array.from(
      { length: m },
      (_x, i) => refY.reduce((a, y) => a + must(y[i], 'y'), 0) / 10,
    );
    res.mean.forEach((v, i) => {
      expect(relErr(v, must(meanRef[i], 'Ȳ'))).toBeLessThanOrEqual(DET_TOL);
    });
    const smoothRef = lawMovingAverage(meanRef, res.window);
    res.smooth.forEach((v, i) => {
      expect(relErr(v, must(smoothRef[i], 'Ȳ(w)'))).toBeLessThanOrEqual(DET_TOL);
    });
    // Umlaufbestand: Beobachtung = Rasterwert am Intervallende
    const wipRes = must(
      welch(
        reps.map((x) => x.trace),
        'wip',
      ),
      'Welch wip',
    );
    wipRes.mean.forEach((v, i) => {
      const ref = refWip.reduce((a, y) => a + must(y[i], 'wip'), 0) / 10;
      expect(relErr(v, ref)).toBeLessThanOrEqual(DET_TOL);
    });
    console.info(
      `[P20 d] Demo v1: m = ${String(m)}, w = ${String(res.window)}, Ȳ(w) am Ende ${must(res.smooth[res.smooth.length - 1], 's').toFixed(3)}/h`,
    );
  });

  it('Fensterbreite: welch() hält 1 ≤ w ≤ m/4 ein, sofern m ≥ 4', () => {
    const tr = (n: number) => ({
      intervalS: 60,
      t: Array.from({ length: n + 1 }, (_x, i) => i * 60),
      done: Array.from({ length: n + 1 }, (_x, i) => i),
      wip: Array.from({ length: n + 1 }, () => 1),
    });
    for (const n of [5, 8, 40, 100, 400, 599]) {
      for (const w of [undefined, 1, 5, 50, 1000]) {
        const res = must(welch([tr(n)], 'throughput', w), 'Welch');
        const m = res.mean.length;
        expect(m).toBeGreaterThanOrEqual(n - 1);
        expect(res.window).toBeLessThanOrEqual(m / 4);
        expect(res.window).toBeGreaterThanOrEqual(1);
        expect(res.smooth.length).toBe(m - res.window);
      }
    }
  });
});

// ---------------------------------------------------------------- (e) Reproduzierbarkeit

function asyncWorker(delay: () => number): BatchWorkerLike {
  let queue = Promise.resolve();
  const w: BatchWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(msg: ToBatchWorker) {
      const copy = structuredClone(msg);
      const ms = delay();
      queue = queue
        .then(() => new Promise<void>((res) => setTimeout(res, ms)))
        .then(() => {
          runner.handle(copy);
        });
    },
    terminate() {
      /* nichts */
    },
  };
  const runner = new BatchRunner((m: FromBatchWorker) => {
    w.onmessage?.({ data: structuredClone(m) });
  });
  return w;
}

describe('Prüflauf 20 (e): Trace reproduzierbar über Worker und Pool', () => {
  const s = shortV1(2 * H, 6 * H);

  it('runReplication = traceOf(Einzellauf) = Batch-Worker (strukturiert geklont), Reihenfolge beliebig', () => {
    const msgs: FromBatchWorker[] = [];
    const batch = new BatchRunner((m) => msgs.push(structuredClone(m)));
    batch.handle({ type: 'init', scenario: structuredClone(s) });
    const order = [3, 0, 7, 3, 1, 0];
    for (const r of order) batch.handle({ type: 'rep', seed: 2026, replication: r });
    order.forEach((r, k) => {
      const m = must(msgs[k], 'Antwort');
      if (m.type !== 'rep') throw new Error(m.message);
      const direct = runReplication(s, 2026, r);
      const single = newModel(s, 2026, r).run();
      expect(m.result.trace).toEqual(direct.trace);
      expect(direct.trace?.t).toEqual(single.series.t);
      expect(direct.trace?.done).toEqual(single.series.values['done:L-CP']);
      expect(direct.trace?.wip).toEqual(single.series.values['wip:L-CP']);
    });
    // unterschiedliche r → unterschiedliche Verläufe
    expect(runReplication(s, 2026, 0).trace?.done).not.toEqual(
      runReplication(s, 2026, 1).trace?.done,
    );
  });

  it('Pool mit 1, 3 und 8 Workern und zufälliger Fertigstellungsreihenfolge: gleiche Traces', async () => {
    const n = 6;
    const seq: ReplicationResult[] = Array.from({ length: n }, (_x, r) =>
      runReplication(s, 2026, r),
    );
    for (const [size, delaySeed] of [
      [1, 1],
      [3, 2],
      [8, 3],
    ] as const) {
      const rng = Xoshiro128ss.fromSeed(delaySeed);
      const res = await runPool({
        scenario: s,
        seed: 2026,
        replications: n,
        size,
        createWorker: () => asyncWorker(() => rng.nextUint32() % 20),
      }).done;
      expect(res.map((x) => x.trace)).toEqual(seq.map((x) => x.trace));
      expect(
        welch(
          res.map((x) => x.trace),
          'throughput',
        ),
      ).toEqual(
        welch(
          seq.map((x) => x.trace),
          'throughput',
        ),
      );
    }
  });

  it('Trace gehört zur ersten Linie', () => {
    const tl = twoLines();
    const r = runReplication(tl, 1, 0);
    const single = newModel(tl, 1, 0).run();
    expect(r.trace?.done).toEqual(single.series.values['done:L-CP']);
    expect(r.trace?.done).not.toEqual(single.series.values['done:L-2']);
  });
});
