import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { RngStreams, Xoshiro128ss } from '../../src/sim/core/rng';
import { runReplication, type ReplicationResult } from '../../src/sim/experiment/batch';
import {
  PoolCancelled,
  runPool,
  summarizeReplications,
  type BatchWorkerLike,
  type PoolProgress,
} from '../../src/sim/experiment/pool';
import { FactoryModel, type RunResult } from '../../src/sim/model/factory-model';
import type { FromBatchWorker, ToBatchWorker } from '../../src/sim/worker/batch-protocol';
import { BatchRunner } from '../../src/sim/worker/batch-runner';
import type { FromWorker } from '../../src/sim/worker/protocol';
import { SimRunner, type Clock } from '../../src/sim/worker/runner';
import { loadDemoV1 } from './support/logistics-reference';

/**
 * Prüflauf 15: Replikationsversuch im Worker-Pool (US-302).
 *
 * (1) Reproduzierbarkeit: Pool-Ergebnis unabhängig von Pool-Größe und Fertigstellungsreihenfolge;
 *     Replikation 0 gleich dem Einzellauf im sim.worker (SimRunner), auch bei Zeitscheiben.
 * (2) Unabhängigkeit der Zufallszahlenströme über die Replikationen.
 * (3) t-Konfidenzintervall aus summarizeReplications gegen eine unabhängige Referenzrechnung
 *     (geschlossene Form der t-Verteilung, A&S 26.7.3/26.7.4) für n = 2, 10, 100.
 * (4) Löschung der Einschwingphase: Kennzahlen je Replikation beziehen sich nur auf [W, Ende).
 *     Referenz ist derselbe Stichprobenpfad ohne Einschwingphase (W = 0, Laufdauer W + L,
 *     gleiche Ströme): Kennzahl[W, Ende) = kumuliert(Ende) − kumuliert(W).
 * (5) Randfälle im Pool: Fehler in einer Replikation, Abbruch im Lauf, n < Pool-Größe.
 */

const REL_TOL = 1e-9;

function relErr(actual: number, expected: number): number {
  if (expected === 0) return Math.abs(actual);
  return Math.abs(actual - expected) / Math.abs(expected);
}

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`${what} fehlt`);
  return v;
}

function withExperiment(s: Scenario, warmUpS: number, runLengthS: number): Scenario {
  const c = structuredClone(s);
  c.experiment = { ...c.experiment, warmUpS, runLengthS };
  return c;
}

const demo = loadDemoV1();
/** Kurzlauf für die Pool-Prüfungen: 2 h Einschwingen, 6 h Auswertung. */
const short = withExperiment(demo, 7200, 21_600);

// ---------------------------------------------------------------- Hilfen: Worker-Attrappen

/** Manuelle Uhr wie im sim.worker-Test: Zeitgeber laufen erst mit `advance`. */
class ManualClock implements Clock {
  t = 0;
  private timers: { at: number; cb: () => void }[] = [];
  now() {
    return this.t;
  }
  setTimer(cb: () => void, ms: number) {
    this.timers.push({ at: this.t + ms, cb });
  }
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.cb();
    }
    this.t = end;
  }
  get pending() {
    return this.timers.length;
  }
}

/** Einzellauf über die Worker-Logik des sim.worker; liefert das `finished`-Ergebnis. */
function singleRun(
  scenario: unknown,
  mode: 'runToEnd' | 'sliced',
  opts: { seed?: number; replication?: number } = {},
): RunResult {
  const msgs: FromWorker[] = [];
  const clock = new ManualClock();
  const runner = new SimRunner((m) => msgs.push(m), clock);
  // postMessage klont strukturiert
  runner.handle({ type: 'init', scenario: structuredClone(scenario), ...opts });
  if (mode === 'runToEnd') {
    runner.handle({ type: 'runToEnd' });
  } else {
    for (let i = 0; i < 25; i++) runner.handle({ type: 'step' });
    runner.handle({ type: 'run', speed: 1000 });
    let guard = 0;
    while (!msgs.some((m) => m.type === 'finished') && guard++ < 1_000_000) {
      clock.advance(33);
      if (guard % 97 === 0) {
        runner.handle({ type: 'pause' });
        runner.handle({ type: 'step' });
        runner.handle({ type: 'run', speed: 1000 });
      }
    }
  }
  const err = msgs.find((m) => m.type === 'error');
  if (err) throw new Error(`Einzellauf meldet Fehler: ${err.message}`);
  const fin = msgs.find((m) => m.type === 'finished');
  if (fin?.type !== 'finished') throw new Error('Einzellauf ohne Ergebnis');
  return fin.result;
}

