import { describe, expect, it } from 'vitest';
import type { Point } from '../../src/domain/layout/geometry';
import { buildWayGraph, type WayGraph } from '../../src/domain/layout/way-graph';
import type { LayoutObject, TrafficWay } from '../../src/domain/schema/scenario';
import { RouteTable, dijkstra } from '../../src/sim/routing/shortest-path';
import {
  ROUTING_TOL,
  apObject,
  checkPath,
  emptyLayout,
  relErr,
  way,
} from './support/routing-reference';

/**
 * Analytische Referenzfälle der Wegfindung (US-107), deterministisch, rel. Toleranz 1e-9.
 *
 * 1. Beidseitiges Rechteckgitter m × n Knoten, Kantenlänge a: kürzeste Distanz zwischen zwei
 *    Gitterknoten = Manhattan-Distanz |Δx| + |Δy|.
 * 2. Einbahn-Ring mit n Knoten und gleicher Kantenlänge a: d(i, j) = ((j − i) mod n) · a.
 */

const O = { x: 10, y: 10 };

interface GridVariant {
  readonly name: string;
  readonly cols: number;
  readonly rows: number;
  readonly a: number;
  /** Gitterlinien als durchgehende Segmente (Knoten aus Kreuzungen) oder als Einzelkanten. */
  readonly drawing: 'lines' | 'edges';
  /** Segmente in Gegenrichtung zeichnen (from > to). */
  readonly reversed: boolean;
}

function gridWays(v: GridVariant): TrafficWay[] {
  const ways: TrafficWay[] = [];
  const P = (i: number, j: number): Point => ({ x: O.x + i * v.a, y: O.y + j * v.a });
  const seg = (id: string, p: Point, q: Point) =>
    ways.push(v.reversed ? way(id, q, p) : way(id, p, q));
  for (let j = 0; j < v.rows; j++) {
    if (v.drawing === 'lines') seg(`H${String(j)}`, P(0, j), P(v.cols - 1, j));
    else
      for (let i = 0; i + 1 < v.cols; i++) seg(`H${String(j)}-${String(i)}`, P(i, j), P(i + 1, j));
  }
  for (let i = 0; i < v.cols; i++) {
    if (v.drawing === 'lines') seg(`V${String(i)}`, P(i, 0), P(i, v.rows - 1));
    else
      for (let j = 0; j + 1 < v.rows; j++) seg(`V${String(i)}-${String(j)}`, P(i, j), P(i, j + 1));
  }
  return ways;
}

const gridVariants: readonly GridVariant[] = [
  {
    name: '4 × 4, a = 5 m, durchgehende Linien',
    cols: 4,
    rows: 4,
    a: 5,
    drawing: 'lines',
    reversed: false,
  },
  {
    name: '4 × 4, a = 5 m, Einzelkanten',
    cols: 4,
    rows: 4,
    a: 5,
    drawing: 'edges',
    reversed: false,
  },
  {
    name: '4 × 4, a = 5 m, Linien gegenläufig gezeichnet',
    cols: 4,
    rows: 4,
    a: 5,
    drawing: 'lines',
    reversed: true,
  },
  {
    name: '6 × 3, a = 2,5 m, durchgehende Linien',
    cols: 6,
    rows: 3,
    a: 2.5,
    drawing: 'lines',
    reversed: false,
  },
];

