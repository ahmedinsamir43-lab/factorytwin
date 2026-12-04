import { describe, expect, it } from 'vitest';
import { slotPlanning } from '../../src/domain/planning/slot-planning';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { RunResult } from '../../src/sim/model/factory-model';
import { DET_TOL, c, kpi, loadDemo, must, newModel, relErr } from './support/factory-reference';
import { loadDemoV1 } from './support/logistics-reference';

/**
 * Prüflauf 17, Prüfgegenstand 2 (A-64): Bestandskennzahlen je Versorgungsbereich.
 *
 * (1) Handrechnung, Minimalfall auf Basis Demo v0: synchrone Linie, Takt T = 72 s, konstante
 *     Bearbeitungszeit 60 s, keine Nachversorgung (keine Kanban-Regelkreise, kein Routenzug).
 *     Verbrauch nur an zwei Plätzen: LR-010/07-0950 (20 Stück je Einheit an ST-010, C = 100,
 *     5 LT = 500 Stück) und LR-060/81-7001 (1 Stück je Einheit an ST-060, C = 10, 7 LT). Einheit n
 *     beginnt an Station k (0-basiert) zur Zeit (n + k) · T und entnimmt dann. Auswertungszeitraum
 *     [5,5 T; 20,5 T), damit keine Entnahme auf einen Rand fällt. LR-020/07-0812 leer (0 LT),
 *     übrige begrenzte Plätze ohne Verbrauch mit konstantem Anfangsbestand; Supermarkt SM-1 mit
 *     6 LT 07-0950 ohne Entnahme.
 *
 *     LR-010: Bestand nach Entnahme n = 500 − 20 (n + 1); ∫ = 380 · 36 + Σ_{n=6}^{19} (480 − 20 n) · 72
 *       + 80 · 36 = 248 400 Stück·s ⇒ Mittel 230 Stück = 2,30 LT, Minimum 80 Stück.
 *     LR-060: Bestand nach Entnahme zur Zeit k · T = 70 − (k − 4); ∫ = 69 · 36 + Σ_{k=6}^{19} (74 − k) · 72
 *       + 54 · 36 = 66 420 Stück·s ⇒ Mittel 61,5 Stück = 6,15 LT, Minimum 54 Stück.
 *     Planverbrauch: 20 · 60/72 = 50/3 Stück/min bzw. 60/72 Stück/min ⇒ Reichweite am Minimum
 *       80 ÷ 50/3 = 4,8 min bzw. 54 ÷ 5/6 = 64,8 min ⇒ stock.minReachMin = 4,8.
 *     lineSideLtMean = 2,3 + 6,15 + Σ konstante Plätze; lineSideEmptyMin = R/60 = 18 (nur LR-020).
 *
 * (2) Konsistenz mit stockMean, stockMin und stockEmptyS über eine unabhängige Zuordnung der Plätze
 *     zu den Bereichen aus den Szenariodaten: Demo v0 und v1, mehrere Replikationen, Zwischenstände.
 */

const T = 72;

function handCase(): Scenario {
  const s = structuredClone(loadDemo());
  s.products = [{ ...must(s.products[0], 'Variante'), mixShare: 1 }];
  s.bom = [
    { productVariantId: '*', stationId: 'ST-010', partNo: '07-0950', qtyPerUnit: 20 },
    { productVariantId: '*', stationId: 'ST-060', partNo: '81-7001', qtyPerUnit: 1 },
  ];
  s.supply = s.supply.filter((p) => p.kind === 'unlimited');
  s.tuggerRoutes = [];
  s.fleet = [];
  for (const p of s.parts) if (p.partNo === '07-0950') p.qtyPerContainer = 100;
  const line = must(s.lines[0], 'Linie');
  line.taktTimeS = T;
  for (const st of line.stations) st.processTimeS = c(60);
  for (const o of s.layout.objects) {
    if (o.type === 'lineRack' && o.id === 'LR-010')
      o.slots = [{ partNo: '07-0950', maxFullLT: 5, initialFullLT: 5 }];
    if (o.type === 'lineRack' && o.id === 'LR-020')
      o.slots = [{ partNo: '07-0812', maxFullLT: 2, initialFullLT: 0 }];
    if (o.type === 'supermarket')
      o.slots = [{ partNo: '07-0950', maxFullLT: 10, initialFullLT: 6 }];
  }
  s.experiment = { ...s.experiment, warmUpS: 5.5 * T, runLengthS: 15 * T };
  return s;
}

/** Bereichszuordnung aus den Szenariodaten (A-64): begrenzte Plätze an Linienregal/GLT-Fläche bzw. Supermarkt. */
function areas(s: Scenario): Map<string, { area: 'line' | 'supermarket'; qty: number }> {
  const unlimited = new Set(
    s.supply.filter((p) => p.kind === 'unlimited').map((p) => `${p.pointOfUseId}/${p.partNo}`),
  );
  const qty = new Map(s.parts.map((p) => [p.partNo, p.qtyPerContainer]));
  const out = new Map<string, { area: 'line' | 'supermarket'; qty: number }>();
  for (const o of s.layout.objects) {
    const area =
      o.type === 'lineRack' || o.type === 'stagingArea'
        ? ('line' as const)
        : o.type === 'supermarket'
          ? ('supermarket' as const)
          : undefined;
    if (!area || !('slots' in o) || !o.slots) continue;
    for (const sl of o.slots) {
      const key = `${o.id}/${sl.partNo}`;
      if (unlimited.has(key)) continue;
      out.set(key, { area, qty: must(qty.get(sl.partNo), sl.partNo) });
    }
  }
  return out;
}

