import { describe, expect, it } from 'vitest';
import { slotPlanning } from '../../src/domain/planning/slot-planning';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel, RunResult } from '../../src/sim/model/factory-model';
import {
  ci95,
  contains,
  DET_TOL,
  fmt,
  kanbanLoops,
  kpi,
  loadDemo,
  must,
  newModel,
  relErr,
  setCards,
} from './support/factory-reference';
import { loadDemoV1 } from './support/logistics-reference';

/**
 * Prüflauf 14 (US-301, A-61): Leerzeit je Regalplatz (`stockEmptyS`) und Planverbrauch je
 * Regalplatz (`slotPlanning`) gegen die Simulation.
 *
 * (1) Rückwirkungsfreiheit des Umbaus auf `recordStock`: Regressionsanker (Log-Hash und
 *     Ereigniszahl wie auf `5de8c32`), `stockMean` und `stockMin` gegen eine eigene Zählung nach
 *     jedem Ereignis, Unabhängigkeit von der Aufteilung des Laufs.
 * (2) `stockEmptyS` = Σ Dauer der Intervalle, in denen der Platz nicht lieferfähig ist
 *     (onHandPcs < größter Bedarf je Einheit, V-26; ohne Bedarf onHandPcs < 1), im
 *     Auswertungszeitraum, eigene Zählung nach jedem Einzelereignis (mit und ohne Einschwingphase,
 *     Zwischenstände); `stockEmptyS` > 0 ⇔ `stockMin` < Bedarf bis auf Leerstände der Dauer 0;
 *     jede Fehlteilzeit einer Station liegt in der Leerzeit des fehlenden Platzes.
 * (3) Planverbrauch: eigene Herleitung aus Stückliste, Mix und Takt; Ist-Verbrauch je Minute
 *     Betriebszeit ÷ Planverbrauch = Taktausnutzung N · Takt / B × Mixfaktor. Die Taktausnutzung
 *     erklärt den Bandstillstand (|N · Takt − R| ≤ Takt), der Mixfaktor ist erwartungstreu 1.
 *
 * Interne Felder werden nur lesend verwendet (wie V-9).
 */

interface SlotView {
  readonly qtyPerContainer: number;
  readonly unlimited: boolean;
  readonly fullLT: number;
  readonly openPcs: number;
  readonly partNo: string;
}
interface StationView {
  readonly id: string;
  readonly state: string;
  readonly missingParts: readonly string[];
}
interface View {
  readonly slots: ReadonlyMap<string, SlotView>;
  readonly slotStation: ReadonlyMap<string, { line: number; station: number }>;
  readonly lines: readonly { readonly stations: readonly StationView[] }[];
}

function view(m: FactoryModel): View {
  const v = m as unknown as Partial<View>;
  if (!(v.slots instanceof Map) || !(v.slotStation instanceof Map) || !Array.isArray(v.lines))
    throw new Error('Interne Struktur des Fabrikmodells hat sich geändert (White-box-Zugriff)');
  return v as View;
}

const pcsOf = (s: SlotView) => s.openPcs + s.fullLT * s.qtyPerContainer;

function shortV1(runLengthS: number, warmUpS: number): Scenario {
  const s = loadDemoV1();
  s.experiment = { ...s.experiment, warmUpS, runLengthS };
  return s;
}

/** Demo v1 mit einem anfangs leeren Linienregalplatz (Leerstand ab t = 0 bzw. über das Einschwingende). */
function initiallyEmpty(warmUpS: number, runLengthS: number): Scenario {
  const s = shortV1(runLengthS, warmUpS);
  const rack = must(
    s.layout.objects.find((o) => o.id === 'LR-040'),
    'LR-040',
  );
  if (rack.type !== 'lineRack') throw new Error('LR-040 ist kein Linienregal');
  const sl = must(
    rack.slots.find((x) => x.partNo === '81-5001-L'),
    'Platz',
  );
  sl.initialFullLT = 0;
  return s;
}

/** Demo v1 mit unterdimensioniertem Schraubenkreis LR-020 (6 Stk je Einheit, 500 Stk je KLT). */
function screwShortage(): Scenario {
  const s = shortV1(8 * 3600, 3600);
  const loop = must(
    kanbanLoops(s).find((l) => l.key === 'LR-020/07-0812'),
    'Kreis LR-020/07-0812',
  );
  setCards(loop, 1);
  return s;
}

