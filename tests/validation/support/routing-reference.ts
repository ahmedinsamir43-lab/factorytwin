import { readFileSync } from 'node:fs';
import type { Point } from '../../../src/domain/layout/geometry';
import type { VehicleKind, WayGraph } from '../../../src/domain/layout/way-graph';
import type { LayoutObject, Scenario, TrafficWay } from '../../../src/domain/schema/scenario';
import { parseScenarioJson } from '../../../src/io/scenario-json';

/**
 * Unabhängige Referenzimplementierungen für die Validierung der Wegfindung (US-107).
 * Bewusst ohne Rückgriff auf `geometry.ts`, `way-graph.ts` und `shortest-path.ts`:
 * - Lage der Andienpunkte über eine Drehmatrix um den Objektmittelpunkt,
 * - Wegenetz als feines Gitter im 0,5-m-Raster (jede Rasterposition auf einer Mittellinie ist ein
 *   Knoten), kürzeste Wege per Breitensuche mit Schrittweite 0,5 m,
 * - Pfadprüfung direkt gegen die Verkehrswege des Szenarios.
 * Befahrbarkeit laut Annahme A-20: Gehwege (`usage` 'pedestrian') sind für alle Fahrzeugarten
 * gesperrt, unabhängig von `allowedVehicleKinds`; sonst gilt die Freigabeliste des Wegs.
 */

export const ROUTING_TOL = 1e-9;

export function relErr(actual: number, expected: number): number {
  if (expected === 0) return Math.abs(actual);
  return Math.abs(actual - expected) / Math.abs(expected);
}

export function loadDemo(): Scenario {
  const text = readFileSync(
    new URL('../../../scenarios/reference/demo-cockpit-v0.json', import.meta.url),
    'utf-8',
  );
  const r = parseScenarioJson(text);
  if (!r.ok) throw new Error(`Demo-Szenario ungültig: ${JSON.stringify(r.issues)}`);
  return r.scenario;
}

/**
 * Andienpunkt-Lage über Drehung um den Objektmittelpunkt (im Uhrzeigersinn, y nach unten).
 * Ungedrehte Abmessungen: (W, H) = (w, h) bei 0°/180°, (h, w) bei 90°/270°.
 */
export function refAccessPointPosition(obj: LayoutObject, local: Point): Point {
  const { x, y, w, h } = obj.rect;
  const quarter = obj.rotation % 180 !== 0;
  const W = quarter ? h : w;
  const H = quarter ? w : h;
  const vx = local.x - W / 2;
  const vy = local.y - H / 2;
  const t = (obj.rotation * Math.PI) / 180;
  // Rundung beseitigt nur die Rundungsfehler von cos/sin bei Vielfachen von 90°.
  const c = Math.round(Math.cos(t));
  const s = Math.round(Math.sin(t));
  return { x: x + w / 2 + (vx * c - vy * s), y: y + h / 2 + (vx * s + vy * c) };
}

export function refProject(p: Point, way: TrafficWay): { point: Point; distance: number } {
  const x = Math.min(Math.max(way.from.x, way.to.x), Math.max(Math.min(way.from.x, way.to.x), p.x));
  const y = Math.min(Math.max(way.from.y, way.to.y), Math.max(Math.min(way.from.y, way.to.y), p.y));
  return { point: { x, y }, distance: Math.hypot(p.x - x, p.y - y) };
}

export function onCentreline(p: Point, way: TrafficWay): boolean {
  return refProject(p, way).distance === 0;
}

/** Darf `kind` den Weg befahren? (Freigabeliste; Gehwege für Fahrzeuge gesperrt, A-20) */
export function refPassable(way: TrafficWay, kind: VehicleKind): boolean {
  return way.usage !== 'pedestrian' && way.allowedVehicleKinds.includes(kind);
}

export interface RefBinding {
  readonly position: Point;
  /** Projektionspunkt auf der Mittellinie oder `undefined`, wenn kein Weg in Reichweite liegt. */
  readonly point: Point | undefined;
  readonly distance: number;
}

/**
 * Anbindungsregel laut US-107: nächstgelegener Weg, sofern Abstand ≤ halbe Wegbreite + 1 m.
 * Bei gleichem Abstand gilt der zuerst angelegte Weg (deterministische Gleichstandsregel).
 */
export function refBindings(layout: Scenario['layout']): Map<string, RefBinding> {
  const out = new Map<string, RefBinding>();
  for (const obj of layout.objects) {
    for (const ap of obj.accessPoints) {
      const position = refAccessPointPosition(obj, ap.local);
      let best: { point: Point; distance: number } | undefined;
      for (const way of layout.ways) {
        const pr = refProject(position, way);
        if (pr.distance <= way.widthM / 2 + 1 && (!best || pr.distance < best.distance)) best = pr;
      }
      out.set(ap.id, {
        position,
        point: best?.point,
        distance: best?.distance ?? Number.NaN,
      });
    }
  }
  return out;
}

const latticeKey = (p: Point): string =>
  `${String(Math.round(p.x * 2))},${String(Math.round(p.y * 2))}`;

/**
 * Kürzeste Distanzen im feinen 0,5-m-Gitter von `source` aus (Breitensuche).
 * Voraussetzung: alle Koordinaten liegen im 0,5-m-Raster (Schemaregel `halfMetre`).
 */