describe('Beidseitiges Rechteckgitter: Distanz = Manhattan-Distanz', () => {
  it.each(gridVariants)('$name', (v) => {
    const layout = emptyLayout(gridWays(v));
    const g = buildWayGraph(layout);
    expect(g.nodes).toHaveLength(v.cols * v.rows);
    const undirected = v.rows * (v.cols - 1) + v.cols * (v.rows - 1);
    expect(g.edges).toHaveLength(2 * undirected);
    expect(g.edges.every((e) => relErr(e.lengthM, v.a) <= ROUTING_TOL)).toBe(true);

    let worst = 0;
    let pairs = 0;
    for (const s of g.nodes) {
      const tree = dijkstra(g, s.index, 'tugger');
      for (const t of g.nodes) {
        const manhattan = Math.abs(t.pos.x - s.pos.x) + Math.abs(t.pos.y - s.pos.y);
        worst = Math.max(worst, relErr(tree.dist[t.index] ?? Number.NaN, manhattan));
        pairs++;
      }
    }
    expect(pairs).toBe((v.cols * v.rows) ** 2);
    expect(worst).toBeLessThanOrEqual(ROUTING_TOL);
  });

  it('4 × 4: Andienpunkte an allen Knoten, Distanz und Pfad über RouteTable', () => {
    const v = gridVariants[0];
    if (!v) throw new Error('Variante fehlt');
    // Andienpunkte genau auf den Gitterknoten (Abstand 0)
    const objects: LayoutObject[] = [];
    for (let i = 0; i < v.cols; i++)
      for (let j = 0; j < v.rows; j++)
        objects.push(
          apObject(`AP-${String(i)}-${String(j)}`, { x: O.x + i * v.a, y: O.y + j * v.a }),
        );
    const layout = emptyLayout(gridWays(v), objects);
    const g = buildWayGraph(layout);
    expect(g.nodes).toHaveLength(16);
    const rt = new RouteTable(g, 'forklift');
    for (const a of g.accessPoints.values()) {
      for (const b of g.accessPoints.values()) {
        const manhattan =
          Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y - b.position.y);
        const d = rt.distance(a.accessPointId, b.accessPointId);
        expect(relErr(d, manhattan)).toBeLessThanOrEqual(ROUTING_TOL);
        const path = rt.path(a.accessPointId, b.accessPointId) ?? [];
        expect(
          checkPath(layout.layout, g, 'forklift', path, a.node ?? -1, b.node ?? -1, d),
        ).toEqual([]);
        // Kürzester Weg im Gitter: genau Manhattan / a Kanten
        expect(path).toHaveLength(Math.round(manhattan / v.a));
      }
    }
  });
});

interface RingVariant {
  readonly name: string;
  /** Kanten je Rechteckseite in x- und y-Richtung; n = 2 · (p + q). */
  readonly p: number;
  readonly q: number;
  readonly a: number;
  readonly clockwise: boolean;
  /** Knoten aus Einzelsegmenten oder aus Andienpunkt-Projektionen auf vier Seitensegmenten. */
  readonly nodesFrom: 'segments' | 'accessPoints';
}

/** Ringknoten 0 … n−1 in Fahrtrichtung, Start in der linken oberen Ecke. */
function ringPoints(v: RingVariant): Point[] {
  const W = v.p * v.a;
  const H = v.q * v.a;
  const pts: Point[] = [];
  for (let i = 0; i < v.p; i++) pts.push({ x: O.x + i * v.a, y: O.y });
  for (let j = 0; j < v.q; j++) pts.push({ x: O.x + W, y: O.y + j * v.a });
  for (let i = 0; i < v.p; i++) pts.push({ x: O.x + W - i * v.a, y: O.y + H });
  for (let j = 0; j < v.q; j++) pts.push({ x: O.x, y: O.y + H - j * v.a });
  if (v.clockwise) return pts;
  const [first, ...rest] = pts;
  return first ? [first, ...rest.reverse()] : [];
}