interface Episode {
  readonly from: number;
  readonly to: number;
}

interface Trace {
  readonly r: RunResult;
  readonly keys: readonly string[];
  readonly W: number;
  readonly E: number;
  /** Referenz: Leerzeit, Minimum, zeitgewichtetes Mittel je Platz im Auswertungszeitraum. */
  readonly emptyS: Map<string, number>;
  readonly min: Map<string, number>;
  readonly mean: Map<string, number>;
  /** Größter Bedarf je Einheit je Platz aus der eigenen Herleitung (ohne Bedarf 1). */
  readonly need: Map<string, number>;
  /** Leerstände (onHandPcs < Bedarf), die den Auswertungszeitraum berühren, mit Kalenderzeiten. */
  readonly episodes: Map<string, Episode[]>;
  /** Fehlteilzeit der Station für die Sachnummer des Platzes im Auswertungszeitraum, s. */
  readonly missingS: Map<string, number>;
  /** Davon Zeit, in der der Platz nicht als leer gilt (muss 0 sein, V-26), s. */
  readonly missingNotEmptyS: Map<string, number>;
  /** Zwischenstände: Abweichungen von `stockEmptyS` gegen die Referenz bis zum jeweiligen Zeitpunkt. */
  readonly midChecks: number;
  readonly midMaxRel: number;
  readonly bitwise: number;
}

/**
 * Einzelschrittlauf mit eigener Zählung. Der Zustand nach dem Ereignis bei t_i gilt auf
 * [t_i, t_{i+1}); das Auswertungsfenster ist [W, E), vor W gilt [0, now) (keine Rücksetzung).
 */
function trace(s: Scenario, seed: number, rep: number, midAt: readonly number[] = []): Trace {
  const W = s.experiment.warmUpS;
  const m = newModel(s, seed, rep);
  const v = view(m);
  const keys = [...v.slots.keys()];
  const need = new Map<string, number>();
  for (const [key, e] of referencePlan(s)) need.set(key, Math.max(1, ...e.perUnit.values()));
  const needOf = (key: string) => need.get(key) ?? 1;
  const stationOf = (key: string): StationView | undefined => {
    const p = v.slotStation.get(key);
    return p ? v.lines[p.line]?.stations[p.station] : undefined;
  };
  const prevEmpty = new Map<string, boolean>();
  const prevPcs = new Map<string, number>();
  const prevMissing = new Map<string, boolean>();
  const emptyS = new Map<string, number>(); // Fenster [W, ·)
  const emptyAll = new Map<string, number>(); // Fenster [0, ·) für Zwischenstände vor W
  const area = new Map<string, number>();
  const min = new Map<string, number>();
  const missingS = new Map<string, number>();
  const missingNotEmptyS = new Map<string, number>();
  const open = new Map<string, number>();
  const episodes = new Map<string, Episode[]>();
  const snap = (t: number) => {
    for (const key of keys) {
      const sl = must(v.slots.get(key), key);
      const pcs = pcsOf(sl);
      const st = stationOf(key);
      prevPcs.set(key, pcs);
      const empty = pcs < needOf(key);
      prevEmpty.set(key, empty);
      prevMissing.set(key, st?.state === 'missingPart' && st.missingParts.includes(sl.partNo));
      if (t >= W) min.set(key, Math.min(min.get(key) ?? Number.POSITIVE_INFINITY, pcs));
      if (empty && !open.has(key)) open.set(key, t);
      if (!empty && open.has(key)) {
        const from = must(open.get(key), key);
        open.delete(key);
        if (t >= W) episodes.set(key, [...(episodes.get(key) ?? []), { from, to: t }]);
      }
    }
  };
  const accumulate = (t0: number, t1: number) => {
    const a = Math.max(t0, W);
    const b = Math.max(t1, W);
    for (const key of keys) {
      if (prevEmpty.get(key)) {
        emptyS.set(key, (emptyS.get(key) ?? 0) + (b - a));
        emptyAll.set(key, (emptyAll.get(key) ?? 0) + (t1 - t0));
      }
      area.set(key, (area.get(key) ?? 0) + must(prevPcs.get(key), key) * (b - a));
      if (prevMissing.get(key)) {
        missingS.set(key, (missingS.get(key) ?? 0) + (b - a));
        if (!prevEmpty.get(key))
          missingNotEmptyS.set(key, (missingNotEmptyS.get(key) ?? 0) + (b - a));
      }
    }
  };
  snap(0);
  let t = 0;
  let midChecks = 0;
  let midMaxRel = 0;
  const pending = [...midAt].sort((a, b) => a - b);
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    const now = m.sim.now;
    accumulate(t, now);
    t = now;
    snap(now);
    while (pending.length > 0 && (pending[0] ?? 0) <= now) {
      pending.shift();
      // Zwischenstand: Kennzahl bis now gegen Referenz bis now (vor W ohne Rücksetzung ab 0)
      const mid = m.results().stockEmptyS;
      for (const key of keys) {
        const ref = (now >= W ? emptyS : emptyAll).get(key) ?? 0;
        const got = must(mid[key], key);
        midMaxRel = Math.max(midMaxRel, relErr(got, ref));
        midChecks++;
      }
    }
  }
  const E = m.sim.now;
  for (const [key, from] of open)
    episodes.set(key, [...(episodes.get(key) ?? []), { from, to: E }]);
  const r = m.results();
  const mean = new Map<string, number>();
  for (const key of keys) mean.set(key, (area.get(key) ?? 0) / (E - W));
  let bitwise = 0;
  for (const key of keys) if (r.stockEmptyS[key] === (emptyS.get(key) ?? 0)) bitwise++;
  return {
    r,
    keys,
    W,
    E,
    emptyS,
    min,
    mean,
    need,
    episodes,
    missingS,
    missingNotEmptyS,
    midChecks,
    midMaxRel,
    bitwise,
  };
}

