import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Scenario } from '../domain/schema/scenario';
import { setBaseHeadcount, setKanbanCards, setTuggerCycle } from '../domain/planning/levers';
import { parseScenarioJson } from '../io/scenario-json';
import { runReplication } from '../sim/experiment/batch';
import { prepareBaseline } from './costs';
import { evaluateMission, type KpiRow } from './evaluate';
import { MISSIONS, missionById } from './missions';

const parsed = parseScenarioJson(
  readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
);
if (!parsed.ok) throw new Error('Demo-Szenario ungültig');
const demo: Scenario = parsed.scenario;

const kpisOf = (s: Scenario): KpiRow[] =>
  Array.from(
    { length: s.experiment.replications },
    (_, r) => runReplication(s, s.experiment.seed, r).kpis,
  );

const baseCache = new Map<string, KpiRow[]>();
function check(id: string, edit: (d: Scenario) => void) {
  const mission = missionById(id);
  if (!mission) throw new Error(id);
  const baseline = prepareBaseline(demo, mission);
  const cand = structuredClone(baseline);
  edit(cand);
  const base = baseCache.get(id) ?? kpisOf(baseline);
  baseCache.set(id, base);
  return {
    baselineEval: evaluateMission(mission, baseline, baseline, base, base),
    evaluation: evaluateMission(mission, baseline, cand, base, kpisOf(cand)),
  };
}

const airbag14 = (d: Scenario) => {
  setKanbanCards(d, 'LR-040', '81-5001-L', 14);
};