function ringLayout(v: RingVariant) {
  const pts = ringPoints(v);
  const n = pts.length;
  const ways: TrafficWay[] = [];
  const objects: LayoutObject[] = [];
  const fwd = { direction: 'forward' as const, allowedVehicleKinds: ['tugger' as const] };
  if (v.nodesFrom === 'segments') {
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % n];
      if (q) ways.push(way(`R${String(i)}`, p, q, fwd));
    });
    pts.forEach((p, i) => objects.push(apObject(`AP-${String(i)}`, p)));
  } else {
    // Vier Seitensegmente zwischen den Ecken; Zwischenknoten entstehen nur aus den
    // Andienpunkten, die 1,5 m außerhalb des Rings liegen (Reichweite 2,5 m).
    const corners = pts.filter(
      (p) => (p.x === O.x || p.x === O.x + v.p * v.a) && (p.y === O.y || p.y === O.y + v.q * v.a),
    );
    corners.forEach((c, k) => {
      const d = corners[(k + 1) % corners.length];
      if (d) ways.push(way(`S${String(k)}`, c, d, fwd));
    });
    const cx = O.x + (v.p * v.a) / 2;
    const cy = O.y + (v.q * v.a) / 2;
    pts.forEach((p, i) => {
      const isCorner = corners.includes(p);
      // nach außen versetzt: an Ecken diagonal (Abstand √(1,5² + 1,5²) ≈ 2,12 m ≤ 2,5 m)
      const off: Point = {
        x: isCorner || p.x === O.x || p.x === O.x + v.p * v.a ? Math.sign(p.x - cx) * 1.5 : 0,
        y: isCorner || p.y === O.y || p.y === O.y + v.q * v.a ? Math.sign(p.y - cy) * 1.5 : 0,
      };
      objects.push(apObject(`AP-${String(i)}`, { x: p.x + off.x, y: p.y + off.y }));
    });
  }
  return { layout: emptyLayout(ways, objects), n };
}

const ringVariants: readonly RingVariant[] = [
  {
    name: 'n = 12, a = 5 m, Uhrzeigersinn, Einzelsegmente',
    p: 3,
    q: 3,
    a: 5,
    clockwise: true,
    nodesFrom: 'segments',
  },
  {
    name: 'n = 12, a = 5 m, Gegenuhrzeigersinn, Einzelsegmente',
    p: 3,
    q: 3,
    a: 5,
    clockwise: false,
    nodesFrom: 'segments',
  },
  {
    name: 'n = 12, a = 5 m, Uhrzeigersinn, Knoten aus Andienpunkten',
    p: 3,
    q: 3,
    a: 5,
    clockwise: true,
    nodesFrom: 'accessPoints',
  },
  {
    name: 'n = 14, a = 2,5 m, Gegenuhrzeigersinn, Knoten aus Andienpunkten',
    p: 5,
    q: 2,
    a: 2.5,
    clockwise: false,
    nodesFrom: 'accessPoints',
  },
  {
    name: 'n = 10, a = 0,5 m, Uhrzeigersinn, Einzelsegmente',
    p: 4,
    q: 1,
    a: 0.5,
    clockwise: true,
    nodesFrom: 'segments',
  },
];

describe('Einbahn-Ring: d(i, j) = ((j − i) mod n) · a', () => {
  it.each(ringVariants)('$name', (v) => {
    const { layout, n } = ringLayout(v);
    expect(n).toBe(2 * (v.p + v.q));
    const g: WayGraph = buildWayGraph(layout);
    expect(g.nodes).toHaveLength(n);
    expect(g.edges).toHaveLength(n);
    const rt = new RouteTable(g, 'tugger');
    let worst = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const from = `AP-${String(i)}`;
        const to = `AP-${String(j)}`;
        const expected = ((((j - i) % n) + n) % n) * v.a;
        const d = rt.distance(from, to);
        worst = Math.max(worst, relErr(d, expected));
        const path = rt.path(from, to) ?? [];
        expect(path).toHaveLength((((j - i) % n) + n) % n);
        const issues = checkPath(
          layout.layout,
          g,
          'tugger',
          path,
          g.accessPoints.get(from)?.node ?? -1,
          g.accessPoints.get(to)?.node ?? -1,
          d,
        );
        expect(issues).toEqual([]);
      }
    }
    expect(worst).toBeLessThanOrEqual(ROUTING_TOL);
    // Ringlänge
    expect(
      relErr(
        g.edges.reduce((s, e) => s + e.lengthM, 0),
        n * v.a,
      ),
    ).toBeLessThanOrEqual(ROUTING_TOL);
  });
});

