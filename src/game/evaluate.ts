import type { Scenario } from '../domain/schema/scenario';
import { confidenceInterval } from '../sim/experiment/confidence';
import type { ConstraintStatus } from './constraints';
import { checkConstraints } from './constraints';
import {
  capitalCostPerYear,
  costKpis,
  investmentTotal,
  investments,
  type InvestmentItem,
} from './costs';
import type { Mission, MissionGoal } from './mission';

/** Konfidenzniveau der Zielprüfung (wie im Versuch, US-302). */
export const MISSION_CONFIDENCE = 0.95;

/** Kennzahlen einer Replikation, ergänzt um die Kostenkennzahlen `game.*`. */
export type KpiRow = Readonly<Record<string, number>>;

export interface GoalResult {
  readonly goal: MissionGoal;
  /** Zielwert in Einheiten der Kennzahl (bei relativen Zielen: Faktor · Mittel der Ausgangslage). */
  readonly targetValue: number;
  readonly baselineMean: number;
  readonly mean: number;
  /**
   * Konfidenzintervall, an dem das Ziel geprüft wird: bei absoluten Zielen das der Kennzahl,
   * bei relativen Zielen das gepaarte der Differenz X − Faktor · B (gemeinsame Zufallszahlen),
   * zurückgerechnet auf die Einheit der Kennzahl (Grenze + Faktor · Mittel B).
   */
  readonly low: number;
  readonly high: number;
  /** Ziel erreicht: maßgebliche Intervallgrenze auf der richtigen Seite des Zielwerts. */
  readonly met: boolean;
  /** Mittelwert erreicht das Ziel, das Intervall aber noch nicht (mehr Replikationen oder Abstand). */
  readonly meanOnly: boolean;
  /** Fortschritt des Mittelwerts von der Ausgangslage zum Ziel (0 … 1, für den Score). */
  readonly progress: number;
}

function values(rows: readonly KpiRow[], kpi: string): number[] {
  return rows.map((r) => r[kpi] ?? Number.NaN);
}

const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/**
 * Zielprüfung über die untere bzw. obere Grenze des Konfidenzintervalls (US-402): Ein Ziel
 * „≥“ gilt als erreicht, wenn die untere Grenze den Zielwert erreicht, ein Ziel „≤“, wenn die
 * obere Grenze ihn nicht überschreitet. Ein günstiger Mittelwert allein genügt nicht.
 */
export function evaluateGoal(
  goal: MissionGoal,
  base: readonly KpiRow[],
  cand: readonly KpiRow[],
  level = MISSION_CONFIDENCE,
): GoalResult {
  const x = values(cand, goal.kpi);
  const b = values(base, goal.kpi);
  const mb = mean(b);
  const mx = mean(x);
  const valid = x.length >= 2 && x.every(Number.isFinite) && Number.isFinite(mb);
  const targetValue = goal.relativeToBaseline ? goal.target * mb : goal.target;
  let low = Number.NaN;
  let high = Number.NaN;
  if (valid) {
    if (goal.relativeToBaseline && b.length === x.length && b.every(Number.isFinite)) {
      const d = confidenceInterval(
        x.map((xi, i) => xi - goal.target * (b[i] ?? Number.NaN)),
        level,
      );
      low = d.low + targetValue;
      high = d.high + targetValue;
    } else {
      const ci = confidenceInterval(x, level);
      low = ci.low;
      high = ci.high;
    }
  }
  const ge = goal.op === '>=';
  const met = valid && (ge ? low >= targetValue : high <= targetValue);
  const meanOk = valid && (ge ? mx >= targetValue : mx <= targetValue);
  const span = targetValue - mb;
  const progress = !valid
    ? 0
    : Math.abs(span) < 1e-12
      ? meanOk
        ? 1
        : 0
      : Math.min(1, Math.max(0, (mx - mb) / span));
  return {
    goal,
    targetValue,
    baselineMean: mb,
    mean: mx,
    low,
    high,
    met,
    meanOnly: meanOk && !met,
    progress,
  };
}

