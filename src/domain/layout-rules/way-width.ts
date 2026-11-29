import { buildWayGraph, type VehicleKind, type WayGraph } from '../layout/way-graph';
import type { Scenario, TrafficWay } from '../schema/scenario';

/**
 * Verkehrswegbreiten in Anlehnung an ASR A1.8 (US-207, Annahme A-46) und Erreichbarkeit der
 * Andienpunkte je Fahrzeugart (A-20).
 *
 * Bemessung je Weg mit der Bemessungsbreite b (größere Breite von Fahrzeug und Last aller
 * zugelassenen Fahrzeugarten):
 * - Einrichtungsverkehr: b + 2 · Randzuschlag
 * - Begegnungsverkehr: 2 · b + 2 · Randzuschlag + Begegnungszuschlag
 * - Mischverkehr mit Fußgängern: Randzuschlag für Mischverkehr statt des Randzuschlags
 * - Gehweg: Mindestbreite für Gehwege
 * Die Breite wird über die gesamte Weggrundfläche gemessen (Mittellinie ± halbe Breite).
 */

export const DEFAULT_SIDE_CLEARANCE_MIXED_M = 0.75;

export interface WidthRequirement {
  readonly wayId: string;
  readonly actualM: number;
  readonly requiredM: number;
  /** Bemessungsbreite b in m (0 bei Gehwegen). */
  readonly designWidthM: number;
  readonly lanes: 1 | 2;
  readonly sideClearanceM: number;
  readonly passingClearanceM: number;
  readonly pedestrian: boolean;
}

export type WidthScenario = Pick<Scenario, 'layout' | 'rules' | 'catalog'>;

/** Bemessungsbreite einer Fahrzeugart: Fahrzeugbreite oder Breite der breitesten Last. */
export function designWidth(s: WidthScenario, kinds: readonly VehicleKind[]): number {
  let b = 0;
  for (const t of s.catalog.vehicleTypes) {
    if (!kinds.includes(t.kind)) continue;
    b = Math.max(b, t.widthM);
    // Stapler tragen GLT; Lastaufnahme an der Schmalseite, die Last ragt mit ihrer Breite über (A-46).
    if (t.kind === 'forklift' || t.kind === 'agv') {
      for (const c of s.catalog.containerTypes) {
        if (c.class === 'GLT') b = Math.max(b, Math.min(c.outerMm.l, c.outerMm.w) / 1000);
      }
    }
  }
  return b;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function requiredWidth(s: WidthScenario, w: TrafficWay): WidthRequirement {
  const r = s.rules;
  if (w.usage === 'pedestrian' || w.allowedVehicleKinds.length === 0) {
    return {
      wayId: w.id,
      actualM: w.widthM,
      requiredM: r.pedestrianMinWidthM,
      designWidthM: 0,
      lanes: 1,
      sideClearanceM: 0,
      passingClearanceM: 0,
      pedestrian: true,
    };
  }
  const b = designWidth(s, w.allowedVehicleKinds);
  const side =
    w.usage === 'mixed'
      ? (r.sideClearanceMixedM ?? DEFAULT_SIDE_CLEARANCE_MIXED_M)
      : r.sideClearanceM;
  const lanes = w.direction === 'both' ? 2 : 1;
  const passing = lanes === 2 ? r.passingClearanceM : 0;
  return {
    wayId: w.id,
    actualM: w.widthM,
    requiredM: round2(lanes * b + 2 * side + passing),
    designWidthM: b,
    lanes,
    sideClearanceM: side,
    passingClearanceM: passing,
    pedestrian: false,
  };
}

/** Verkehrswege, deren Breite unter der Sollbreite liegt. */
export function checkWayWidths(s: WidthScenario): WidthRequirement[] {
  return s.layout.ways
    .map((w) => requiredWidth(s, w))
    .filter((q) => q.actualM + 1e-9 < q.requiredM);
}

/** Erreichbare Knoten von `start` über Kanten, die für die Fahrzeugart freigegeben sind. */
function reachable(g: WayGraph, start: number, kind: VehicleKind): Set<number> {
  const seen = new Set([start]);
  const stack = [start];
  for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
    for (const ei of g.outgoing[n] ?? []) {
      const e = g.edges[ei];
      if (!e?.allowed.includes(kind) || seen.has(e.to)) continue;
      seen.add(e.to);
      stack.push(e.to);
    }
  }
  return seen;
}

