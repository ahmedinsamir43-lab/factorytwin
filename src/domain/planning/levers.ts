import type { Scenario } from '../schema/scenario';
import { personnelRoleIds } from '../schema/scenario';

/**
 * Planungshebel des Editors (US-402): reine Änderungsfunktionen auf einem veränderbaren Szenario
 * (Immer-Entwurf). Sie halten das Szenario gültig, z. B. den Anfangsbestand eines Kanban-Platzes
 * nicht über der Kartenzahl (Prüfung in der Simulation, V-5). Grenzen der Eingabe stehen hier,
 * damit Editor, Missionsprüfung und Tests dieselben Regeln nutzen.
 */

export type PersonnelRole = (typeof personnelRoleIds)[number];

/**
 * Kartenzahl eines Kanban-Regelkreises: höchstens 99 (Eingabegrenze), mindestens 2 bei Auslöser
 * `onEmpty` (Zweibehälterprinzip, Schemaregel), sonst 1.
 */
export const KANBAN_CARDS_MAX = 99;
export const kanbanCardsMin = (trigger: 'onEmpty' | 'onFirstPick') =>
  trigger === 'onEmpty' ? 2 : 1;
/** Routenzugzyklus in Minuten: 10 bis 120 min in 5-min-Schritten (A-71). */
export const CYCLE_MIN_MIN = 10;
export const CYCLE_MAX_MIN = 120;
export const CYCLE_STEP_MIN = 5;
/** Grundbesetzung je Rolle und Schicht: 0 bis 50 Personen (Eingabegrenze). */
export const HEADCOUNT_MAX = 50;

export const kanbanKey = (pointOfUseId: string, partNo: string) => `${pointOfUseId}/${partNo}`;

/**
 * Setzt die Kartenzahl des Kanban-Regelkreises `partNo` am Verbauort `pointOfUseId`. Der
 * Anfangsbestand am Platz sinkt höchstens auf die Kartenzahl (volle Behälter sind gebundene
 * Karten); die Platzkapazität wächst bei Bedarf mit, damit alle Karten einen Stellplatz haben.
 */
export function setKanbanCards(
  d: Scenario,
  pointOfUseId: string,
  partNo: string,
  cards: number,
): void {
  const policy = d.supply.find(
    (p) => p.kind === 'kanban' && p.pointOfUseId === pointOfUseId && p.partNo === partNo,
  );
  if (!policy || policy.kind !== 'kanban') return;
  const min = kanbanCardsMin(policy.trigger);
  const n = Math.round(Math.min(KANBAN_CARDS_MAX, Math.max(min, cards)));
  policy.cards = n;
  const obj = d.layout.objects.find((o) => o.id === pointOfUseId);
  if (!obj || (obj.type !== 'lineRack' && obj.type !== 'stagingArea')) return;
  for (const sl of obj.slots) {
    if (sl.partNo !== partNo) continue;
    sl.initialFullLT = Math.min(sl.initialFullLT, n);
    sl.maxFullLT = Math.max(sl.maxFullLT, n);
  }
}

/** Setzt den Zyklus einer Routenzugroute (fester Takt) in Minuten, gerundet auf das Raster. */
export function setTuggerCycle(d: Scenario, routeId: string, minutes: number): void {
  const route = d.tuggerRoutes.find((r) => r.id === routeId);
  if (!route) return;
  const stepped = Math.round(minutes / CYCLE_STEP_MIN) * CYCLE_STEP_MIN;
  const m = Math.min(CYCLE_MAX_MIN, Math.max(CYCLE_MIN_MIN, stepped));
  route.cycle.intervalS = m * 60;
  // Versatz innerhalb des Zyklus halten
  route.cycle.offsetS = Math.min(route.cycle.offsetS, route.cycle.intervalS - 1);
}

/** Grundbesetzungsregel (Schichtart '*', Wochentag '*', ohne Woche); wird bei Bedarf angelegt. */
function baseRule(d: Scenario) {
  const personnel = d.personnel;
  if (!personnel) return undefined;
  let rule = personnel.staffing.find(
    (r) => r.shiftTypeId === '*' && r.weekday === '*' && r.week === undefined,
  );
  if (!rule) {
    rule = { shiftTypeId: '*', weekday: '*', headcount: {} };
    personnel.staffing.unshift(rule);
    rule = personnel.staffing[0];
  }
  return rule;
}