export function refLatticeDistances(
  layout: Scenario['layout'],
  kind: VehicleKind,
  source: Point,
): Map<string, number> {
  const adj = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const list = adj.get(a);
    if (list) list.push(b);
    else adj.set(a, [b]);
  };
  for (const way of layout.ways) {
    if (!refPassable(way, kind)) continue;
    const steps = Math.round(
      (Math.abs(way.to.x - way.from.x) + Math.abs(way.to.y - way.from.y)) * 2,
    );
    const dx = Math.sign(way.to.x - way.from.x) / 2;
    const dy = Math.sign(way.to.y - way.from.y) / 2;
    for (let k = 0; k < steps; k++) {
      const a = latticeKey({ x: way.from.x + k * dx, y: way.from.y + k * dy });
      const b = latticeKey({ x: way.from.x + (k + 1) * dx, y: way.from.y + (k + 1) * dy });
      link(a, b);
      if (way.direction === 'both') link(b, a);
    }
  }
  const dist = new Map<string, number>([[latticeKey(source), 0]]);
  let frontier = [latticeKey(source)];
  for (let layer = 1; frontier.length > 0; layer++) {
    const next: string[] = [];
    for (const u of frontier) {
      for (const v of adj.get(u) ?? []) {
        if (!dist.has(v)) {
          dist.set(v, layer / 2);
          next.push(v);
        }
      }
    }
    frontier = next;
  }
  return dist;
}

export function refDistance(dist: Map<string, number>, target: Point): number {
  return dist.get(latticeKey(target)) ?? Number.POSITIVE_INFINITY;
}

/**
 * Prüft eine Kantenfolge unabhängig vom Graphaufbau gegen die Verkehrswege des Szenarios.
 * Liefert eine Liste der Verstöße (leer = in Ordnung).
 */
export function checkPath(
  layout: Scenario['layout'],
  graph: WayGraph,
  kind: VehicleKind,
  path: readonly number[],
  fromNode: number,
  toNode: number,
  expectedLength: number,
): string[] {
  const issues: string[] = [];
  if (fromNode === toNode && path.length > 0) issues.push('Pfad zum Startknoten nicht leer');
  let at = fromNode;
  let length = 0;
  const visited = new Set<number>([fromNode]);
  for (const ei of path) {
    const e = graph.edges[ei];
    if (!e) {
      issues.push(`Kante ${String(ei)} existiert nicht`);
      return issues;
    }
    if (e.from !== at) issues.push(`Kante ${String(ei)} schließt nicht an Knoten ${String(at)} an`);
    const way = layout.ways.find((w) => w.id === e.wayId);
    const p = graph.nodes[e.from]?.pos;
    const q = graph.nodes[e.to]?.pos;
    if (!way || !p || !q) {
      issues.push(`Kante ${String(ei)}: Weg oder Knoten fehlt`);
      return issues;
    }
    if (!way.allowedVehicleKinds.includes(kind)) issues.push(`Weg ${way.id} nicht für ${kind}`);
    if (way.usage === 'pedestrian') issues.push(`Gehweg ${way.id} von ${kind} befahren`);
    if (!onCentreline(p, way) || !onCentreline(q, way))
      issues.push(`Kante ${String(ei)} liegt nicht auf der Mittellinie von ${way.id}`);
    const horizontal = way.from.y === way.to.y;
    const span = horizontal ? q.x - p.x : q.y - p.y;
    if (span === 0) issues.push(`Kante ${String(ei)} hat die Länge 0`);
    if (relErr(e.lengthM, Math.abs(span)) > ROUTING_TOL)
      issues.push(`Kante ${String(ei)}: Länge ${String(e.lengthM)} ≠ ${String(Math.abs(span))}`);
    if (way.direction === 'forward') {
      const wayDir = horizontal ? way.to.x - way.from.x : way.to.y - way.from.y;
      if (Math.sign(span) !== Math.sign(wayDir))
        issues.push(`Einbahn ${way.id} entgegen der Richtung befahren (Kante ${String(ei)})`);
    }
    if (visited.has(e.to)) issues.push(`Knoten ${String(e.to)} mehrfach besucht`);
    visited.add(e.to);
    length += e.lengthM;
    at = e.to;
  }
  if (at !== toNode) issues.push(`Pfad endet in ${String(at)} statt ${String(toNode)}`);
  if (relErr(length, expectedLength) > ROUTING_TOL)
    issues.push(`Pfadlänge ${String(length)} ≠ Distanz ${String(expectedLength)}`);
  return issues;
}

/** Hilfsfunktion zum Anlegen eines Verkehrswegs in Testlayouts. */
export function way(
  id: string,
  from: Point,
  to: Point,
  opts: Partial<Pick<TrafficWay, 'direction' | 'allowedVehicleKinds' | 'widthM' | 'usage'>> = {},
): TrafficWay {
  return {
    id,
    from,
    to,
    widthM: opts.widthM ?? 3,
    usage: opts.usage ?? 'vehicle',
    direction: opts.direction ?? 'both',
    allowedVehicleKinds: opts.allowedVehicleKinds ?? ['tugger', 'forklift', 'agv'],
  };
}

/** Abstellfläche 1 × 1 m mit einem Andienpunkt an der absoluten Lage `at` (Rotation 0). */
export function apObject(apId: string, at: Point): LayoutObject {
  const x = Math.floor(at.x);
  const y = Math.floor(at.y);
  return {
    id: `OBJ-${apId}`,
    name: apId,
    type: 'parking',
    rotation: 0,
    rect: { x, y, w: 1, h: 1 },
    accessPoints: [{ id: apId, local: { x: at.x - x, y: at.y - y }, role: 'both' }],
  };
}

export function emptyLayout(
  ways: TrafficWay[],
  objects: LayoutObject[] = [],
): Pick<Scenario, 'layout'> {
  return { layout: { widthM: 100, depthM: 100, obstacles: [], objects, ways } };
}