/**
 * Asynchroner Batch-Worker über den echten BatchRunner mit strukturiertem Klonen. Wie ein Web
 * Worker arbeitet er die Nachrichten in Eingangsreihenfolge ab (FIFO); die zufällige
 * Bearbeitungsdauer je Auftrag erzeugt eine von der Vergabe abweichende Fertigstellungsreihenfolge.
 */
function asyncWorker(opts: {
  delay?: () => number;
  log?: number[];
  completed?: number[];
  terminated?: { n: number };
  intercept?: (msg: ToBatchWorker) => FromBatchWorker | undefined;
}): BatchWorkerLike {
  let alive = true;
  let queue = Promise.resolve();
  const w: BatchWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(msg: ToBatchWorker) {
      if (!alive) return;
      if (msg.type === 'rep') opts.log?.push(msg.replication);
      const copy = structuredClone(msg);
      const ms = opts.delay?.() ?? 0;
      queue = queue
        .then(() => new Promise<void>((res) => setTimeout(res, ms)))
        .then(() => {
          if (!alive) return;
          const forced = opts.intercept?.(copy);
          if (forced) {
            w.onmessage?.({ data: forced });
            return;
          }
          runner.handle(copy);
        });
    },
    terminate() {
      if (alive && opts.terminated) opts.terminated.n++;
      alive = false;
    },
  };
  const runner = new BatchRunner((m) => {
    if (!alive) return;
    if (m.type === 'rep') opts.completed?.push(m.result.replication);
    w.onmessage?.({ data: structuredClone(m) });
  });
  return w;
}

const settleWithin = <T>(p: Promise<T>, ms: number) =>
  Promise.race([
    p.then(
      (v) => ({ state: 'resolved' as const, v }),
      (e: unknown) => ({ state: 'rejected' as const, e }),
    ),
    new Promise<{ state: 'pending' }>((res) =>
      setTimeout(() => {
        res({ state: 'pending' });
      }, ms),
    ),
  ]);

// ---------------------------------------------------------------- (1) Reproduzierbarkeit

describe('(1) Reproduzierbarkeit des Replikationsversuchs', () => {
  it('Replikation 0 (Demo v1, volle Laufdauer) = Einzellauf im sim.worker', () => {
    const { seed } = demo.experiment;
    const rep = runReplication(demo, seed, 0);
    const viaRunToEnd = singleRun(demo, 'runToEnd');
    const viaSlices = singleRun(demo, 'sliced');
    for (const single of [viaRunToEnd, viaSlices]) {
      expect(single.eventLogHash).toBe(rep.eventLogHash);
      expect(single.eventCount).toBe(rep.eventCount);
      expect(single.kpis).toEqual(rep.kpis);
    }
    console.info(
      `[US-302] Rep. 0 = Einzellauf: Hash ${rep.eventLogHash}, ${String(rep.eventCount)} Ereignisse, ${String(Object.keys(rep.kpis).length)} Kennzahlen`,
    );
  });

  it('Einzellauf mit expliziter Replikation r = Replikation r im Batch-Worker', () => {
    for (const [seed, r] of [
      [7, 3],
      [2026, 9],
      [-5, 1],
    ] as const) {
      const single = singleRun(short, 'runToEnd', { seed, replication: r });
      const msgs: FromBatchWorker[] = [];
      const batch = new BatchRunner((m) => msgs.push(m));
      batch.handle({ type: 'init', scenario: structuredClone(short) });
      batch.handle({ type: 'rep', seed, replication: r });
      const m = must(msgs[0], 'Antwort');
      if (m.type !== 'rep') throw new Error(m.message);
      expect(m.result.replication).toBe(r);
      expect(m.result.eventLogHash).toBe(single.eventLogHash);
      expect(m.result.eventCount).toBe(single.eventCount);
      expect(m.result.kpis).toEqual(single.kpis);
    }
  });

  it('Pool: Ergebnis unabhängig von Pool-Größe und Fertigstellungsreihenfolge', async () => {
    const n = 8;
    const seq = Array.from({ length: n }, (_, r) => runReplication(short, 2026, r));
    let outOfOrder = 0;
    for (const [size, delaySeed] of [
      [1, 1],
      [2, 2],
      [3, 3],
      [5, 4],
      [8, 5],
      [16, 6],
    ] as const) {
      const rng = Xoshiro128ss.fromSeed(delaySeed);
      const completed: number[] = [];
      const res = await runPool({
        scenario: short,
        seed: 2026,
        replications: n,
        size,
        createWorker: () => asyncWorker({ delay: () => rng.nextUint32() % 25, completed }),
      }).done;
      expect(res.map((r) => r.replication)).toEqual(seq.map((r) => r.replication));
      expect(res.map((r) => r.eventLogHash)).toEqual(seq.map((r) => r.eventLogHash));
      expect(res.map((r) => r.kpis)).toEqual(seq.map((r) => r.kpis));
      if (completed.some((r, i) => i > 0 && r < (completed[i - 1] ?? 0))) outOfOrder++;
      // Gleiche Ergebnisse ⇒ gleiches KI
      expect(summarizeReplications(res)).toEqual(summarizeReplications(seq));
    }
    // Die Prüfung ist nur aussagekräftig, wenn Replikationen tatsächlich außer der Reihe fertig wurden.
    expect(outOfOrder).toBeGreaterThan(0);
  });

  it('kein Zustand zwischen Replikationen im selben Worker; Szenario bleibt unverändert', () => {
    const before = JSON.stringify(short);
    const msgs: FromBatchWorker[] = [];
    const batch = new BatchRunner((m) => msgs.push(m));
    batch.handle({ type: 'init', scenario: short });
    for (const r of [4, 0, 3, 0, 1, 4]) batch.handle({ type: 'rep', seed: 11, replication: r });
    const hash = (i: number) => {
      const m = must(msgs[i], 'Antwort');
      if (m.type !== 'rep') throw new Error(m.message);
      return m.result.eventLogHash;
    };
    expect(hash(1)).toBe(hash(3));
    expect(hash(0)).toBe(hash(5));
    // Frisches Modell in Rückwärtsreihenfolge liefert dieselben Hashes
    expect(runReplication(short, 11, 4).eventLogHash).toBe(hash(0));
    expect(runReplication(short, 11, 0).eventLogHash).toBe(hash(1));
    expect(JSON.stringify(short)).toBe(before);
    // runReplication selbst verändert das übergebene Szenario nicht
    const frozen = structuredClone(short);
    runReplication(frozen, 11, 2);
    expect(JSON.stringify(frozen)).toBe(before);
  });
});