/** Kopfzahl der Grundbesetzung einer Rolle; spezifischere Regeln bleiben unverändert. */
export function baseHeadcount(s: Scenario, role: PersonnelRole): number | undefined {
  const rule = s.personnel?.staffing.find(
    (r) => r.shiftTypeId === '*' && r.weekday === '*' && r.week === undefined,
  );
  return rule?.headcount[role];
}

/** Setzt die Grundbesetzung einer Rolle je Schicht (0 … HEADCOUNT_MAX). */
export function setBaseHeadcount(d: Scenario, role: PersonnelRole, count: number): void {
  const rule = baseRule(d);
  if (!rule) return;
  rule.headcount[role] = Math.round(Math.min(HEADCOUNT_MAX, Math.max(0, count)));
}

/** Gibt es spezifischere Besetzungsregeln für die Rolle (die die Grundbesetzung übersteuern)? */
export function hasSpecificStaffing(s: Scenario, role: PersonnelRole): boolean {
  return (s.personnel?.staffing ?? []).some(
    (r) =>
      !(r.shiftTypeId === '*' && r.weekday === '*' && r.week === undefined) &&
      r.headcount[role] !== undefined,
  );
}

/** Anzahl der Fahrzeuge eines Fahrzeugtyps im Fuhrpark. */
export function fleetCount(s: Scenario, typeId: string): number {
  return s.fleet.filter((v) => v.typeId === typeId).length;
}

const PREFIX: Readonly<Record<string, string>> = { forklift: 'STA', agv: 'FTS' };

/**
 * Fahrzeug eines Typs hinzufügen, mit dem Heimatpunkt des letzten Fahrzeugs dieses Typs bzw.
 * eines Staplers oder FTS. Routenzüge sind ausgenommen, weil ein Routenzug erst mit eigener
 * Route fährt (A-71). Liefert die neue ID oder `undefined`.
 */
export function addVehicle(d: Scenario, typeId: string): string | undefined {
  const type = d.catalog.vehicleTypes.find((t) => t.id === typeId);
  if (!type || type.kind === 'tugger') return undefined;
  const kindOf = new Map(d.catalog.vehicleTypes.map((t) => [t.id, t.kind] as const));
  const template =
    [...d.fleet].reverse().find((v) => v.typeId === typeId) ??
    d.fleet.find((v) => kindOf.get(v.typeId) !== 'tugger');
  if (!template) return undefined;
  const prefix = PREFIX[type.kind] ?? type.id;
  const taken = new Set(d.fleet.map((v) => v.id));
  let n = fleetCount(d, typeId) + 1;
  while (taken.has(`${prefix}-${String(n)}`)) n++;
  const id = `${prefix}-${String(n)}`;
  d.fleet.push({ id, typeId, homeAccessPointId: template.homeAccessPointId });
  return id;
}

/** Ist das Fahrzeug durch eine Route, ein geplantes Störereignis o. Ä. gebunden? */
function isBound(s: Scenario, vehicleId: string): boolean {
  return (
    s.tuggerRoutes.some((r) => r.vehicleId === vehicleId) ||
    (s.disruptions ?? []).some((x) => x.kind === 'vehicleDown' && x.vehicleId === vehicleId)
  );
}

/**
 * Kann ein Fahrzeug dieses Typs entfernt werden? Nur ungebundene Fahrzeuge; ein Stapler bleibt
 * immer, weil Wareneingang und Lager ihn voraussetzen.
 */
export function canRemoveVehicle(s: Scenario, typeId: string): boolean {
  const type = s.catalog.vehicleTypes.find((t) => t.id === typeId);
  if (!type || type.kind === 'tugger') return false;
  if (type.kind === 'forklift' && fleetCount(s, typeId) <= 1) return false;
  return s.fleet.some((v) => v.typeId === typeId && !isBound(s, v.id));
}

/** Entfernt das zuletzt angelegte, nicht gebundene Fahrzeug des Typs. */
export function removeVehicle(d: Scenario, typeId: string): string | undefined {
  if (!canRemoveVehicle(d, typeId)) return undefined;
  for (let i = d.fleet.length - 1; i >= 0; i--) {
    const v = d.fleet[i];
    if (v && v.typeId === typeId && !isBound(d, v.id)) {
      d.fleet.splice(i, 1);
      return v.id;
    }
  }
  return undefined;
}