// ------------------------------------------------------------------ (1) Rückwirkungsfreiheit

describe('Prüflauf 14 (1): Umbau auf recordStock und neues Feld sind rückwirkungsfrei', () => {
  // Ermittelt auf 5de8c32 (vor stockEmptyS) mit derselben Fallauswahl; 40 von 40 Läufen identisch.
  it.each([
    {
      name: 'Demo v1, Seed 2026, Rep. 0',
      s: loadDemoV1,
      seed: 2026,
      rep: 0,
      hash: '4c99291e',
      n: 32511,
    },
    {
      name: 'Demo v1, Seed 2026, Rep. 1',
      s: loadDemoV1,
      seed: 2026,
      rep: 1,
      hash: '1c860139',
      n: 32225,
    },
    {
      name: 'Demo v1, Seed 2026, Rep. 9',
      s: loadDemoV1,
      seed: 2026,
      rep: 9,
      hash: '75415d9f',
      n: 31849,
    },
    { name: 'Demo v1, Seed 7, Rep. 0', s: loadDemoV1, seed: 7, rep: 0, hash: '57d8180a', n: 31260 },
    { name: 'Demo v0 (S-1), Rep. 0', s: loadDemo, seed: 2026, rep: 0, hash: 'c997c713', n: 11628 },
    {
      name: 'Demo v1 ohne Einschwingen',
      s: () => shortV1(6 * 3600 + 77, 0),
      seed: 7,
      rep: 0,
      hash: '03f3aead',
      n: 6085,
    },
  ])('$name: Log-Hash und Ereigniszahl wie auf 5de8c32', ({ s, seed, rep, hash, n }) => {
    const r = newModel(s(), seed, rep).run();
    expect(r.eventLogHash).toBe(hash);
    expect(r.eventCount).toBe(n);
  });

  it('Lauf in einem Stück, Einzelschritte und Zeitscheiben liefern dasselbe stockEmptyS', () => {
    const s = loadDemo();
    const whole = newModel(s, 2026, 1).run();
    const steps = newModel(s, 2026, 1);
    while (!steps.finished) steps.advance(Number.POSITIVE_INFINITY, 1);
    const slices = newModel(s, 2026, 1);
    for (let t = 1237.5; !slices.finished; t += 1237.5) slices.advance(t, 5000);
    for (const m of [steps, slices]) {
      const r = m.results();
      expect(r.eventLogHash).toBe(whole.eventLogHash);
      expect(r.stockEmptyS).toEqual(whole.stockEmptyS);
      expect(r.stockMean).toEqual(whole.stockMean);
      expect(r.stockMin).toEqual(whole.stockMin);
    }
  });
});