/**
 * Kollinear überlappende Wege: A von x = 10 bis 20, B von x = 15 bis 25 (beide y = 10, beidseitig).
 * Handrechnung: Knoten 10, 11 (AP), 15, 20, 24 (AP), 25; d(AP-1, AP-2) = 24 − 11 = 13 m in beide
 * Richtungen. Einbahn A und B in +x: d(AP-1, AP-2) = 13 m, Gegenrichtung unerreichbar.
 */
describe('Kollinear überlappende Wege', () => {
  it.each(['both', 'forward'] as const)('Richtung %s', (direction) => {
    const layout = emptyLayout(
      [
        way('A', { x: 10, y: 10 }, { x: 20, y: 10 }, { direction }),
        way('B', { x: 15, y: 10 }, { x: 25, y: 10 }, { direction }),
      ],
      [apObject('AP-1', { x: 11, y: 11.5 }), apObject('AP-2', { x: 24, y: 11.5 })],
    );
    const g = buildWayGraph(layout);
    expect(g.nodes.map((n) => n.pos.x).sort((a, b) => a - b)).toEqual([10, 11, 15, 20, 24, 25]);
    const rt = new RouteTable(g, 'tugger');
    expect(rt.distance('AP-1', 'AP-2')).toBe(13);
    expect(rt.distance('AP-2', 'AP-1')).toBe(direction === 'both' ? 13 : Number.POSITIVE_INFINITY);
    const path = rt.path('AP-1', 'AP-2') ?? [];
    expect(
      checkPath(
        layout.layout,
        g,
        'tugger',
        path,
        g.accessPoints.get('AP-1')?.node ?? -1,
        g.accessPoints.get('AP-2')?.node ?? -1,
        13,
      ),
    ).toEqual([]);
  });
});

/**
 * Befund R-1 (Regressionsfall): Andienpunkt-Projektion auf kollinear überlappenden Wegen.
 * W-F (nur Stapler) x 10–20 und W-T (nur Routenzug) x 5–25, beide y = 10, beidseitig.
 * AP-1 bei (15 | 11,5) hat zu beiden Wegen 1,5 m Abstand; der Projektionspunkt (15 | 10) liegt auf
 * beiden Mittellinien. AP-2 bei (6 | 11,5) liegt nur in Reichweite von W-T.
 * Handrechnung Routenzug: d(AP-2, AP-1) = 15 − 6 = 9 m entlang W-T, d(AP-1, AP-2) = 9 m.
 * Die Überlappungsenden (10, 20) verbinden die Wege bereits; derselbe Grundsatz muss für den
 * Andienpunktknoten gelten.
 */
describe('Andienpunkt auf kollinear überlappenden Wegen', () => {
  it('ist über jeden durch den Projektionspunkt laufenden Weg erreichbar', () => {
    const layout = emptyLayout(
      [
        way('W-F', { x: 10, y: 10 }, { x: 20, y: 10 }, { allowedVehicleKinds: ['forklift'] }),
        way('W-T', { x: 5, y: 10 }, { x: 25, y: 10 }, { allowedVehicleKinds: ['tugger'] }),
      ],
      [apObject('AP-1', { x: 15, y: 11.5 }), apObject('AP-2', { x: 6, y: 11.5 })],
    );
    const g = buildWayGraph(layout);
    expect(g.nodes[g.accessPoints.get('AP-1')?.node ?? -1]?.pos).toEqual({ x: 15, y: 10 });
    const rt = new RouteTable(g, 'tugger');
    expect(rt.distance('AP-2', 'AP-1')).toBe(9);
    expect(rt.distance('AP-1', 'AP-2')).toBe(9);
  });
});
