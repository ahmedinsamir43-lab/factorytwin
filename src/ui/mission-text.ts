import type { Scenario } from '../domain/schema/scenario';
import type { ConstraintStatus } from '../game/constraints';
import type { InvestmentItem } from '../game/costs';
import type { MissionGoal } from '../game/mission';
import type { MessageKey } from '../i18n';
import { formatCalendarClock } from '../render/interpolation';
import type { Disruption } from '../domain/schema/scenario';
import type { EditAction } from '../store/scenario-store';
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

const objectName = (s: Scenario, id: string) =>
  s.layout.objects.find((o) => o.id === id)?.name ?? id;

const vehicleKindOf = (t: T, s: Scenario, typeId: string) => {
  const kind = s.catalog.vehicleTypes.find((v) => v.id === typeId)?.kind;
  return kind ? t(`vehicle.${kind}` as MessageKey) : typeId;
};

/** Routenzugroute als „Routenzug, Route n“ (die Route trägt keine eigene Bezeichnung). */
export const routeLabel = (t: T, s: Scenario, routeId: string) =>
  t('lever.routeName', { n: s.tuggerRoutes.findIndex((r) => r.id === routeId) + 1 });

/** Investitionsposten mit Bezeichnungen statt interner Referenzen (UI-Review US-402 M6). */
export function investmentText(t: T, it: InvestmentItem, s: Scenario): string {
  switch (it.kind) {
    case 'vehicle': {
      const typeId = s.fleet.find((v) => v.id === it.ref)?.typeId ?? it.ref;
      return t('mission.invest.vehicle', { kind: vehicleKindOf(t, s, typeId) });
    }
    case 'container': {
      const [pou = '', part = ''] = it.ref.split('/');
      return t('mission.invest.container', { qty: it.qty, part, pou: objectName(s, pou) });
    }
    case 'way':
      return t('mission.invest.way', { ref: it.ref, qty: it.qty });
    default:
      return t(`mission.invest.${it.kind}`, { ref: objectName(s, it.ref) });
  }
}

/** Änderung als kurzer, übersetzter Ausdruck für die Ablehnungsmeldung (UI-Review US-402 H1). */
export function actionText(t: T, a: EditAction, s: Scenario): string {
  switch (a.kind) {
    case 'move':
    case 'rotate':
    case 'delete':
    case 'place':
      return t(`mission.action.${a.kind}`, { obj: objectName(s, a.objectId) });
    case 'wayAdd':
    case 'wayChange':
    case 'wayDelete':
    case 'import':
      return t(`mission.action.${a.kind}`);
    case 'cards':
      return t('mission.action.cards', { part: a.partNo, pou: objectName(s, a.pointOfUseId) });
    case 'cycle':
      return t('mission.action.cycle', { route: routeLabel(t, s, a.routeId) });
    case 'staff':
      return t('mission.action.staff', {
        role: t(`role.${a.role}` as MessageKey),
        delta: a.delta > 0 ? `+${String(a.delta)}` : `−${String(-a.delta)}`,
      });
    case 'vehicleAdd':
    case 'vehicleRemove':
      return t(`mission.action.${a.kind}`, { kind: vehicleKindOf(t, s, a.typeId) });
  }
}

/** Relative Änderung als Text, z. B. „+3,6 / +9,0 %“. */
export function deltaText(
  num: Num,
  base: number,
  value: number,
  digits: number,
  unit = '',
): string {
  const d = value - base;
  const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±');
  const abs = `${sign(d)}${num(Math.abs(d), digits)}${unit ? ` ${unit}` : ''}`;
  if (base === 0) return abs;
  const rel = d / Math.abs(base);
  return `${abs} / ${sign(rel)}${num(Math.abs(rel) * 100, 1)} %`;
}

/** Störereignis einer Mission als Satz mit Uhrzeit des Kalenders (US-403). */
const clockOf = (t: T, s: Scenario) => (atS: number) =>
  formatCalendarClock(
    atS,
    s.calendar?.startWeekday ?? 1,
    s.calendar?.startTime ?? '00:00',
    t('run.weekdays').split(','),
  );

/** Geplanter Zeitpunkt einer Anlieferung: Fensterbeginn plus Wiederholabstand je Wiederholung. */
const deliveryAtS = (s: Scenario, windowId: string, occurrence: number) => {
  const w = s.inbound?.windows.find((x) => x.id === windowId);
  return w ? w.startS + (occurrence - 1) * w.periodS : undefined;
};

/**
 * Platzhalter für Missionstexte aus den Missionsdaten – Zielwerte `{g1}`…, Budget `{budget}` und
 * erstes Störereignis `{at}`, `{min}` –, damit Text und Daten nicht auseinanderlaufen
 * (UI-Review US-403 N6, Nachprüfung M3).
 */
export function briefParams(
  t: T,
  num: Num,
  mission: {
    readonly goals: readonly MissionGoal[];
    readonly constraints: readonly { readonly kind: string; readonly eur?: number }[];
    readonly disruptions?: readonly Disruption[];
  },
  s: Scenario | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  // Zielwerte {g1}, {g2}, … : relative Ziele als Änderung in %, Anteile in %, sonst der Wert
  mission.goals.forEach((g, i) => {
    const pct = goalFormat(g.kpi).pct;
    out[`g${String(i + 1)}`] = g.relativeToBaseline
      ? num(Math.abs(g.target - 1) * 100, 0)
      : num(pct ? g.target * 100 : g.target, 0);
  });
  const budget = mission.constraints.find((c) => c.kind === 'maxBudget');
  if (budget?.eur !== undefined) out.budget = num(budget.eur, 0);
  const d = mission.disruptions?.[0];
  if (d && s && d.kind !== 'supplierDelay') {
    out.at = clockOf(t, s)(d.atS);
    out.min = num(d.durationS / 60, 0);
  }
  return out;
}

export function disruptionText(t: T, num: Num, d: Disruption, s: Scenario): string {
  const clock = clockOf(t, s);
  switch (d.kind) {
    case 'vehicleDown': {
      const typeId = s.fleet.find((v) => v.id === d.vehicleId)?.typeId ?? d.vehicleId;
      return t('mission.disruption.vehicleDown', {
        kind: vehicleKindOf(t, s, typeId),
        id: d.vehicleId,
        at: clock(d.atS),
        min: num(d.durationS / 60, 0),
      });
    }
    case 'stationDown':
      return t('mission.disruption.stationDown', {
        id: d.stationId,
        at: clock(d.atS),
        min: num(d.durationS / 60, 0),
      });
    case 'supplierDelay': {
      // mit geplantem Zeitpunkt wie die übrigen Störarten (UI-Review US-403 N5)
      const at = deliveryAtS(s, d.inboundWindowId, d.occurrence);
      return t('mission.disruption.supplierDelay', {
        id: d.inboundWindowId,
        at: at === undefined ? t('mission.disruption.nth', { n: d.occurrence }) : clock(at),
        min: num(d.extraDelayS / 60, 0),
      });
    }
  }
}