// ------------------------------------------------------------------ (2) stockEmptyS exakt

const exactCases: readonly { name: string; s: () => Scenario; seed: number; rep: number }[] = [
  { name: 'Demo v1, Rep. 0', s: loadDemoV1, seed: 2026, rep: 0 },
  { name: 'Demo v1, Rep. 6', s: loadDemoV1, seed: 2026, rep: 6 },
  { name: 'Demo v0 mit S-1 (Airbag LL 10 Karten), Rep. 0', s: loadDemo, seed: 2026, rep: 0 },
  { name: 'Demo v1 ohne Einschwingen', s: () => shortV1(6 * 3600 + 77, 0), seed: 7, rep: 0 },
  {
    name: 'Platz ab t = 0 leer, ohne Einschwingen',
    s: () => initiallyEmpty(0, 4 * 3600),
    seed: 3,
    rep: 0,
  },
  {
    name: 'Platz über das Einschwingende leer (W = 1 s)',
    s: () => initiallyEmpty(1, 4 * 3600),
    seed: 3,
    rep: 0,
  },
  { name: 'Schraubenkreis LR-020 mit 1 Karte', s: screwShortage, seed: 2026, rep: 0 },
];

describe('Prüflauf 14 (2): stockEmptyS = Σ Intervalle mit onHandPcs < Bedarf ab Einschwingende', () => {
  it.each(exactCases)('$name', ({ s: mk, seed, rep }) => {
    const s = mk();
    const W = s.experiment.warmUpS;
    const E = W + s.experiment.runLengthS;
    const mids = [W / 2, W + 1800, W + s.experiment.runLengthS / 2].filter((x) => x > 0);
    const tr = trace(s, seed, rep, mids);
    const { r } = tr;
    expect(tr.E).toBe(E);
    expect(Object.keys(r.stockEmptyS).sort()).toEqual([...tr.keys].sort());
    let positive = 0;
    let zeroDur = 0;
    const zeroDurKinds: string[] = [];
    for (const [key, got] of Object.entries(r.stockEmptyS)) {
      const ref = tr.emptyS.get(key) ?? 0;
      expect(relErr(got, ref), `${key}: ${String(got)} ≠ ${String(ref)}`).toBeLessThanOrEqual(
        DET_TOL,
      );
      expect(got).toBeGreaterThanOrEqual(0);
      expect(got).toBeLessThanOrEqual(E - W);
      // Bestandskennzahlen nach dem Umbau gegen die eigene Zählung
      expect(r.stockMin[key], key).toBe(tr.min.get(key));
      expect(
        relErr(must(r.stockMean[key], key), must(tr.mean.get(key), key)),
        key,
      ).toBeLessThanOrEqual(DET_TOL);
      const min = must(r.stockMin[key], key);
      const nd = tr.need.get(key) ?? 1;
      expect(min).toBeGreaterThanOrEqual(0);
      // Fehlteilzeit der Station liegt vollständig in der Leerzeit des Platzes (V-26)
      expect(tr.missingNotEmptyS.get(key) ?? 0, key).toBe(0);
      expect(got, key).toBeGreaterThanOrEqual((tr.missingS.get(key) ?? 0) * (1 - DET_TOL));
      if (got > 0) {
        positive++;
        expect(min, key).toBeLessThan(nd);
      } else if (min < nd) {
        // Grenzfall: alle Leerstände im Auswertungszeitraum haben die Dauer 0
        zeroDur++;
        const eps = (tr.episodes.get(key) ?? []).filter((e) => e.to >= W && e.from < E);
        expect(eps.length, key).toBeGreaterThan(0);
        for (const e of eps) {
          expect(Math.max(e.from, W), key).toBe(e.to);
          zeroDurKinds.push(`${key}@${String(e.to)}${e.from < W ? ' (über W)' : ''}`);
        }
      }
    }
    expect(tr.midMaxRel).toBeLessThanOrEqual(DET_TOL);
    const short = [...tr.missingS]
      .filter(([, x]) => x > 0)
      .map(([k, x]) => [k, x, r.stockEmptyS[k] ?? 0, r.stockMin[k] ?? 0] as const);
    console.info(
      `[P14 2] ${s.experiment.warmUpS > 0 ? '' : '(W = 0) '}${String(Object.keys(r.stockEmptyS).length)} Plätze, ` +
        `${String(tr.bitwise)} bitgleich; Leerzeit > 0 an ${String(positive)}; Grenzfälle Dauer 0: ${String(zeroDur)} ` +
        `${zeroDurKinds.join(', ')}; Zwischenstände ${String(tr.midChecks)} (max. rel. ${tr.midMaxRel.toExponential(1)}); ` +
        `Leerzeit [s]: ${Object.entries(r.stockEmptyS)
          .filter(([, x]) => x > 0)
          .map(([k, x]) => `${k} ${x.toFixed(1)}`)
          .join(
            ', ',
          )}; Fehlteilzeit/Leerzeit [s] (Minimum Stk): ${short.map(([k, x, e, mn]) => `${k} ${x.toFixed(1)}/${e.toFixed(1)} (${String(mn)})`).join(', ') || '–'}`,
    );
  });

  it('Grenzfall Dauer 0: Zwischenstand unmittelbar nach dem ersten Leerlaufen ab Einschwingende', () => {
    // Demo v0 (S-1): Airbag LL läuft nach W leer. Im Zwischenstand direkt nach dem Ereignis, das
    // den Platz leert, ist das Minimum 0, die Leerzeit aber noch 0 (Leerstand der Dauer 0).
    const s = loadDemo();
    const W = s.experiment.warmUpS;
    const key = 'LR-040/81-5001-L';
    const m = newModel(s, 2026, 0);
    const v = view(m);
    m.advance(W);
    let prev = pcsOf(must(v.slots.get(key), key));
    expect(prev).toBeGreaterThan(0);
    let checked = false;
    while (!m.finished && !checked) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      const pcs = pcsOf(must(v.slots.get(key), key));
      if (m.sim.now >= W && pcs <= 0 && prev > 0) {
        const r = m.results();
        expect(r.stockMin[key]).toBe(0);
        expect(r.stockEmptyS[key]).toBe(0);
        checked = true;
      }
      prev = pcs;
    }
    expect(checked).toBe(true);
  });

  it('V-26: Schraubenkreis LR-020 mit 1 Karte, Fehlteilzeit von ST-020 bei Restbestand liegt in der Leerzeit', () => {
    const tr = trace(screwShortage(), 2026, 0);
    const key = 'LR-020/07-0812';
    const got = must(tr.r.stockEmptyS[key], key);
    const miss = must(tr.missingS.get(key), key);
    const min = must(tr.r.stockMin[key], key);
    expect(tr.need.get(key)).toBe(6);
    // Rest 2 Stück (500 mod 6) bleibt liegen: Minimum > 0, aber unter dem Bedarf je Einheit
    expect(min).toBeGreaterThan(0);
    expect(min).toBeLessThan(6);
    expect(miss).toBeGreaterThan(0);
    expect(got).toBeGreaterThanOrEqual(miss * (1 - DET_TOL));
    expect(tr.missingNotEmptyS.get(key) ?? 0).toBe(0);
    console.info(
      `[P14 V-26] ${key}: Fehlteilzeit ST-020 ${miss.toFixed(1)} s, Leerzeit ${got.toFixed(1)} s, ` +
        `Minimum ${String(min)} Stk, Bedarf je Einheit 6`,
    );
  });
});

