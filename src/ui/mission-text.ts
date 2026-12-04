import type { Scenario } from '../domain/schema/scenario';
import type { ConstraintStatus } from '../game/constraints';
import type { InvestmentItem } from '../game/costs';
import type { MissionGoal } from '../game/mission';
import type { MessageKey } from '../i18n';
import { isKnownType } from './flow-matrix';
import { KPI_DEFS } from './kpi-defs';

type T = (key: MessageKey, params?: Record<string, string | number>) => string;
type Num = (v: number, digits: number) => string;

/** Einheit und Nachkommastellen einer Zielkennzahl (Kernkennzahl oder Kostenkennzahl `game.*`). */
export function goalFormat(kpi: string): {
  unit: MessageKey | '%' | '';
  digits: number;
  pct: boolean;
} {
  if (kpi.startsWith('game.') && kpi.endsWith('PerUnit'))
    return { unit: 'unit.eurPerUnit', digits: 2, pct: false };
  const def = KPI_DEFS.find((d) => d.key === kpi);
  if (!def) return { unit: '', digits: 2, pct: false };
  return { unit: def.unit, digits: def.digits, pct: def.format === 'pct' };
}

export const goalLabel = (t: T, kpi: string) => t(`mission.kpi.${kpi}` as MessageKey);
export const opText = (op: MissionGoal['op']) => (op === '>=' ? '≥' : '≤');

/** Wert einer Zielkennzahl in ihrer Einheit (Anteile in %). */
export function formatGoalValue(
  t: T,
  num: Num,
  kpi: string,
  v: number,
): { value: string; unit: string } {
  const f = goalFormat(kpi);
  if (f.pct) return { value: num(v * 100, f.digits), unit: '%' };
  return { value: num(v, f.digits), unit: f.unit === '' || f.unit === '%' ? f.unit : t(f.unit) };
}

/** Ziel als Satz, z. B. „Ausbringung ≥ 105 % der Ausgangslage“. */
export function goalText(t: T, num: Num, g: MissionGoal): string {
  const kpi = goalLabel(t, g.kpi);
  if (g.relativeToBaseline)
    return t('mission.goal.rel', { kpi, op: opText(g.op), pct: `${num(g.target * 100, 0)} %` });
  const { value, unit } = formatGoalValue(t, num, g.kpi, g.target);
  return t('mission.goal.abs', { kpi, op: opText(g.op), value, unit }).trim();
}

export const eur = (num: Num, v: number) => `${num(v, 0)} €`;

/** Restriktion als Satz mit Istwert. */
export function constraintText(t: T, num: Num, c: ConstraintStatus, s: Scenario): string {
  const k = c.constraint;
  switch (k.kind) {
    case 'maxVehicles':
      return t('mission.c.maxVehicles', {
        count: k.count,
        kind: t(`vehicle.${k.vehicleKind}` as MessageKey),
      });
    case 'maxHeadcount':
      return k.shiftTypeId
        ? t('mission.c.maxHeadcount.shift', {
            count: k.count,
            role: t(`role.${k.role}` as MessageKey),
            shift: k.shiftTypeId,
          })
        : t('mission.c.maxHeadcount', { count: k.count, role: t(`role.${k.role}` as MessageKey) });
    case 'maxBudget':
      return t('mission.c.maxBudget', { eur: eur(num, k.eur) });
    case 'shiftPlanFixed':
      return t('mission.c.shiftPlanFixed');
    case 'fixedObjects': {
      const typeOf = new Map(s.layout.objects.map((o) => [o.id, o.type] as const));
      const types = [...new Set(k.objectIds.map((id) => typeOf.get(id) ?? id))];
      return t('mission.c.fixedObjects', {
        list: types.map((ty) => (isKnownType(ty) ? t(`type.${ty}` as MessageKey) : ty)).join(', '),
      });
    }
    case 'experimentFixed':
      return t('mission.c.experimentFixed', {
        n: s.experiment.replications,
        seed: s.experiment.seed,
      });
  }
}

/** Istwert einer verletzten Restriktion (Anzahl, Kopfzahl, EUR; bei festen Vorgaben entfällt er). */
export function constraintActual(num: Num, c: ConstraintStatus): string | undefined {
  switch (c.constraint.kind) {
    case 'maxVehicles':
    case 'maxHeadcount':
      return String(c.actual);
    case 'maxBudget':
      return eur(num, c.actual);
    case 'fixedObjects':
      return c.refs?.join(', ');
    default:
      return undefined;
  }
}

export function investmentText(t: T, it: InvestmentItem): string {
  return t(`mission.invest.${it.kind}`, { ref: it.ref, qty: it.qty });
}
