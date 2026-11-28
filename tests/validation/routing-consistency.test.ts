import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { accessPointPosition } from '../../src/domain/layout/geometry';
import { buildWayGraph, type VehicleKind } from '../../src/domain/layout/way-graph';
import type { LayoutObject, Scenario, TrafficWay } from '../../src/domain/schema/scenario';
import { RouteTable } from '../../src/sim/routing/shortest-path';
import {
  ROUTING_TOL,
  checkPath,
  onCentreline,
  refAccessPointPosition,
  refBindings,
  refDistance,
  refLatticeDistances,
  refPassable,
  relErr,
} from './support/routing-reference';

/**
 * Konsistenzprüfung der Wegfindung (US-107) auf zufälligen Layouts (fast-check, fester Seed).
 *
 * Referenz unabhängig von `way-graph.ts`/`shortest-path.ts`: Jede 0,5-m-Rasterposition auf einer
 * Mittellinie ist ein Knoten, kürzeste Wege per Breitensuche (Schrittweite 0,5 m). Geprüft werden
 * - Lage und Anbindung jedes Andienpunkts (Reichweite halbe Wegbreite + 1 m),
 * - Distanz zwischen allen angebundenen Andienpunkten je Fahrzeugart = Referenz (rel. 1e-9),
 * - Dreiecksungleichung d(a, c) ≤ d(a, b) + d(b, c) für alle Tripel,
 * - Pfadlänge = Distanz, Pfad zusammenhängend, einfach, nur freigegebene Kanten, Einbahn
 *   nie entgegen der Richtung (Pfadprüfung direkt gegen die Verkehrswege),
 * - jede Graphkante liegt auf der Mittellinie ihres Wegs und folgt bei Einbahn dessen Richtung.
 *
 * Wegnutzung gemischt (Fahrweg, Mischverkehr, Gehweg); Gehwege sind für alle Fahrzeugarten gesperrt
 * (Hinweis H-1, Annahme A-20), auch wenn Fahrzeugarten eingetragen sind. Die Anbindung erfolgt an den
 * nächstgelegenen Weg unabhängig von dessen Nutzung (A-20).
 *
 * Lokal vertiefte Prüfung ohne Änderung der Suite, z. B.:
 *   ROUTING_NUM_RUNS=3000 ROUTING_SEED=1 npx vitest run tests/validation/routing-consistency.test.ts
 * (ab etwa 5000 Läufen zusätzlich --testTimeout=600000 angeben)
 */

const KINDS: readonly VehicleKind[] = ['tugger', 'forklift', 'agv'];
const half = (max: number) => fc.integer({ min: 0, max: 2 * max }).map((v) => v / 2);

const wayArb = fc
  .record({
    horizontal: fc.boolean(),
    // gehäufte Linienkoordinaten erzeugen häufiger Kreuzungen und kollineare Überlappungen
    a: fc.oneof(half(12), fc.constantFrom(2, 6, 10)),
    b: fc.oneof(half(12), fc.constantFrom(2, 6, 10)),
    len: fc.integer({ min: 1, max: 20 }).map((v) => v / 2),
    reversed: fc.boolean(),
    oneWay: fc.boolean(),
    width: fc.integer({ min: 1, max: 3 }),
    kinds: fc.subarray([...KINDS], { minLength: 0, maxLength: 3 }),
    usage: fc.oneof(
      { arbitrary: fc.constant('vehicle' as const), weight: 2 },
      { arbitrary: fc.constant('mixed' as const), weight: 1 },
      { arbitrary: fc.constant('pedestrian' as const), weight: 1 },
    ),
  })
  .map((r) => {
    const p = { x: r.a, y: r.b };
    const q = r.horizontal ? { x: r.a + r.len, y: r.b } : { x: r.a, y: r.b + r.len };
    return {
      from: r.reversed ? q : p,
      to: r.reversed ? p : q,
      widthM: r.width,
      usage: r.usage,
      direction: r.oneWay ? ('forward' as const) : ('both' as const),
      allowedVehicleKinds: r.kinds,
    };
  });