// ------------------------------------------------------------------ (3) Planverbrauch

/** Eigene Herleitung: Stück je Minute Betriebszeit je Platz aus Stückliste, Mix und Takt. */
function referencePlan(s: Scenario): Map<string, { perUnit: Map<string, number>; perMin: number }> {
  const jis = new Set(s.supply.flatMap((p) => (p.kind === 'jis' ? p.partNos : [])));
  const out = new Map<string, { perUnit: Map<string, number>; perMin: number }>();
  for (const line of s.lines)
    for (const st of line.stations) {
      const pou = s.layout.objects.filter(
        (o) => (o.type === 'lineRack' || o.type === 'stagingArea') && o.stationId === st.id,
      );
      for (const v of s.products)
        for (const b of s.bom.filter(
          (x) =>
            x.stationId === st.id &&
            (x.productVariantId === '*' || x.productVariantId === v.id) &&
            !jis.has(x.partNo),
        )) {
          const obj = pou.find(
            (o) =>
              (o.type === 'lineRack' || o.type === 'stagingArea') &&
              o.slots.some((x) => x.partNo === b.partNo),
          );
          const key = `${must(obj, `Verbauort ${b.partNo}`).id}/${b.partNo}`;
          const e = out.get(key) ?? { perUnit: new Map<string, number>(), perMin: 0 };
          e.perUnit.set(v.id, (e.perUnit.get(v.id) ?? 0) + b.qtyPerUnit);
          e.perMin += v.mixShare * b.qtyPerUnit * (60 / line.taktTimeS);
          out.set(key, e);
        }
    }
  return out;
}

