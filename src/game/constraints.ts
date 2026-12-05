import type { Scenario } from '../domain/schema/scenario';
import { investmentTotal, investments } from './costs';
import type { Mission, MissionConstraint } from './mission';

/** Zustand einer Restriktion für einen Planungsstand. */
export interface ConstraintStatus {
  readonly constraint: MissionConstraint | { readonly kind: 'experimentFixed' };
  readonly ok: boolean;
  /** Istwert (Anzahl, Kopfzahl, EUR) bzw. Zahl der verletzten Objekte. */
  readonly actual: number;
  /** Grenzwert; bei festen Vorgaben 0 zulässige Abweichungen. */
  readonly limit: number;
  /** Betroffene Objekte (fixedObjects). */
  readonly refs?: readonly string[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Höchste Kopfzahl einer Rolle über alle Besetzungsregeln, die für die Schichtart gelten
 * (Regeln mit `'*'` gelten für jede Schichtart). Fehlt die Rolle in allen Regeln, gilt 0.
 */
export function maxHeadcountOf(s: Scenario, role: string, shiftTypeId?: string): number {
  let max = 0;
  for (const r of s.personnel?.staffing ?? []) {
    if (shiftTypeId !== undefined && r.shiftTypeId !== '*' && r.shiftTypeId !== shiftTypeId)
      continue;
    max = Math.max(max, (r.headcount as Record<string, number | undefined>)[role] ?? 0);
  }
  return max;
}

function status(
  c: MissionConstraint,
  baseline: Scenario,
  s: Scenario,
  invested: () => number,
): ConstraintStatus {
  switch (c.kind) {
    case 'maxVehicles': {
      const kindOf = new Map(s.catalog.vehicleTypes.map((t) => [t.id, t.kind] as const));
      const n = s.fleet.filter((v) => kindOf.get(v.typeId) === c.vehicleKind).length;
      return { constraint: c, ok: n <= c.count, actual: n, limit: c.count };
    }
    case 'maxHeadcount': {
      const n = maxHeadcountOf(s, c.role, c.shiftTypeId);
      return { constraint: c, ok: n <= c.count, actual: n, limit: c.count };
    }
    case 'maxBudget': {
      const eur = invested();
      return { constraint: c, ok: eur <= c.eur + 1e-9, actual: eur, limit: c.eur };
    }
    case 'shiftPlanFixed': {
      const changed = same(s.calendar, baseline.calendar) ? 0 : 1;
      return { constraint: c, ok: changed === 0, actual: changed, limit: 0 };
    }
    case 'fixedObjects': {
      const now = new Map(s.layout.objects.map((o) => [o.id, o] as const));
      const before = new Map(baseline.layout.objects.map((o) => [o.id, o] as const));
      const refs = c.objectIds.filter((id) => {
        const a = now.get(id);
        const b = before.get(id);
        if (!b) return false;
        return !a || !same(a.rect, b.rect) || a.rotation !== b.rotation;
      });
      return { constraint: c, ok: refs.length === 0, actual: refs.length, limit: 0, refs };
    }
  }
}

/**
 * Prüft alle Restriktionen einer Mission für einen Planungsstand. Implizit gilt immer ein fester
 * Versuchsrahmen (Startwert, Replikationen, Einschwingphase, Auswertungszeitraum), weil die
 * Zielprüfung gemeinsame Zufallszahlen mit der Ausgangslage voraussetzt (A-73).
 */
export function checkConstraints(
  mission: Mission,
  baseline: Scenario,
  s: Scenario,
): ConstraintStatus[] {
  let eur: number | undefined;
  const invested = () => (eur ??= investmentTotal(investments(baseline, s)));
  const out = mission.constraints.map((c) => status(c, baseline, s, invested));
  const expChanged = same(s.experiment, baseline.experiment) ? 0 : 1;
  out.push({
    constraint: { kind: 'experimentFixed' },
    ok: expChanged === 0,
    actual: expChanged,
    limit: 0,
  });
  return out;
}

/**
 * Restriktionen, die eine Änderung `prev → next` neu verletzt oder weiter verschärft. Eine
 * Änderung, die eine bestehende Verletzung abbaut, bleibt zulässig (z. B. nach dem Laden).
 */
export function newViolations(
  mission: Mission,
  baseline: Scenario,
  prev: Scenario,
  next: Scenario,
): ConstraintStatus[] {
  const before = checkConstraints(mission, baseline, prev);
  return checkConstraints(mission, baseline, next).filter((c, i) => {
    if (c.ok) return false;
    const b = before[i];
    return !b || b.ok || c.actual > b.actual;
  });
}