function expected(s: Scenario, r: RunResult) {
  const plan = slotPlanning(s);
  let line = 0;
  let sm = 0;
  let empty = 0;
  let reach = Number.POSITIVE_INFINITY;
  for (const [key, a] of areas(s)) {
    const lt = must(r.stockMean[key], `stockMean ${key}`) / a.qty;
    if (a.area === 'supermarket') {
      sm += lt;
      continue;
    }
    line += lt;
    empty += must(r.stockEmptyS[key], `stockEmptyS ${key}`);
    const p = plan.get(key);
    if (p && p.planPcsPerMin > 0)
      reach = Math.min(reach, must(r.stockMin[key], `stockMin ${key}`) / p.planPcsPerMin);
  }
  return { line, sm, emptyMin: empty / 60, reach: Number.isFinite(reach) ? reach : Number.NaN };
}

describe('Prüflauf 17 (A-64): Bestandskennzahlen je Versorgungsbereich', () => {
  it('(1) Handrechnung Minimalfall ohne Nachversorgung', () => {
    const s = handCase();
    const r = newModel(s, 2026, 0).run();
    // Plätze und Einzelwerte der Handrechnung
    expect(relErr(must(r.stockMean['LR-010/07-0950'], 'LR-010'), 230)).toBeLessThan(DET_TOL);
    expect(r.stockMin['LR-010/07-0950']).toBe(80);
    expect(relErr(must(r.stockMean['LR-060/81-7001'], 'LR-060'), 61.5)).toBeLessThan(DET_TOL);
    expect(r.stockMin['LR-060/81-7001']).toBe(54);
    expect(kpi(r, 'missingPartEvents')).toBe(0);
    // konstante Plätze ohne Verbrauch (Anfangsbestand in LT)
    let constLt = 0;
    for (const o of s.layout.objects) {
      if (o.type !== 'lineRack' && o.type !== 'stagingArea') continue;
      for (const sl of o.slots) {
        const key = `${o.id}/${sl.partNo}`;
        if (key === 'LR-010/07-0950' || key === 'LR-060/81-7001') continue;
        if (s.supply.some((p) => p.kind === 'unlimited' && `${p.pointOfUseId}/${p.partNo}` === key))
          continue;
        constLt += sl.initialFullLT;
      }
    }
    // LR-020 leer (0), LR-030 2, LR-040 10 + 4 + 2, LR-050 5 + 9 + 7 + 10 + 6, LR-060/07-0812 2
    expect(constLt).toBe(0 + 2 + (10 + 4 + 2) + (5 + 9 + 7 + 10 + 6) + 2);
    expect(relErr(kpi(r, 'stock.lineSideLtMean'), 2.3 + 6.15 + constLt)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'stock.supermarketLtMean'), 6)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'stock.minReachMin'), 4.8)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'stock.lineSideEmptyMin'), (15 * T) / 60)).toBeLessThan(DET_TOL);
    console.info(
      `[P17 A-64 Hand] lineSideLtMean ${kpi(r, 'stock.lineSideLtMean').toFixed(6)} (erw. ${String(8.45 + constLt)}), supermarketLtMean ${kpi(r, 'stock.supermarketLtMean').toFixed(6)}, minReachMin ${kpi(r, 'stock.minReachMin').toFixed(6)}, lineSideEmptyMin ${kpi(r, 'stock.lineSideEmptyMin').toFixed(6)}`,
    );
  });

  it('(1) ohne Planverbrauch am Verbauort: minReachMin undefiniert (NaN), Bestände konstant', () => {
    const s = handCase();
    s.bom = [];
    const r = newModel(s, 2026, 0).run();
    expect(Number.isNaN(kpi(r, 'stock.minReachMin'))).toBe(true);
    expect(
      relErr(
        kpi(r, 'stock.lineSideLtMean'),
        5 + 7 + 0 + 2 + (10 + 4 + 2) + (5 + 9 + 7 + 10 + 6) + 2,
      ),
    ).toBeLessThan(DET_TOL);
  });

  const cases: { name: string; s: () => Scenario; reps: number[] }[] = [
    {
      name: 'Demo v0',
      s: () => {
        const s = structuredClone(loadDemo());
        s.experiment = { ...s.experiment, warmUpS: 7200, runLengthS: 28_800 };
        return s;
      },
      reps: [0, 1, 2],
    },
    {
      name: 'Demo v1',
      s: () => {
        const s = structuredClone(loadDemoV1());
        s.experiment = { ...s.experiment, warmUpS: 7200, runLengthS: 28_800 };
        return s;
      },
      reps: [0, 1, 2, 3, 4],
    },
  ];

  it.each(cases)('(2) Konsistenz $name, Laufende und Zwischenstände', ({ s: make, reps }) => {
    const s = make();
    const W = s.experiment.warmUpS;
    let checks = 0;
    for (const rep of reps) {
      const m = newModel(s, 2026, rep);
      for (const t of [W + 3600, W + 4 * 3600 + 17, Number.POSITIVE_INFINITY]) {
        m.advance(t);
        const r = m.results();
        const e = expected(s, r);
        expect(relErr(kpi(r, 'stock.lineSideLtMean'), e.line)).toBeLessThan(DET_TOL);
        expect(relErr(kpi(r, 'stock.supermarketLtMean'), e.sm)).toBeLessThan(DET_TOL);
        expect(relErr(kpi(r, 'stock.lineSideEmptyMin'), e.emptyMin)).toBeLessThan(DET_TOL);
        expect(relErr(kpi(r, 'stock.minReachMin'), e.reach)).toBeLessThan(DET_TOL);
        expect(e.line).toBeGreaterThan(0);
        checks++;
      }
    }
    expect(checks).toBe(reps.length * 3);
  });
});