describe('Prüflauf 14 (3): Planverbrauch je Regalplatz gegen die Simulation', () => {
  it.each([
    { name: 'Demo v1', s: loadDemoV1 },
    { name: 'Demo v0', s: loadDemo },
  ])(
    '$name: slotPlanning = eigene Herleitung; Plätze = verbrauchende Plätze der Simulation',
    ({ s: mk }) => {
      const s = mk();
      const plan = slotPlanning(s);
      const ref = referencePlan(s);
      expect([...plan.keys()].sort()).toEqual([...ref.keys()].sort());
      const slotMaxNeed: unknown = (newModel(s) as unknown as { slotMaxNeed?: unknown })
        .slotMaxNeed;
      if (!(slotMaxNeed instanceof Map)) throw new Error('slotMaxNeed nicht gefunden (White-box)');
      for (const [key, p] of plan) {
        // größter Bedarf je Einheit (V-26) gegen eigene Herleitung und gegen das Modell
        expect(p.maxQtyPerUnit, key).toBe(Math.max(1, ...must(ref.get(key), key).perUnit.values()));
        expect(slotMaxNeed.get(key) ?? 1, key).toBe(p.maxQtyPerUnit);
        expect(relErr(p.planPcsPerMin, must(ref.get(key), key).perMin), key).toBeLessThanOrEqual(
          DET_TOL,
        );
        const partNo = key.slice(key.indexOf('/') + 1);
        expect(p.qtyPerContainer).toBe(
          must(
            s.parts.find((x) => x.partNo === partNo),
            partNo,
          ).qtyPerContainer,
        );
      }
      // Kanban-Plätze: T_Z = Fahrplantakt der versorgenden Route
      for (const sp of s.supply) {
        if (sp.kind !== 'kanban') continue;
        const route = must(
          s.tuggerRoutes.find((x) => x.id === sp.tuggerRouteId),
          sp.tuggerRouteId,
        );
        const p = must(plan.get(`${sp.pointOfUseId}/${sp.partNo}`), sp.partNo);
        expect(p.cycleMin).toBe(route.cycle.intervalS / 60);
        expect(p.wbzMin).toBe(2 * p.cycleMin);
      }
      // Simulation: verbrauchende Verbauorte (Linienregal, Bereitstellfläche) = Plätze der Planung
      const r = newModel(s, 2026, 0).run();
      const pou = new Set(
        s.layout.objects
          .filter((o) => o.type === 'lineRack' || o.type === 'stagingArea')
          .map((o) => o.id),
      );
      const consuming = r.conservation
        .filter((c) => pou.has(c.slotKey.slice(0, c.slotKey.indexOf('/'))) && c.consumedPcs > 0)
        .map((c) => c.slotKey);
      expect(consuming.sort()).toEqual([...plan.keys()].sort());
    },
  );

  it('Demo v1, 10 Rep.: Ist/Plan = Taktausnutzung × Mixfaktor; Mixfaktor im KI um 1', () => {
    const s = loadDemoV1();
    const W = s.experiment.warmUpS;
    const takt = must(s.lines[0], 'Linie').taktTimeS;
    const plan = slotPlanning(s);
    const ref = referencePlan(s);
    const tz = must(s.tuggerRoutes[0], 'Route').cycle.intervalS;
    const ratio = new Map<string, number[]>();
    const mix = new Map<string, number[]>();
    const util: number[] = [];
    const avail: number[] = [];
    let N0 = 0;
    for (let rep = 0; rep < 10; rep++) {
      const m = newModel(s, 2026, rep);
      m.advance(W);
      const before = new Map(m.results().conservation.map((x) => [x.slotKey, x.consumedPcs]));
      const r = m.run();
      const B = kpi(r, 'operatingH') * 3600; // Betriebszeit ohne Pausen
      const N = kpi(r, 'finishedUnits');
      N0 += N / 10;
      const R = (1 - kpi(r, 'stopShare')) * B; // laufende Zeit
      // Taktausnutzung N · Takt / B gegen laufende Zeit: höchstens ein angebrochener Takt
      expect(Math.abs(N * takt - R), `Rep. ${String(rep)}`).toBeLessThanOrEqual(takt);
      util.push((N * takt) / B);
      avail.push(R / B);
      // Routenzug: Abfahrten im Fahrplantakt der Betriebszeit (T_Z der Planung)
      expect(Math.abs(kpi(r, 'tugger.tours') - B / tz)).toBeLessThanOrEqual(1);
      for (const c of r.conservation) {
        const p = plan.get(c.slotKey);
        if (!p) continue;
        const cons = c.consumedPcs - (before.get(c.slotKey) ?? 0);
        const q = cons / (B / 60) / p.planPcsPerMin;
        const f = cons / ((N * takt * p.planPcsPerMin) / 60);
        ratio.set(c.slotKey, [...(ratio.get(c.slotKey) ?? []), q]);
        mix.set(c.slotKey, [...(mix.get(c.slotKey) ?? []), f]);
        // Exakte Zerlegung je Lauf
        expect(relErr(q, ((N * takt) / B) * f)).toBeLessThanOrEqual(DET_TOL);
        // Mixunabhängige Plätze (gleiche Menge in allen Varianten): Verbrauch = N · Menge exakt
        const perUnit = must(ref.get(c.slotKey), c.slotKey).perUnit;
        const qs = new Set(s.products.map((v) => perUnit.get(v.id) ?? 0));
        if (qs.size === 1) expect(cons, c.slotKey).toBe(N * must([...qs][0], 'Menge'));
      }
    }
    const lines: string[] = [];
    const ciU = ci95(util);
    for (const [key, f] of mix) {
      const perUnit = must(ref.get(key), key).perUnit;
      const qbar = s.products.reduce((a, v) => a + v.mixShare * (perUnit.get(v.id) ?? 0), 0);
      const q2 = s.products.reduce((a, v) => a + v.mixShare * (perUnit.get(v.id) ?? 0) ** 2, 0);
      // Erwartete Streuung des Mixfaktors je Lauf: Mehrfachziehung mit N Einheiten
      const sdTheo = Math.sqrt(Math.max(0, q2 - qbar * qbar)) / qbar / Math.sqrt(N0);
      const ci = ci95(f);
      const cr = ci95(must(ratio.get(key), key));
      lines.push(
        `${key}: Plan ${must(plan.get(key), key).planPcsPerMin.toFixed(4)}/min, Ist/Plan ${fmt(cr)}, ` +
          `Mixfaktor ${fmt(ci)} (σ theor. ${sdTheo.toFixed(4)})`,
      );
      // Mixunabhängig (σ = 0): deterministisch, Toleranz 1e-9; sonst 1 im 95-%-KI
      if (sdTheo === 0) for (const x of f) expect(relErr(x, 1), key).toBeLessThanOrEqual(DET_TOL);
      else expect(contains(ci, 1), key).toBe(true);
    }
    console.info(
      `[P14 3] Taktausnutzung N·Takt/B ${fmt(ciU)}, 1 − stopShare ${fmt(ci95(avail))}, ` +
        `N ≈ ${N0.toFixed(1)}\n  ${lines.join('\n  ')}`,
    );
  });
});
