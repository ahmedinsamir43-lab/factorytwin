import { describe, expect, it } from 'vitest';
import { ACCESS_POINT_REACH_M, buildWayGraph } from '../../src/domain/layout/way-graph';
import { RouteTable } from '../../src/sim/routing/shortest-path';
import { apObject, checkPath, emptyLayout, loadDemo, way } from './support/routing-reference';

/**
 * Robustheit der Wegfindung (US-107):
 * - nicht angebundene Andienpunkte werden erkannt (Knoten `undefined`, Abfrage wirft),
 * - Reichweitengrenze halbe Wegbreite + 1 m (einschließlich),
 * - nicht freigegebene Fahrzeugart ⇒ unerreichbar (Distanz ∞, kein Pfad),
 * - Freigabe je Weg erzwingt Umwege, Einbahn-Sackgassen und getrennte Netze ⇒ unerreichbar.
 */

describe('Nicht angebundene Andienpunkte', () => {
  it('Reichweite: Abstand = halbe Wegbreite + 1 m wird angebunden, +0,5 m nicht', () => {
    expect(ACCESS_POINT_REACH_M).toBe(1);
    for (const widthM of [1, 2, 3]) {
      const reach = widthM / 2 + 1;
      const layout = emptyLayout(
        [way('W', { x: 10, y: 10 }, { x: 30, y: 10 }, { widthM })],
        [
          apObject('AP-GRENZE', { x: 15, y: 10 + reach }),
          apObject('AP-AUSSEN', { x: 20, y: 10 + reach + 0.5 }),
          // hinter dem Wegende: Abstand zum Endpunkt √(1² + 1²) ≈ 1,41 m
          apObject('AP-ENDE', { x: 31, y: 11 }),
        ],
      );
      const g = buildWayGraph(layout);
      const grenze = g.accessPoints.get('AP-GRENZE');
      expect(grenze?.node).toBeDefined();
      expect(grenze?.offsetM).toBe(reach);
      const aussen = g.accessPoints.get('AP-AUSSEN');
      expect(aussen?.node).toBeUndefined();
      expect(aussen?.offsetM).toBeNaN();
      const ende = g.accessPoints.get('AP-ENDE');
      expect(ende?.node).toBeDefined();
      expect(g.nodes[ende?.node ?? -1]?.pos).toEqual({ x: 30, y: 10 });
      expect(ende?.offsetM).toBeCloseTo(Math.SQRT2, 12);

      const rt = new RouteTable(g, 'tugger');
      expect(rt.distance('AP-GRENZE', 'AP-ENDE')).toBe(15);
      expect(() => rt.distance('AP-GRENZE', 'AP-AUSSEN')).toThrow(
        /AP-AUSSEN.*nicht an das Wegenetz/,
      );
      expect(() => rt.path('AP-AUSSEN', 'AP-GRENZE')).toThrow(/AP-AUSSEN.*nicht an das Wegenetz/);
    }
  });

  it('Layout ohne Verkehrswege: alle Andienpunkte als nicht angebunden erkannt', () => {
    const g = buildWayGraph(
      emptyLayout([], [apObject('AP-1', { x: 1, y: 1 }), apObject('AP-2', { x: 5, y: 5 })]),
    );
    expect(g.nodes).toHaveLength(0);
    expect([...g.accessPoints.values()].every((b) => b.node === undefined)).toBe(true);
    expect(() => new RouteTable(g, 'tugger').distance('AP-1', 'AP-2')).toThrow(
      /nicht an das Wegenetz/,
    );
  });

  it('unbekannte Andienpunkt-ID führt zu einer klaren Fehlermeldung', () => {
    const demo = loadDemo();
    const rt = new RouteTable(buildWayGraph(demo), 'tugger');
    expect(() => rt.distance('AP-SM-1', 'AP-GIBT-ES-NICHT')).toThrow(
      /AP-GIBT-ES-NICHT.*nicht an das Wegenetz/,
    );
  });
});

