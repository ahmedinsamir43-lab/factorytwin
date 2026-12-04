import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../domain/schema/scenario';
import { addVehicle, setBaseHeadcount, setKanbanCards } from '../domain/planning/levers';
import { checkConstraints, maxHeadcountOf, newViolations } from './constraints';
import {
  COST_RATES,
  capitalCostPerYear,
  costKpis,
  investmentTotal,
  investments,
  prepareBaseline,
} from './costs';
import { evaluateGoal, evaluateMission } from './evaluate';
import { missionById } from './missions';
import type { Mission } from './mission';

const demo = (): Scenario =>
  scenarioSchema.parse(
    JSON.parse(
      readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
    ),
  );
const mission = (id: string): Mission => {
  const m = missionById(id);
  if (!m) throw new Error(id);
  return m;
};

describe('Kostenmodell (A-72)', () => {
  it('Ausgangslage übernimmt die Fahrzeugkostensätze der Mission', () => {
    const b = prepareBaseline(demo(), mission('missing-parts'));
    const sta = b.catalog.vehicleTypes.find((t) => t.kind === 'forklift');
    expect(sta?.costs).toEqual({ investEur: 35_000, operatingEurPerH: 5 });
  });

  it('Investitionen: neue Fahrzeuge, zusätzliche Ladungsträger, neue und umgesetzte Objekte, neue Wege', () => {
    const base = prepareBaseline(demo(), mission('missing-parts'));
    const c = structuredClone(base);
    addVehicle(c, 'VT-STA');
    setKanbanCards(c, 'LR-040', '81-5001-L', 13); // +3 KLT
    setKanbanCards(c, 'LR-050', '81-6002', 5); // weniger Karten: keine Gutschrift
    const sm = c.layout.objects.find((o) => o.id === 'SM-1');
    if (sm) sm.rect.x += 1;
    c.layout.ways.push({
      id: 'W-NEU',
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      widthM: 3,
      usage: 'vehicle',
      direction: 'both',
      allowedVehicleKinds: ['forklift'],
    });
    const items = investments(base, c);
    const byKind = Object.fromEntries(items.map((i) => [i.kind, i.eur]));
    expect(byKind.vehicle).toBe(35_000);
    expect(byKind.container).toBe(3 * COST_RATES.containerEur.KLT);
    expect(byKind.way).toBe(10 * COST_RATES.wayEurPerM);
    const smArea = sm ? sm.rect.w * sm.rect.h : 0;
    expect(byKind.relocation).toBe(
      Math.round(
        smArea * (COST_RATES.objectEurPerM2.supermarket ?? 0) * COST_RATES.relocationShare,
      ),
    );
    expect(investmentTotal(items)).toBe(items.reduce((a, i) => a + i.eur, 0));
  });

  it('Kapitalkosten: Abschreibung I/N plus Zinsen auf I/2', () => {
    const cap = capitalCostPerYear([
      { kind: 'vehicle', ref: 'X', qty: 1, unitEur: 80_000, eur: 80_000 },
    ]);
    expect(cap).toBeCloseTo(80_000 / 8 + 0.06 * 40_000, 9);
  });

  it('Kosten je Einheit aus Personal, Fahrzeugbetrieb und Kapital', () => {
    const s = prepareBaseline(demo(), mission('missing-parts'));
    const k = costKpis(
      {
        finishedUnits: 1000,
        operatingH: 20,
        'personnel.costEur': 20_000,
        'personnel.logisticsCostEurPerUnit': 10,
      },
      s,
      25_000,
    );
    const vehicle = (6 + 6 * 5) * 20; // 1 Routenzug à 6 €/h, 6 Stapler à 5 €/h
    const capital = 25_000 / 250; // ein Arbeitstag
    expect(k['game.vehicleCostEur']).toBeCloseTo(vehicle, 9);
    expect(k['game.capitalCostEur']).toBeCloseTo(capital, 9);
    expect(k['game.costEurPerUnit']).toBeCloseTo((20_000 + vehicle + capital) / 1000, 9);
    expect(k['game.logisticsCostEurPerUnit']).toBeCloseTo((10_000 + vehicle + capital) / 1000, 9);
  });
});