export interface ReachabilityIssue {
  readonly kind: VehicleKind;
  readonly fromId: string;
  readonly toId: string;
  readonly purpose: 'tuggerRoute' | 'reorderPoint' | 'inbound';
}

type ReachScenario = Pick<Scenario, 'layout' | 'tuggerRoutes' | 'supply' | 'fleet' | 'catalog'> &
  Partial<Pick<Scenario, 'inbound'>>;

/**
 * Prüft, ob die benötigten Fahrten für die jeweilige Fahrzeugart möglich sind (A-20):
 * Routenzug zwischen Bahnhof und Haltestellen, Stapler zwischen Quelle und Verbrauchsort des
 * Bestellpunktverfahrens und zwischen Dock und Lager. Bei Objekten mit mehreren Andienpunkten
 * genügt irgendein Paar.
 */
export function checkReachability(s: ReachScenario): ReachabilityIssue[] {
  const g = buildWayGraph(s);
  const nodeOf = (apId: string) => g.accessPoints.get(apId)?.node;
  const apsOf = (objectId: string) =>
    (s.layout.objects.find((o) => o.id === objectId)?.accessPoints ?? []).map((a) => a.id);
  const out: ReachabilityIssue[] = [];
  const connected = (fromAps: string[], toAps: string[], kind: VehicleKind) =>
    fromAps.some((a) => {
      const n = nodeOf(a);
      if (n === undefined) return false;
      const seen = reachable(g, n, kind);
      return toAps.some((b) => {
        const m = nodeOf(b);
        return m !== undefined && seen.has(m);
      });
    });
  const typeOf = new Map(s.catalog.vehicleTypes.map((t) => [t.id, t]));
  const vehicleKind = new Map(s.fleet.map((v) => [v.id, typeOf.get(v.typeId)?.kind]));
  for (const r of s.tuggerRoutes) {
    const kind = vehicleKind.get(r.vehicleId) ?? 'tugger';
    const seq = [
      r.startAccessPointId,
      ...r.stops.map((x) => x.accessPointId),
      r.startAccessPointId,
    ];
    for (let i = 1; i < seq.length; i++) {
      const a = seq[i - 1];
      const b = seq[i];
      if (a && b && a !== b && !connected([a], [b], kind)) {
        out.push({ kind, fromId: a, toId: b, purpose: 'tuggerRoute' });
      }
    }
  }
  // Transportpool aus Staplern und FTS (US-212): eine Fahrt ist möglich, wenn eine Fahrzeugart sie kann.
  const poolKinds = [
    ...new Set(
      s.catalog.vehicleTypes
        .filter(
          (t) =>
            (t.kind === 'forklift' || t.kind === 'agv') && s.fleet.some((v) => v.typeId === t.id),
        )
        .map((t) => t.kind),
    ),
  ];
  const poolKind = poolKinds.includes('forklift') ? 'forklift' : (poolKinds[0] ?? 'forklift');
  const poolConnected = (a: string[], b: string[]) => poolKinds.some((k) => connected(a, b, k));
  if (poolKinds.length > 0) {
    for (const p of s.supply) {
      if (p.kind !== 'reorderPoint') continue;
      if (!poolConnected(apsOf(p.sourceId), apsOf(p.pointOfUseId)))
        out.push({
          kind: poolKind,
          fromId: p.sourceId,
          toId: p.pointOfUseId,
          purpose: 'reorderPoint',
        });
    }
    const pairs = new Set<string>();
    for (const w of s.inbound?.windows ?? []) {
      const key = `${w.dockId}>${w.storageId}`;
      if (pairs.has(key)) continue;
      pairs.add(key);
      if (!poolConnected(apsOf(w.dockId), apsOf(w.storageId)))
        out.push({ kind: poolKind, fromId: w.dockId, toId: w.storageId, purpose: 'inbound' });
    }
  }
  return out;
}