// ---------------------------------------------------------------- (2) Unabhängige Ströme

/** RngStreams mit Protokoll der angeforderten Quellen. */
class RecordingStreams extends RngStreams {
  readonly requested = new Map<string, number>();
  override stream(sourceId: string): Xoshiro128ss {
    this.requested.set(sourceId, (this.requested.get(sourceId) ?? 0) + 1);
    return super.stream(sourceId);
  }
}

describe('(2) Unabhängigkeit der Zufallszahlenströme über die Replikationen', () => {
  const rec = new RecordingStreams(demo.experiment.seed, 0);
  new FactoryModel(short, rec).run();
  const sources = [...rec.requested.keys()].sort();

  it('jede Quelle hat je Replikation einen eigenen, nicht wiederverwendeten Strom (r = 0 … 99)', () => {
    expect(sources.length).toBeGreaterThan(10);
    for (const seed of [demo.experiment.seed, 0, 1, -1]) {
      const starts = new Map<string, string>();
      for (let r = 0; r < 100; r++) {
        const streams = new RngStreams(seed, r);
        for (const id of sources) {
          const g = streams.stream(id);
          // 4 × 32 Bit Anfangsfolge kennzeichnet den Strom
          const key = [g.nextUint32(), g.nextUint32(), g.nextUint32(), g.nextUint32()].join(',');
          const prev = starts.get(key);
          if (prev !== undefined) throw new Error(`Strom ${id}/r${String(r)} = ${prev}`);
          starts.set(key, `${id}/r${String(r)}`);
        }
      }
      expect(starts.size).toBe(100 * sources.length);
    }
    console.info(
      `[US-302] ${String(sources.length)} Quellen × 100 Replikationen × 4 Seeds: alle Ströme verschieden`,
    );
  });

  it('kein Teilfolgen-Überlapp: 2 000 Werte je Strom, keine gemeinsamen 64-Bit-Fenster über r', () => {
    const seen = new Map<string, number>();
    const id = must(
      sources.find((s) => s.startsWith('process/')),
      'Bearbeitungszeitstrom',
    );
    for (let r = 0; r < 50; r++) {
      const g = new RngStreams(demo.experiment.seed, r).stream(id);
      let prev = g.nextUint32();
      for (let k = 0; k < 2000; k++) {
        const cur = g.nextUint32();
        const key = `${String(prev)},${String(cur)}`;
        const other = seen.get(key);
        if (other !== undefined && other !== r)
          throw new Error(`Überlapp r${String(r)}/r${String(other)}`);
        seen.set(key, r);
        prev = cur;
      }
    }
  });

  it('Gleichverteilte Ziehungen benachbarter Replikationen sind unkorreliert', () => {
    const N = 2000;
    const R = 100;
    for (const id of sources.filter((s) => /^(process|arrival|program)\//.test(s)).slice(0, 4)) {
      const u: number[][] = [];
      for (let r = 0; r < R; r++) {
        const g = new RngStreams(demo.experiment.seed, r).stream(id);
        u.push(Array.from({ length: N }, () => g.nextFloat()));
      }
      // Korrelation zwischen Replikation r und r + 1 an gleicher Position k (gepoolt)
      let sxy = 0;
      let m = 0;
      for (let r = 0; r + 1 < R; r++)
        for (let k = 0; k < N; k++) {
          sxy += ((u[r]?.[k] ?? 0) - 0.5) * ((u[r + 1]?.[k] ?? 0) - 0.5);
          m++;
        }
      const rho = sxy / m / (1 / 12);
      // unter H0: ρ̂ ~ N(0, 1/m); Grenze 4 σ
      expect(Math.abs(rho)).toBeLessThan(4 / Math.sqrt(m));
    }
  });

  it('Replikationen des Demos liefern verschiedene Pfade (keine Wiederverwendung im Modell)', () => {
    const hashes = new Set<string>();
    const tp: number[] = [];
    for (let r = 0; r < 10; r++) {
      const res = runReplication(short, demo.experiment.seed, r);
      hashes.add(res.eventLogHash);
      tp.push(must(res.kpis['finishedUnits'], 'finishedUnits'));
    }
    expect(hashes.size).toBe(10);
    expect(new Set(tp).size).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------- (3) t-Konfidenzintervall

/** t-Verteilungsfunktion in geschlossener Form für ganzzahlige ν (A&S 26.7.3, 26.7.4). */
function tCdfRef(t: number, nu: number): number {
  const theta = Math.atan(t / Math.sqrt(nu));
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  let a: number;
  if (nu % 2 === 1) {
    let sum = 0;
    let term = c;
    if (nu > 1) {
      sum = c;
      for (let k = 3; k <= nu - 2; k += 2) {
        term *= ((k - 1) / k) * c * c;
        sum += term;
      }
    }
    a = (2 / Math.PI) * (theta + s * sum);
  } else {
    let term = 1;
    let sum = 1;
    for (let k = 2; k <= nu - 2; k += 2) {
      term *= ((k - 1) / k) * c * c;
      sum += term;
    }
    a = s * sum;
  }
  return 0.5 * (1 + a);
}

function tQuantileRef(p: number, nu: number): number {
  let lo = 0;
  let hi = 1;
  while (tCdfRef(hi, nu) < p) hi *= 2;
  for (let i = 0; i < 400; i++) {
    const mid = (lo + hi) / 2;
    if (tCdfRef(mid, nu) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Stichprobenvarianz über paarweise Differenzen: s² = Σ_{i<j} (x_i − x_j)² / (n (n − 1)). */
function varPairwise(x: readonly number[]): number {
  const n = x.length;
  let ss = 0;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) ss += ((x[i] ?? 0) - (x[j] ?? 0)) ** 2;
  return ss / (n * (n - 1));
}

function asRuns(cols: Readonly<Record<string, readonly number[]>>, n: number): ReplicationResult[] {
  return Array.from({ length: n }, (_, r) => ({
    replication: r,
    kpis: Object.fromEntries(
      Object.entries(cols).map(([k, v]) => [k, must(v[r], `${k}[${String(r)}]`)]),
    ),
    eventLogHash: '',
    eventCount: 0,
  }));
}

function gaussian(g: Xoshiro128ss): number {
  const u1 = g.nextOpen01();
  const u2 = g.nextOpen01();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

describe('(3) t-Konfidenzintervall in summarizeReplications', () => {
  it('Referenz plausibel: ν = 1 ⇒ tan(π(p − ½)); Tabellenwerte ν = 9, 99', () => {
    expect(relErr(tQuantileRef(0.975, 1), Math.tan(0.475 * Math.PI))).toBeLessThan(1e-14);
    // Tabellenwerte (7 Stellen): t_{0,975; 9} = 2,262157, t_{0,975; 99} = 1,984217
    expect(Math.abs(tQuantileRef(0.975, 9) - 2.262157)).toBeLessThan(5e-7);
    expect(Math.abs(tQuantileRef(0.975, 99) - 1.984217)).toBeLessThan(5e-7);
  });

  it('n = 2: Halbweite = t_{0,975;1} · s/√n exakt', () => {
    const s = summarizeReplications(asRuns({ x: [3, 7] }, 2));
    const ci = must(s['x'], 'KI');
    // s = √8, s/√2 = 2 ⇒ h = 2 · tan(0,475 π)
    const h = 2 * Math.tan(0.475 * Math.PI);
    expect(ci.n).toBe(2);
    expect(ci.mean).toBe(5);
    expect(relErr(ci.halfWidth, h)).toBeLessThanOrEqual(REL_TOL);
    expect(relErr(ci.low, 5 - h)).toBeLessThanOrEqual(REL_TOL);
    expect(relErr(ci.high, 5 + h)).toBeLessThanOrEqual(REL_TOL);
    console.info(`[US-302] n = 2: h = ${ci.halfWidth.toFixed(12)} (Referenz ${h.toFixed(12)})`);
  });

  it('n = 2, 3, 10, 30, 100 und Niveau 0,90/0,95/0,99 gegen Referenz (rel. 1e-9)', () => {
    const g = Xoshiro128ss.fromSeed(302);
    let worst = 0;
    for (const n of [2, 3, 10, 30, 100]) {
      const col = Array.from({ length: n }, () => 250 + 40 * gaussian(g));
      const col2 = Array.from({ length: n }, () => 0.85 + 0.01 * gaussian(g));
      for (const level of [0.9, 0.95, 0.99]) {
        const s = summarizeReplications(asRuns({ a: col, b: col2 }, n), level);
        for (const [key, x] of [
          ['a', col],
          ['b', col2],
        ] as const) {
          const ci = must(s[key], key);
          const mean = x.reduce((acc, v) => acc + v, 0) / n;
          const sd = Math.sqrt(varPairwise(x));
          const h = (tQuantileRef(1 - (1 - level) / 2, n - 1) * sd) / Math.sqrt(n);
          worst = Math.max(
            worst,
            relErr(ci.mean, mean),
            relErr(ci.sd, sd),
            relErr(ci.halfWidth, h),
            relErr(ci.low, mean - h),
            relErr(ci.high, mean + h),
          );
          expect(ci.n).toBe(n);
          expect(ci.level).toBe(level);
        }
      }
    }
    console.info(`[US-302] KI gegen Referenz: größter rel. Fehler ${worst.toExponential(2)}`);
    expect(worst).toBeLessThanOrEqual(REL_TOL);
  });

  it('t-Quantil 0,975 für ν = 1 … 99 (rel. 1e-9)', async () => {
    const { tQuantile } = await import('../../src/sim/experiment/confidence');
    let worst = 0;
    for (let nu = 1; nu <= 99; nu++)
      worst = Math.max(worst, relErr(tQuantile(0.975, nu), tQuantileRef(0.975, nu)));
    expect(worst).toBeLessThanOrEqual(REL_TOL);
  });

  it('nicht endliche oder fehlende Werte: Kennzahl entfällt, andere bleiben unberührt', () => {
    const runs = asRuns(
      { a: [1, 2, 4], b: [1, Number.POSITIVE_INFINITY, 2], c: [1, 2, Number.NaN] },
      3,
    );
    const partial: ReplicationResult[] = runs.map((r, i) =>
      i === 1 ? r : { ...r, kpis: { ...r.kpis, d: 5 + i } },
    );
    const s = summarizeReplications(partial);
    expect(Object.keys(s).sort()).toEqual(['a']);
    expect(relErr(must(s['a'], 'a').sd, Math.sqrt(varPairwise([1, 2, 4])))).toBeLessThanOrEqual(
      REL_TOL,
    );
  });

  it('Überdeckung des 95-%-KI bei Normalverteilung, n = 2 und n = 100 (je 4 000 Versuche)', () => {
    const g = Xoshiro128ss.fromSeed(4711);
    const E = 4000;
    // exakter zweiseitiger Annahmebereich B(4000; 0,95) zum Niveau 0,001: ± 3,29 σ ≈ ± 0,0113
    const band = 3.29 * Math.sqrt((0.95 * 0.05) / E);
    for (const n of [2, 100]) {
      let hit = 0;
      for (let e = 0; e < E; e++) {
        const x = Array.from({ length: n }, () => 10 + 3 * gaussian(g));
        const ci = must(summarizeReplications(asRuns({ x }, n))['x'], 'KI');
        if (ci.low <= 10 && 10 <= ci.high) hit++;
      }
      const cov = hit / E;
      console.info(`[US-302] Überdeckung n = ${String(n)}: ${cov.toFixed(4)}`);
      expect(Math.abs(cov - 0.95)).toBeLessThan(band);
    }
  });
});

// ---------------------------------------------------------------- (4) Einschwingphase

const STOP_MIN = [
  'stopMissingPartMin',
  'stopOverrunMin',
  'stopFailureMin',
  'stopStaffingMin',
  'stopOngoingMin',
] as const;
const stopS = (k: Readonly<Record<string, number>>) =>
  60 * STOP_MIN.reduce((a, key) => a + must(k[key], key), 0);
const stopCount = (r: RunResult) => r.stopsByStation.reduce((a, x) => a + x.count, 0);

interface WarmUpCheck {
  readonly R: RunResult;
  readonly A: RunResult;
  readonly B: RunResult;
  readonly W: number;
  readonly L: number;
}

/**
 * Replikation r mit Einschwingphase W gegen denselben Pfad ohne Einschwingphase: A = Stand bei W,
 * B = Stand bei W + L. Die Replikation läuft über runReplication; die vollständigen
 * Ergebnisfelder liefert ein gleichartiger Lauf, dessen Hash mit runReplication übereinstimmt.
 */
function warmUpCase(base: Scenario, W: number, L: number, seed: number, r: number): WarmUpCheck {
  const sW = withExperiment(base, W, L);
  const s0 = withExperiment(base, 0, W + L);
  const rep = runReplication(sW, seed, r);
  const R = new FactoryModel(sW, new RngStreams(seed, r)).run();
  expect(R.eventLogHash).toBe(rep.eventLogHash);
  expect(R.kpis).toEqual(rep.kpis);
  const m0 = new FactoryModel(s0, new RngStreams(seed, r));
  m0.advance(W);
  const A = m0.results();
  const B = m0.run();
  return { R, A, B, W, L };
}

function checkAdditive(c: WarmUpCheck): string[] {
  const { R, A, B, W, L } = c;
  const bad: string[] = [];
  const k = (x: RunResult, key: string) => must(x.kpis[key], key);
  const near = (name: string, got: number, exp: number) => {
    const scale = Math.max(1, Math.abs(exp));
    if (Math.abs(got - exp) / scale > REL_TOL) bad.push(`${name}: ${String(got)} ≠ ${String(exp)}`);
  };
  // Pfad unverändert: genau ein zusätzliches Ereignis (Ende der Einschwingphase), gleiche Erhaltung
  near('eventCount', R.eventCount, B.eventCount + 1);
  expect(R.conservation).toEqual(B.conservation);
  const nA = k(A, 'finishedUnits');
  const nB = k(B, 'finishedUnits');
  near('finishedUnits', k(R, 'finishedUnits'), nB - nA);
  near('throughputPerH', k(R, 'throughputPerH'), (nB - nA) / (L / 3600));
  near('wipMean', k(R, 'wipMean') * L, k(B, 'wipMean') * (W + L) - k(A, 'wipMean') * W);
  near(
    'leadTimeMeanMin',
    k(R, 'leadTimeMeanMin') * (nB - nA),
    k(B, 'leadTimeMeanMin') * nB - k(A, 'leadTimeMeanMin') * nA,
  );
  near('tugger.tours', k(R, 'tugger.tours'), k(B, 'tugger.tours') - k(A, 'tugger.tours'));
  near(
    'tugger.distanceKm',
    k(R, 'tugger.distanceKm'),
    k(B, 'tugger.distanceKm') - k(A, 'tugger.distanceKm'),
  );
  for (const [st, states] of Object.entries(R.stationStates))
    for (const [state, d] of Object.entries(states))
      near(
        `station ${st}/${state}`,
        d,
        (B.stationStates[st]?.[state] ?? 0) - (A.stationStates[st]?.[state] ?? 0),
      );
  for (const [slot, e] of Object.entries(R.stockEmptyS))
    near(`stockEmptyS ${slot}`, e, (B.stockEmptyS[slot] ?? 0) - (A.stockEmptyS[slot] ?? 0));
  for (const [slot, m] of Object.entries(R.stockMean))
    near(
      `stockMean ${slot}`,
      m * L,
      (B.stockMean[slot] ?? 0) * (W + L) - (A.stockMean[slot] ?? 0) * W,
    );
  return bad;
}

function checkStops(c: WarmUpCheck): string[] {
  const { R, A, B } = c;
  const bad: string[] = [];
  const exp = stopS(B.kpis) - stopS(A.kpis);
  const got = stopS(R.kpis);
  if (Math.abs(got - exp) / Math.max(1, exp) > REL_TOL)
    bad.push(
      `Stillstand ${got.toFixed(3)} s ≠ ${exp.toFixed(3)} s (Δ ${(got - exp).toFixed(3)} s)`,
    );
  // Anzahl abgeschlossener Stillstände: ein über W andauernder zählt im Auswertungszeitraum
  const stoppedAtW = A.kpis['stopOngoingMin'] !== undefined && (A.kpis['stopOngoingMin'] ?? 0) > 0;
  const expCount = stopCount(B) - stopCount(A);
  const gotCount = stopCount(R);
  if (gotCount !== expCount)
    bad.push(
      `Stillstände ${String(gotCount)} ≠ ${String(expCount)} (bei W gestoppt: ${String(stoppedAtW)})`,
    );
  return bad;
}

describe('(4) Kennzahlen je Replikation nur über [W, Ende)', () => {
  const seed = demo.experiment.seed;
  const L = 6 * 3600;

  it('Demo v1, W = 3,5 h (Standard), r = 0 … 9: alle Kennzahlen = kumuliert(Ende) − kumuliert(W)', () => {
    const issues: string[] = [];
    for (let r = 0; r < 10; r++) {
      const c = warmUpCase(demo, 12_600, L, seed, r);
      for (const b of [...checkAdditive(c), ...checkStops(c)]) issues.push(`r${String(r)} ${b}`);
    }
    expect(issues).toEqual([]);
  });

  it('Demo v1, W = 3,25 h (UI-Raster, Ende der Pause 09:00–09:15), r = 0 … 19: Pfad- und Mengenkennzahlen', () => {
    const issues: string[] = [];
    for (let r = 0; r < 20; r++) {
      const c = warmUpCase(demo, 11_700, L, seed, r);
      for (const b of checkAdditive(c)) issues.push(`r${String(r)} ${b}`);
    }
    expect(issues).toEqual([]);
  });

  // Befund V-27: andauernder Bandstillstand über eine Pause, die das Einschwingende enthält.
  // Pausen 09:00, 11:30 und 17:00 (t = 10 800, 19 800, 40 500 − 900 s): kurz nach Beginn, Mitte, Ende.
  for (const W of [10_801, 11_250, 11_700, 20_250, 20_700, 40_500]) {
    it(`Demo v1, W = ${String(W)} s (Einschwingende in oder am Ende einer Pause), r = 0 … 19: Bandstillstand`, () => {
      const issues: string[] = [];
      for (let r = 0; r < 20; r++) {
        const c = warmUpCase(demo, W, L, seed, r);
        for (const b of checkStops(c)) issues.push(`r${String(r)} ${b}`);
      }
      if (issues.length > 0) console.info(`[V-27] W = ${String(W)} s:\n  ${issues.join('\n  ')}`);
      expect(issues).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------- (5) Randfälle im Pool

describe('(5) Randfälle im Pool', () => {
  it('Fehler in Replikation 3 (von 8): Ablehnung mit Nummer, alle Worker beendet, keine weitere Vergabe', async () => {
    const log: number[] = [];
    const terminated = { n: 0 };
    const progress: PoolProgress[] = [];
    let created = 0;
    const h = runPool({
      scenario: short,
      seed: 2026,
      replications: 8,
      size: 3,
      createWorker: () => {
        created++;
        return asyncWorker({
          log,
          terminated,
          delay: () => 1,
          intercept: (m) =>
            m.type === 'rep' && m.replication === 3
              ? { type: 'error', replication: 3, message: 'Testfehler' }
              : undefined,
        });
      },
      onProgress: (p) => progress.push(p),
    });
    await expect(h.done).rejects.toThrow('Replikation 4: Testfehler');
    expect(terminated.n).toBe(created);
    const dispatched = log.length;
    await new Promise((res) => setTimeout(res, 50));
    expect(log.length).toBe(dispatched);
    expect(progress.every((p) => p.done < 8)).toBe(true);
    h.cancel(); // nach Fehler wirkungslos
  });

  it('Ausnahme im Modell (Seed nicht ganzzahlig) wird je Replikation gemeldet', async () => {
    const h = runPool({
      scenario: short,
      seed: 1.5,
      replications: 3,
      size: 2,
      createWorker: () => asyncWorker({}),
    });
    await expect(h.done).rejects.toThrow(/^Replikation [12]: Seed muss ganzzahlig sein/);
  });

  it('Worker-Absturz (onerror) beendet den Versuch mit Fehler', async () => {
    let first = true;
    const h = runPool({
      scenario: short,
      seed: 1,
      replications: 4,
      size: 2,
      createWorker: () => {
        const w = asyncWorker({});
        if (first) {
          first = false;
          setTimeout(() => w.onerror?.({ message: 'Worker abgestürzt' }), 0);
        }
        return w;
      },
    });
    await expect(h.done).rejects.toThrow('Worker abgestürzt');
  });

  it('Abbruch nach 3 von 10 Replikationen: PoolCancelled, keine weitere Vergabe oder Meldung', async () => {
    const log: number[] = [];
    const terminated = { n: 0 };
    const progress: number[] = [];
    let created = 0;
    let cancel: () => void = () => undefined;
    const h = runPool({
      scenario: short,
      seed: 2026,
      replications: 10,
      size: 2,
      createWorker: () => {
        created++;
        return asyncWorker({ log, terminated, delay: () => 2 });
      },
      onProgress: (p) => {
        progress.push(p.done);
        if (p.done === 3) cancel();
      },
    });
    cancel = () => {
      h.cancel();
    };
    await expect(h.done).rejects.toBeInstanceOf(PoolCancelled);
    const dispatched = log.length;
    await new Promise((res) => setTimeout(res, 100));
    expect(terminated.n).toBe(created);
    expect(log.length).toBe(dispatched);
    expect(dispatched).toBeLessThanOrEqual(4);
    expect(progress).toEqual([0, 1, 2, 3]);
  });

  it('Abbruch nach Abschluss ist wirkungslos', async () => {
    const h = runPool({
      scenario: short,
      seed: 3,
      replications: 2,
      size: 2,
      createWorker: () => asyncWorker({}),
    });
    const res = await h.done;
    h.cancel();
    expect(res.map((r) => r.replication)).toEqual([0, 1]);
    const again = await settleWithin(h.done, 20);
    expect(again.state).toBe('resolved');
  });

  it('n < Pool-Größe: genau n Worker, jede Replikation genau einmal; n = 1 ohne KI', async () => {
    for (const n of [1, 3]) {
      const log: number[] = [];
      let created = 0;
      const progress: PoolProgress[] = [];
      const res = await runPool({
        scenario: short,
        seed: 9,
        replications: n,
        size: 8,
        createWorker: () => {
          created++;
          return asyncWorker({ log });
        },
        onProgress: (p) => progress.push(p),
      }).done;
      expect(created).toBe(n);
      expect([...log].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(res.map((r) => r.eventLogHash)).toEqual(
        Array.from({ length: n }, (_, r) => runReplication(short, 9, r).eventLogHash),
      );
      expect(progress.map((p) => p.done)).toEqual(Array.from({ length: n + 1 }, (_, i) => i));
      expect(progress.every((p) => p.workers === n && p.total === n)).toBe(true);
      if (n === 1) expect(summarizeReplications(res)).toEqual({});
    }
  });

  it('H-11: n < 1 oder nicht ganzzahlig wird sofort abgelehnt, ohne Worker zu erzeugen', async () => {
    for (const n of [0, -1, 2.5, Number.NaN]) {
      let created = 0;
      const progress: PoolProgress[] = [];
      const h = runPool({
        scenario: short,
        seed: 1,
        replications: n,
        size: 4,
        createWorker: () => {
          created++;
          return asyncWorker({});
        },
        onProgress: (p) => progress.push(p),
      });
      const s = await settleWithin(h.done, 50);
      expect(s.state).toBe('rejected');
      expect(created).toBe(0);
      expect(progress).toEqual([]);
      h.cancel();
    }
  });

  it('H-12: Ausnahme bei der Worker-Erzeugung beendet alle schon erzeugten Worker', async () => {
    const terminated = { n: 0 };
    const log: number[] = [];
    let calls = 0;
    const h = runPool({
      scenario: short,
      seed: 1,
      replications: 6,
      size: 4,
      createWorker: () => {
        if (++calls === 3) throw new Error('Worker nicht verfügbar');
        return asyncWorker({ terminated, log });
      },
    });
    await expect(h.done).rejects.toThrow('Worker nicht verfügbar');
    expect(calls).toBe(3);
    expect(terminated.n).toBe(2);
    await new Promise((res) => setTimeout(res, 50));
    expect(log).toEqual([]);
    h.cancel();
  });
});