describe('Restriktionen (US-402)', () => {
  it('Fahrzeuganzahl, Kopfzahl, Budget, Schichtplan, feste Objekte, Versuchsrahmen', () => {
    const m = mission('logistics-cost');
    const base = prepareBaseline(demo(), m);
    expect(checkConstraints(m, base, base).every((c) => c.ok)).toBe(true);
    const c = structuredClone(base);
    setBaseHeadcount(c, 'forkliftDriver', 7);
    addVehicle(c, 'VT-STA'); // 35 000 € > 2 000 €
    if (c.calendar) c.calendar.startTime = '05:00';
    const st = c.layout.objects.find((o) => o.id === 'OBJ-ST-040');
    if (st) st.rotation = 90;
    c.experiment.replications = 5;
    const bad = checkConstraints(m, base, c).filter((x) => !x.ok);
    expect(bad.map((x) => x.constraint.kind).sort()).toEqual(
      ['experimentFixed', 'fixedObjects', 'maxBudget', 'maxHeadcount', 'shiftPlanFixed'].sort(),
    );
    expect(bad.find((x) => x.constraint.kind === 'fixedObjects')?.refs).toEqual(['OBJ-ST-040']);
  });

  it('Kopfzahl je Schichtart berücksichtigt spezifischere Regeln', () => {
    const s = demo();
    s.personnel?.staffing.push({ shiftTypeId: 'N', weekday: '*', headcount: { picker: 2 } });
    expect(maxHeadcountOf(s, 'picker')).toBe(2);
    expect(maxHeadcountOf(s, 'picker', 'F')).toBe(1);
    expect(maxHeadcountOf(s, 'picker', 'N')).toBe(2);
    expect(maxHeadcountOf(s, 'unknownRole')).toBe(0);
  });

  it('nur neue oder verschärfte Verletzungen sperren eine Änderung', () => {
    const m = mission('missing-parts');
    const base = prepareBaseline(demo(), m);
    const over = structuredClone(base);
    setKanbanCards(over, 'LR-040', '81-5001-L', 40); // 30 · 20 € = 600 € > 500 €
    expect(newViolations(m, base, base, over).map((v) => v.constraint.kind)).toEqual(['maxBudget']);
    const less = structuredClone(over);
    setKanbanCards(less, 'LR-040', '81-5001-L', 35);
    expect(newViolations(m, base, over, less)).toEqual([]);
    const more = structuredClone(over);
    setKanbanCards(more, 'LR-040', '81-5001-L', 45);
    expect(newViolations(m, base, over, more)).toHaveLength(1);
  });
});

describe('Zielprüfung über die Konfidenzgrenze (US-402)', () => {
  const rows = (v: readonly number[]) => v.map((x) => ({ k: x }));

  it('absolutes Ziel: untere Grenze muss den Zielwert erreichen', () => {
    const g = { kpi: 'k', op: '>=' as const, target: 10, relativeToBaseline: false };
    const ok = evaluateGoal(g, rows([8, 8, 8]), rows([11, 12, 11.5, 12.5]));
    expect(ok.met).toBe(true);
    const wide = evaluateGoal(g, rows([8, 8, 8]), rows([7, 14, 9, 13]));
    expect(wide.mean).toBeGreaterThan(10);
    expect(wide.met).toBe(false);
    expect(wide.meanOnly).toBe(true);
  });

  it('relatives Ziel: gepaarte Differenz zum Faktor der Ausgangslage', () => {
    const g = { kpi: 'k', op: '>=' as const, target: 1.1, relativeToBaseline: true };
    // gemeinsame Zufallszahlen: Kandidat liegt je Replikation 12 % über der Ausgangslage
    const base = [40, 44, 38, 42, 41];
    const r = evaluateGoal(g, rows(base), rows(base.map((b) => b * 1.12)));
    expect(r.targetValue).toBeCloseTo(1.1 * 41, 9);
    expect(r.met).toBe(true);
    const lt = { ...g, op: '<=' as const, target: 0.9 };
    expect(evaluateGoal(lt, rows(base), rows(base.map((b) => b * 0.95))).met).toBe(false);
    expect(evaluateGoal(lt, rows(base), rows(base.map((b) => b * 0.85))).met).toBe(true);
  });

  it('Fortschritt für den Score: Anteil des Weges von der Ausgangslage zum Ziel', () => {
    const g = { kpi: 'k', op: '<=' as const, target: 30, relativeToBaseline: false };
    const r = evaluateGoal(g, rows([120, 120]), rows([75, 75]));
    expect(r.progress).toBeCloseTo(0.5, 9);
    expect(evaluateGoal(g, rows([120, 120]), rows([150, 150])).progress).toBe(0);
  });

  it('fehlende Kennzahl: Ziel nicht erreicht, kein Fortschritt', () => {
    const g = { kpi: 'fehlt', op: '>=' as const, target: 1, relativeToBaseline: true };
    const r = evaluateGoal(g, rows([1, 2]), rows([3, 4]));
    expect(r.met).toBe(false);
    expect(r.progress).toBe(0);
  });

  it('Score: Ausgangslage erhält halbe Kostenpunkte und volle Budgetpunkte', () => {
    const m = mission('missing-parts');
    const base = prepareBaseline(demo(), m);
    const k = {
      throughputPerH: 40,
      stopMissingPartMin: 120,
      finishedUnits: 960,
      operatingH: 22.5,
      'personnel.costEur': 20_000,
      'personnel.logisticsCostEurPerUnit': 10,
    };
    const e = evaluateMission(m, base, base, [k, k], [k, k]);
    expect(e.passed).toBe(false);
    expect(e.score).toEqual({ goals: 0, cost: 150, budget: 100, total: 250, max: 1000 });
  });
});