describe('Missionen (US-402): Ausgangslage verfehlt, Lösungsweg erreicht die Ziele', () => {
  it('drei gültige Missionen mit Zielen, Restriktionen und Budget', () => {
    expect(MISSIONS).toHaveLength(4);
    for (const m of MISSIONS) {
      expect(m.goals.length).toBeGreaterThan(0);
      expect(m.constraints.some((c) => c.kind === 'maxBudget')).toBe(true);
      expect(m.baselineScenarioId).toBe(demo.meta.id);
    }
  });

  it('Fehlteile: 14 Karten für Airbag LL lösen die Mission, die Ausgangslage nicht', () => {
    const { baselineEval, evaluation } = check('missing-parts', airbag14);
    expect(baselineEval.goals.every((g) => !g.met)).toBe(true);
    expect(baselineEval.passed).toBe(false);
    expect(evaluation.passed).toBe(true);
    expect(evaluation.investmentEur).toBe(4 * 20);
    expect(evaluation.score.total).toBeGreaterThan(baselineEval.score.total);
  }, 60_000);

  it('Fehlteile: alternativ 20-min-Zyklus ohne Investition', () => {
    const { evaluation } = check('missing-parts', (d) => {
      setTuggerCycle(d, 'RZ-ROUTE-1', 20);
    });
    expect(evaluation.passed).toBe(true);
    expect(evaluation.investmentEur).toBe(0);
  }, 60_000);

  it('Logistikkosten: Fehlteile beheben senkt die Kosten je Einheit ohne Überlast', () => {
    const { baselineEval, evaluation } = check('logistics-cost', airbag14);
    expect(baselineEval.passed).toBe(false);
    const cost = baselineEval.goals.find((g) => g.goal.kpi === 'game.logisticsCostEurPerUnit');
    expect(cost?.met).toBe(false);
    expect(evaluation.passed).toBe(true);
    expect(evaluation.costPerUnit.candidate).toBeLessThan(evaluation.costPerUnit.baseline);
  }, 60_000);

  it('Logistikkosten: Personalabbau überlastet den Staplerpool und verfehlt die Mission', () => {
    const { evaluation } = check('logistics-cost', (d) => {
      airbag14(d);
      setBaseHeadcount(d, 'forkliftDriver', 5);
    });
    expect(evaluation.passed).toBe(false);
    const util = evaluation.goals.find((g) => g.goal.kpi === 'forklift.utilization');
    expect(util?.met).toBe(false);
    expect(util?.mean).toBeGreaterThan(0.85);
  }, 60_000);

  // Kartenzahlen nach ADR-0010 für T_WBZ = 40 min (20-min-Zyklus), Logistik-Review US-402
  const cards40: readonly [string, string, number][] = [
    ['LR-010', '07-0950', 2],
    ['LR-040', '81-5001-L', 10],
    ['LR-040', '81-5001-R', 3],
    ['LR-050', '81-6001', 4],
    ['LR-050', '81-6002', 6],
    ['LR-050', '81-6101', 6],
    ['LR-050', '81-6102', 7],
    ['LR-050', '81-6103', 5],
    ['LR-060', '81-7001', 5],
  ];

  it('Bestand: 20-min-Zyklus mit Karten nach Formel senkt den Bandbestand ohne Fehlteile', () => {
    const { baselineEval, evaluation } = check('line-stock', (d) => {
      setTuggerCycle(d, 'RZ-ROUTE-1', 20);
      for (const [pou, part, n] of cards40) setKanbanCards(d, pou, part, n);
    });
    expect(baselineEval.passed).toBe(false);
    expect(evaluation.passed).toBe(true);
    expect(evaluation.investmentEur).toBe(0);
  }, 60_000);

  it('Bestand: pauschale Kartenkürzung lässt Fehlteile bestehen und verfehlt die Mission', () => {
    const { evaluation } = check('line-stock', (d) => {
      setTuggerCycle(d, 'RZ-ROUTE-1', 20);
      for (const p of d.supply)
        if (p.kind === 'kanban' && p.tuggerRouteId)
          setKanbanCards(d, p.pointOfUseId, p.partNo, Math.max(2, Math.ceil((p.cards * 2) / 3)));
    });
    expect(evaluation.passed).toBe(false);
    const stop = evaluation.goals.find((g) => g.goal.kpi === 'stopMissingPartMin');
    expect(stop?.met).toBe(false);
  }, 60_000);

  it('Bestand: nur kürzerer Zyklus erhöht den Bandbestand und verfehlt das Ziel', () => {
    const { evaluation } = check('line-stock', (d) => {
      setTuggerCycle(d, 'RZ-ROUTE-1', 20);
    });
    const stock = evaluation.goals.find((g) => g.goal.kpi === 'stock.lineSideLtMean');
    expect(stock?.met).toBe(false);
    expect(stock?.mean).toBeGreaterThan(stock?.baselineMean ?? Infinity);
  }, 60_000);

  // Karten nach ADR-0010 für T_WBZ = 1,5 h: Wiederbeschaffungszeit zuzüglich halber Ausfalldauer
  const cards90: readonly [string, string, number][] = [
    ['LR-020', '07-0812', 3],
    ['LR-040', '81-5001-L', 21],
    ['LR-040', '81-5001-R', 5],
    ['LR-050', '81-6001', 7],
    ['LR-050', '81-6002', 12],
    ['LR-050', '81-6101', 9],
    ['LR-050', '81-6102', 13],
    ['LR-050', '81-6103', 7],
    ['LR-060', '81-7001', 10],
  ];

  it('Routenzugausfall (US-403): Puffer nach Formel für 1,5 h überbrücken den Ausfall', () => {
    const { baselineEval, evaluation } = check('tugger-outage', (d) => {
      for (const [pou, part, n] of cards90) setKanbanCards(d, pou, part, n);
    });
    expect(baselineEval.passed).toBe(false);
    expect(evaluation.passed).toBe(true);
    expect(evaluation.investmentEur).toBeLessThanOrEqual(800);
  }, 60_000);

  it('Routenzugausfall: nur S-1 beheben reicht nicht, der Ausfall stoppt das Band', () => {
    const { evaluation } = check('tugger-outage', airbag14);
    const stop = evaluation.goals.find((g) => g.goal.kpi === 'stopMissingPartMin');
    expect(stop?.met).toBe(false);
    expect(evaluation.passed).toBe(false);
  }, 60_000);
});
