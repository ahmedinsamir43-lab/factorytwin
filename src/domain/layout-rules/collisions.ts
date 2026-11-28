import type { Scenario, TrafficWay } from '../schema/scenario';
import { buildWayGraph } from '../layout/way-graph';

/**
 * Regelprüfung des Layouts (US-106/US-107): Kollisionen von Objekten, Hindernissen und
 * Verkehrswegen sowie nicht angebundene Andienpunkte. Die Wegbreitenprüfung nach ASR A1.8
 * folgt mit US-207.
 */

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type ViolationKind =
  'objectOverlap' | 'wayBlocked' | 'outsideHall' | 'unreachableAccessPoint';

export interface Violation {
  readonly kind: ViolationKind;
  readonly ids: readonly string[];
  readonly message: string;
}

/** Grundfläche eines Verkehrswegs aus Mittellinie und Breite. */
export function wayFootprint(w: TrafficWay): Rect {
  const half = w.widthM / 2;
  const x0 = Math.min(w.from.x, w.to.x);
  const x1 = Math.max(w.from.x, w.to.x);
  const y0 = Math.min(w.from.y, w.to.y);
  const y1 = Math.max(w.from.y, w.to.y);
  return w.from.y === w.to.y
    ? { x: x0, y: y0 - half, w: x1 - x0, h: w.widthM }
    : { x: x0 - half, y: y0, w: w.widthM, h: y1 - y0 };
}

/** Echte Überlappung (gemeinsame Fläche > 0); bloßes Berühren der Kanten ist zulässig. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function checkLayout(scenario: Pick<Scenario, 'layout'>): Violation[] {
  const { layout } = scenario;
  const out: Violation[] = [];
  const solids = [
    ...layout.objects.map((o) => ({ id: o.id, name: o.name, rect: o.rect })),
    ...layout.obstacles.map((o) => ({
      id: o.id,
      name: o.kind === 'column' ? 'Stütze' : 'Wand',
      rect: o.rect,
    })),
  ];
  for (const s of solids) {
    const r = s.rect;
    if (r.x < 0 || r.y < 0 || r.x + r.w > layout.widthM || r.y + r.h > layout.depthM) {
      out.push({
        kind: 'outsideHall',
        ids: [s.id],
        message: `${s.name} liegt außerhalb der Halle.`,
      });
    }
  }
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i];
      const b = solids[j];
      if (a && b && overlaps(a.rect, b.rect)) {
        out.push({
          kind: 'objectOverlap',
          ids: [a.id, b.id],
          message: `${a.name} überschneidet ${b.name}.`,
        });
      }
    }
  }
  for (const w of layout.ways) {
    const fp = wayFootprint(w);
    for (const s of solids) {
      if (overlaps(fp, s.rect)) {
        out.push({
          kind: 'wayBlocked',
          ids: [w.id, s.id],
          message: `Verkehrsweg ${w.id} ist durch ${s.name} verstellt.`,
        });
      }
    }
  }
  const graph = buildWayGraph(scenario);
  for (const ap of graph.accessPoints.values()) {
    if (ap.node === undefined) {
      out.push({
        kind: 'unreachableAccessPoint',
        ids: [ap.objectId, ap.accessPointId],
        message: `Andienpunkt ${ap.accessPointId} ist nicht an einen Verkehrsweg angebunden.`,
      });
    }
  }
  return out;
}