const objectArb = fc
  .record({
    x: fc.integer({ min: 0, max: 14 }),
    y: fc.integer({ min: 0, max: 14 }),
    w: fc.integer({ min: 1, max: 3 }),
    h: fc.integer({ min: 1, max: 3 }),
    rotation: fc.constantFrom(0 as const, 90 as const, 180 as const, 270 as const),
    fx: fc.double({ min: 0, max: 1, noNaN: true }),
    fy: fc.double({ min: 0, max: 1, noNaN: true }),
  })
  .map((r) => {
    // ungedrehte Abmessungen (W, H); lokale Lage im 0,5-m-Raster innerhalb des Objekts
    const quarter = r.rotation % 180 !== 0;
    const W = quarter ? r.h : r.w;
    const H = quarter ? r.w : r.h;
    return {
      rect: { x: r.x, y: r.y, w: r.w, h: r.h },
      rotation: r.rotation,
      local: { x: Math.round(r.fx * W * 2) / 2, y: Math.round(r.fy * H * 2) / 2 },
    };
  });

const layoutArb = fc
  .record({
    ways: fc.array(wayArb, { minLength: 1, maxLength: 14 }),
    objects: fc.array(objectArb, { minLength: 2, maxLength: 7 }),
  })
  .map(({ ways, objects }): Pick<Scenario, 'layout'> => ({
    layout: {
      widthM: 40,
      depthM: 40,
      obstacles: [],
      ways: ways.map((w, i): TrafficWay => ({ id: `W${String(i)}`, ...w })),
      objects: objects.map((o, i): LayoutObject => ({
        id: `O${String(i)}`,
        name: `O${String(i)}`,
        type: 'parking',
        rect: o.rect,
        rotation: o.rotation,
        accessPoints: [{ id: `AP${String(i)}`, local: o.local, role: 'both' }],
      })),
    },
  }));

const PARAMS = {
  numRuns: Number(process.env.ROUTING_NUM_RUNS ?? 150),
  seed: Number(process.env.ROUTING_SEED ?? 107_2026),
};