describe('Fahrzeugartfreigabe', () => {
  it('Demo: Rundkurs nur für Routenzug ⇒ Stapler und FTS erreichen keinen anderen Andienpunkt', () => {
    const demo = loadDemo();
    const g = buildWayGraph(demo);
    const ids = [...g.accessPoints.keys()];
    for (const kind of ['forklift', 'agv'] as const) {
      const rt = new RouteTable(g, kind);
      for (const a of ids) {
        for (const b of ids) {
          if (a === b) {
            // Kein Fahrweg nötig: Distanz 0, leerer Pfad
            expect(rt.distance(a, b)).toBe(0);
            expect(rt.path(a, b)).toEqual([]);
          } else {
            expect(rt.distance(a, b)).toBe(Number.POSITIVE_INFINITY);
            expect(rt.path(a, b)).toBeUndefined();
          }
        }
      }
    }
  });

  it('Abkürzung nur für Stapler freigegeben ⇒ Routenzug fährt den Umweg', () => {
    // beidseitiges Rechteck 20 × 10 m, Querverbindung in der Mitte nur für Stapler
    const both = ['tugger', 'forklift'] as const;
    const layout = emptyLayout(
      [
        way('N', { x: 10, y: 10 }, { x: 30, y: 10 }, { allowedVehicleKinds: [...both] }),
        way('E', { x: 30, y: 10 }, { x: 30, y: 20 }, { allowedVehicleKinds: [...both] }),
        way('S', { x: 30, y: 20 }, { x: 10, y: 20 }, { allowedVehicleKinds: [...both] }),
        way('W', { x: 10, y: 20 }, { x: 10, y: 10 }, { allowedVehicleKinds: [...both] }),
        way('X', { x: 20, y: 10 }, { x: 20, y: 20 }, { allowedVehicleKinds: ['forklift'] }),
      ],
      // Andienpunkte mittig auf N und S, 1,5 m außerhalb
      [apObject('AP-N', { x: 20, y: 8.5 }), apObject('AP-S', { x: 20, y: 21.5 })],
    );
    const g = buildWayGraph(layout);
    const tugger = new RouteTable(g, 'tugger');
    const forklift = new RouteTable(g, 'forklift');
    expect(forklift.distance('AP-N', 'AP-S')).toBe(10);
    expect(tugger.distance('AP-N', 'AP-S')).toBe(10 + 10 + 10);
    expect(new RouteTable(g, 'agv').distance('AP-N', 'AP-S')).toBe(Number.POSITIVE_INFINITY);
    const path = tugger.path('AP-N', 'AP-S') ?? [];
    expect(path.some((ei) => g.edges[ei]?.wayId === 'X')).toBe(false);
    expect(
      checkPath(
        layout.layout,
        g,
        'tugger',
        path,
        g.accessPoints.get('AP-N')?.node ?? -1,
        g.accessPoints.get('AP-S')?.node ?? -1,
        30,
      ),
    ).toEqual([]);
  });
});

describe('Unerreichbarkeit durch Topologie', () => {
  it('Einbahn-Sackgasse: hinein erreichbar, zurück nicht', () => {
    const layout = emptyLayout(
      [way('E', { x: 10, y: 10 }, { x: 25, y: 10 }, { direction: 'forward' })],
      [apObject('AP-A', { x: 12, y: 11.5 }), apObject('AP-B', { x: 22, y: 11.5 })],
    );
    const rt = new RouteTable(buildWayGraph(layout), 'tugger');
    expect(rt.distance('AP-A', 'AP-B')).toBe(10);
    expect(rt.distance('AP-B', 'AP-A')).toBe(Number.POSITIVE_INFINITY);
    expect(rt.path('AP-B', 'AP-A')).toBeUndefined();
  });

  it('zwei getrennte Wegenetze ⇒ unerreichbar in beide Richtungen', () => {
    const layout = emptyLayout(
      [way('A', { x: 0, y: 5 }, { x: 10, y: 5 }), way('B', { x: 20, y: 5 }, { x: 30, y: 5 })],
      [apObject('AP-A', { x: 5, y: 6.5 }), apObject('AP-B', { x: 25, y: 6.5 })],
    );
    const rt = new RouteTable(buildWayGraph(layout), 'tugger');
    expect(rt.distance('AP-A', 'AP-B')).toBe(Number.POSITIVE_INFINITY);
    expect(rt.distance('AP-B', 'AP-A')).toBe(Number.POSITIVE_INFINITY);
  });
});