export interface ScoreBreakdown {
  readonly goals: number;
  readonly cost: number;
  readonly budget: number;
  readonly total: number;
  readonly max: number;
}

export interface MissionEvaluation {
  readonly goals: readonly GoalResult[];
  readonly constraints: readonly ConstraintStatus[];
  readonly investments: readonly InvestmentItem[];
  readonly investmentEur: number;
  readonly budgetEur: number | undefined;
  /** Kosten je Einheit (Mittel) der Ausgangslage und des Planungsstands. */
  readonly costPerUnit: { readonly baseline: number; readonly candidate: number };
  readonly score: ScoreBreakdown;
  /** Bestanden: alle Ziele erreicht und alle Restriktionen eingehalten. */
  readonly passed: boolean;
}

/** Kennzahlen je Replikation um die Kostenkennzahlen ergänzen. */
export function withCostKpis(
  rows: readonly KpiRow[],
  scenario: Scenario,
  capitalPerYear: number,
): KpiRow[] {
  return rows.map((k) => ({ ...k, ...costKpis(k, scenario, capitalPerYear) }));
}

/**
 * Bewertung eines Planungsstands gegenüber der Ausgangslage. Score (A-74): Zielpunkte je Ziel
 * voll bei erreichtem Ziel, sonst höchstens 90 % nach Fortschritt des Mittelwerts; Kostenpunkte
 * linear in der relativen Änderung der Kosten je Einheit (halbe Punkte bei Gleichstand, volle bei
 * −costSpan, keine bei +costSpan); Budgetpunkte für den nicht ausgeschöpften Budgetanteil.
 */
export function evaluateMission(
  mission: Mission,
  baseline: Scenario,
  candidate: Scenario,
  baseKpis: readonly KpiRow[],
  candKpis: readonly KpiRow[],
): MissionEvaluation {
  const items = investments(baseline, candidate);
  const invest = investmentTotal(items);
  const base = withCostKpis(baseKpis, baseline, 0);
  const cand = withCostKpis(candKpis, candidate, capitalCostPerYear(items));
  const goals = mission.goals.map((g) => evaluateGoal(g, base, cand));
  const constraints = checkConstraints(mission, baseline, candidate);
  const budgetC = mission.constraints.find((c) => c.kind === 'maxBudget');
  const budgetEur = budgetC?.kind === 'maxBudget' ? budgetC.eur : undefined;
  const cb = mean(values(base, 'game.costEurPerUnit'));
  const cc = mean(values(cand, 'game.costEurPerUnit'));
  const sc = mission.scoring;
  const goalPts =
    (sc.goalPoints / goals.length) *
    goals.reduce((a, g) => a + (g.met ? 1 : Math.min(0.9, g.progress)), 0);
  const rel = cb > 0 && Number.isFinite(cc) ? (cb - cc) / cb : 0;
  const costPts = sc.costPoints * Math.min(1, Math.max(0, 0.5 + rel / (2 * sc.costSpan)));
  const budgetPts =
    sc.budgetPoints *
    (budgetEur !== undefined && budgetEur > 0
      ? Math.min(1, Math.max(0, 1 - invest / budgetEur))
      : invest > 0
        ? 0
        : 1);
  const r = (v: number) => Math.round(v);
  const score = {
    goals: r(goalPts),
    cost: r(costPts),
    budget: r(budgetPts),
    total: r(goalPts) + r(costPts) + r(budgetPts),
    max: sc.goalPoints + sc.costPoints + sc.budgetPoints,
  };
  return {
    goals,
    constraints,
    investments: items,
    investmentEur: invest,
    budgetEur,
    costPerUnit: { baseline: cb, candidate: cc },
    score,
    passed: goals.every((g) => g.met) && constraints.every((c) => c.ok),
  };
}