describe('Wegfindung: Konsistenz auf zufälligen Layouts', () => {
  it('Andienpunkt-Lage (Drehmatrix) und Anbindung (≤ halbe Wegbreite + 1 m) = Referenz', () => {
    // Abdeckung: Projektionspunkt auf ≥ 2 Mittellinien (Befund R-1) bzw. auf einem Gehweg (H-1)
    let multiWay = 0;
    let onPedestrian = 0;
    fc.assert(
      fc.property(layoutArb, (scn) => {
        const g = buildWayGraph(scn);
        const ref = refBindings(scn.layout);
        for (const obj of scn.layout.objects) {
          for (const ap of obj.accessPoints) {
            expect(accessPointPosition(obj, ap.local)).toEqual(
              refAccessPointPosition(obj, ap.local),
            );
          }
        }
        expect(g.accessPoints.size).toBe(ref.size);
        for (const [id, r] of ref) {
          const b = g.accessPoints.get(id);
          expect(b?.position).toEqual(r.position);
          if (r.point === undefined) {
            expect(b?.node).toBeUndefined();
            expect(b?.offsetM).toBeNaN();
          } else {
            expect(b?.node).toBeDefined();
            expect(g.nodes[b?.node ?? -1]?.pos).toEqual(r.point);
            expect(b?.offsetM).toBe(r.distance);
            const pt = r.point;
            const carriers = scn.layout.ways.filter((w) => onCentreline(pt, w));
            if (carriers.length >= 2) multiWay++;
            if (carriers.some((w) => w.usage === 'pedestrian')) onPedestrian++;
          }
        }
      }),
      PARAMS,
    );
    // Generator-Plausibilität (keine Toleranz): bei Seed 107 2026 und 150 Läufen 25 bzw. 90 Fälle
    expect(multiWay).toBeGreaterThanOrEqual(PARAMS.numRuns / 15);
    expect(onPedestrian).toBeGreaterThanOrEqual(PARAMS.numRuns / 5);
  });

  it('jede Graphkante liegt auf ihrem Weg; Einbahn nur in Wegrichtung; Länge = Knotenabstand', () => {
    fc.assert(
      fc.property(layoutArb, (scn) => {
        const g = buildWayGraph(scn);
        for (const e of g.edges) {
          const w = scn.layout.ways.find((x) => x.id === e.wayId);
          const p = g.nodes[e.from]?.pos;
          const q = g.nodes[e.to]?.pos;
          if (!w || !p || !q) throw new Error('Kante ohne Weg oder Knoten');
          expect(onCentreline(p, w) && onCentreline(q, w)).toBe(true);
          expect(e.allowed).toEqual(w.usage === 'pedestrian' ? [] : w.allowedVehicleKinds);
          for (const kind of KINDS) expect(e.allowed.includes(kind)).toBe(refPassable(w, kind));
          const span = w.from.y === w.to.y ? q.x - p.x : q.y - p.y;
          expect(e.lengthM).toBe(Math.abs(span));
          expect(e.lengthM).toBeGreaterThan(0);
          if (w.direction === 'forward') {
            const dir = w.from.y === w.to.y ? w.to.x - w.from.x : w.to.y - w.from.y;
            expect(Math.sign(span)).toBe(Math.sign(dir));
          }
        }
      }),
      PARAMS,
    );
  });

  it('Distanzen = Rasterreferenz; Dreiecksungleichung; Pfade konsistent und zulässig', () => {
    let checkedPairs = 0;
    let reachablePairs = 0;
    fc.assert(
      fc.property(layoutArb, (scn) => {
        const g = buildWayGraph(scn);
        const ref = refBindings(scn.layout);
        const bound = [...ref].filter(([, r]) => r.point !== undefined);
        for (const kind of KINDS) {
          const rt = new RouteTable(g, kind);
          const d = new Map<string, number>();
          for (const [a, ra] of bound) {
            const lattice = refLatticeDistances(scn.layout, kind, ra.point ?? ra.position);
            for (const [b, rb] of bound) {
              const expected = a === b ? 0 : refDistance(lattice, rb.point ?? rb.position);
              const actual = rt.distance(a, b);
              d.set(`${a}|${b}`, actual);
              if (Number.isFinite(expected)) {
                expect(relErr(actual, expected)).toBeLessThanOrEqual(ROUTING_TOL);
                reachablePairs++;
              } else {
                expect(actual).toBe(Number.POSITIVE_INFINITY);
              }
              checkedPairs++;
              const path = rt.path(a, b);
              if (!Number.isFinite(actual)) {
                expect(path).toBeUndefined();
                continue;
              }
              expect(path).toBeDefined();
              const issues = checkPath(
                scn.layout,
                g,
                kind,
                path ?? [],
                g.accessPoints.get(a)?.node ?? -1,
                g.accessPoints.get(b)?.node ?? -1,
                actual,
              );
              expect(issues).toEqual([]);
            }
          }
          for (const [a] of bound)
            for (const [b] of bound)
              for (const [c] of bound) {
                const ac = d.get(`${a}|${c}`) ?? Number.NaN;
                const abc = (d.get(`${a}|${b}`) ?? Number.NaN) + (d.get(`${b}|${c}`) ?? Number.NaN);
                expect(ac).toBeLessThanOrEqual(abc);
              }
        }
      }),
      PARAMS,
    );
    // Der Generator muss nennenswert viele erreichbare, nicht triviale Paare erzeugen.
    expect(checkedPairs).toBeGreaterThan(1000);
    expect(reachablePairs).toBeGreaterThan(300);
  });
});
