import type { Scenario, TrafficWay } from '../schema/scenario';
import { accessPointPosition, pointKey, type Point } from './geometry';

/**
 * Ableitung des gerichteten Wegegraphen aus den Verkehrswegsegmenten (ADR-0006).
 * Knoten: Segmentenden, Schnittpunkte von Mittellinien, Projektionen der Andienpunkte.
 * Kanten: Teilsegmente zwischen benachbarten Knoten, je Fahrtrichtung eine Kante.
 * Vereinfachung (Annahme): Die Querverbindung vom Andienpunkt zur Mittellinie geht nicht in die Weglänge ein.
 * Annahme A-20: Ein Andienpunkt wird an den nächstgelegenen Weg angebunden, unabhängig von dessen
 * Fahrzeugfreigabe; die Regelprüfung meldet Andienpunkte, die für eine benötigte Fahrzeugart unerreichbar sind.
 */

export type VehicleKind = TrafficWay['allowedVehicleKinds'][number];

export interface GraphNode {
  readonly index: number;
  readonly pos: Point;
}

export interface GraphEdge {
  readonly index: number;
  readonly from: number;
  readonly to: number;
  readonly lengthM: number;
  readonly wayId: string;
  readonly allowed: readonly VehicleKind[];
  readonly speedLimitMps: number | undefined;
}

export interface AccessPointBinding {
  readonly accessPointId: string;
  readonly objectId: string;
  readonly position: Point;
  /** Graphknoten auf der Mittellinie oder `undefined`, wenn kein Weg in Reichweite liegt. */
  readonly node: number | undefined;
  readonly offsetM: number;
}

export interface WayGraph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  /** Ausgehende Kanten je Knoten. */
  readonly outgoing: readonly (readonly number[])[];
  readonly accessPoints: ReadonlyMap<string, AccessPointBinding>;
}

/** Zusätzliche Reichweite über die halbe Wegbreite hinaus, in der ein Andienpunkt angebunden wird. */
export const ACCESS_POINT_REACH_M = 1;

function projectOnSegment(p: Point, way: TrafficWay): { point: Point; distance: number } {
  const horizontal = way.from.y === way.to.y;
  if (horizontal) {
    const lo = Math.min(way.from.x, way.to.x);
    const hi = Math.max(way.from.x, way.to.x);
    const x = Math.min(hi, Math.max(lo, p.x));
    return { point: { x, y: way.from.y }, distance: Math.hypot(p.x - x, p.y - way.from.y) };
  }
  const lo = Math.min(way.from.y, way.to.y);
  const hi = Math.max(way.from.y, way.to.y);
  const y = Math.min(hi, Math.max(lo, p.y));
  return { point: { x: way.from.x, y }, distance: Math.hypot(p.x - way.from.x, p.y - y) };
}

function onSegment(p: Point, way: TrafficWay): boolean {
  const pr = projectOnSegment(p, way);
  return pr.distance === 0;
}

/** Schnittpunkte der Mittellinien zweier achsparalleler Segmente (Kreuzung, T-Stoß, Überlappungsenden). */
function intersections(a: TrafficWay, b: TrafficWay): Point[] {
  const candidates: Point[] = [a.from, a.to, b.from, b.to];
  const aH = a.from.y === a.to.y;
  const bH = b.from.y === b.to.y;
  if (aH !== bH) {
    const h = aH ? a : b;
    const v = aH ? b : a;
    candidates.push({ x: v.from.x, y: h.from.y });
  }
  return candidates.filter((p) => onSegment(p, a) && onSegment(p, b));
}

export function buildWayGraph(scenario: Pick<Scenario, 'layout'>): WayGraph {
  const ways = scenario.layout.ways;
  const nodeIndex = new Map<string, number>();
  const nodes: GraphNode[] = [];
  const nodeAt = (p: Point): number => {
    const key = pointKey(p);
    let i = nodeIndex.get(key);
    if (i === undefined) {
      i = nodes.length;
      nodes.push({ index: i, pos: { x: p.x, y: p.y } });
      nodeIndex.set(key, i);
    }
    return i;
  };

  const splits = ways.map((w) => [w.from, w.to] as Point[]);
  ways.forEach((a, i) => {
    ways.forEach((b, j) => {
      if (j <= i) return;
      for (const p of intersections(a, b)) {
        splits[i]?.push(p);
        splits[j]?.push(p);
      }
    });
  });

  const accessPoints = new Map<string, AccessPointBinding>();
  for (const obj of scenario.layout.objects) {
    for (const ap of obj.accessPoints) {
      const position = accessPointPosition(obj, ap.local);
      let best: { way: number; point: Point; distance: number } | undefined;
      ways.forEach((w, i) => {
        const pr = projectOnSegment(position, w);
        if (
          pr.distance <= w.widthM / 2 + ACCESS_POINT_REACH_M &&
          (!best || pr.distance < best.distance)
        ) {
          best = { way: i, point: pr.point, distance: pr.distance };
        }
      });
      // Der Projektionspunkt wird Knoten in allen Wegen, deren Mittellinie ihn enthält
      // (kollinear überlappende Wege, Befund R-1 der Validierung).
      if (best) {
        const pt = best.point;
        ways.forEach((w, i) => {
          if (onSegment(pt, w)) splits[i]?.push(pt);
        });
      }
      accessPoints.set(ap.id, {
        accessPointId: ap.id,
        objectId: obj.id,
        position,
        node: best ? nodeAt(best.point) : undefined,
        offsetM: best?.distance ?? Number.NaN,
      });
    }
  }

  const edges: GraphEdge[] = [];
  ways.forEach((w, i) => {
    const horizontal = w.from.y === w.to.y;
    const coord = (p: Point) => (horizontal ? p.x : p.y);
    const sign = coord(w.to) >= coord(w.from) ? 1 : -1;
    const pts = [...new Map((splits[i] ?? []).map((p) => [pointKey(p), p])).values()].sort(
      (p, q) => sign * (coord(p) - coord(q)),
    );
    for (let k = 1; k < pts.length; k++) {
      const p = pts[k - 1];
      const q = pts[k];
      if (!p || !q) continue;
      const a = nodeAt(p);
      const b = nodeAt(q);
      const lengthM = Math.abs(coord(q) - coord(p));
      const add = (from: number, to: number) => {
        edges.push({
          index: edges.length,
          from,
          to,
          lengthM,
          wayId: w.id,
          // Gehwege sind für Fahrzeuge gesperrt, unabhängig von der Freigabeliste.
          allowed: w.usage === 'pedestrian' ? [] : w.allowedVehicleKinds,
          speedLimitMps: w.speedLimitMps,
        });
      };
      add(a, b);
      if (w.direction === 'both') add(b, a);
    }
  });

  const outgoing: number[][] = nodes.map(() => []);
  for (const e of edges) outgoing[e.from]?.push(e.index);
  return { nodes, edges, outgoing, accessPoints };
}
