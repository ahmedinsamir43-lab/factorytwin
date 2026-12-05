import { describe, expect, it } from 'vitest';
import { buildWayGraph, type VehicleKind } from '../../src/domain/layout/way-graph';
import type { TrafficWay } from '../../src/domain/schema/scenario';
import { RouteTable } from '../../src/sim/routing/shortest-path';
import { apObject, checkPath, emptyLayout, loadDemo, way } from './support/routing-reference';

/**
 * Hinweis H-1 / Annahme A-20 (US-107): Gehwege (`usage` 'pedestrian') sind für alle Fahrzeugarten
 * unpassierbar, auch wenn `allowedVehicleKinds` Fahrzeugarten enthält. Mischverkehrswege ('mixed')
 * und Fahrwege ('vehicle') richten sich nach der Freigabeliste. Ein Andienpunkt wird an den
 * nächstgelegenen Weg angebunden, unabhängig von dessen Nutzung.
 */

const KINDS: readonly VehicleKind[] = ['tugger', 'forklift', 'agv'];
const ALL: VehicleKind[] = [...KINDS];
const INF = Number.POSITIVE_INFINITY;

describe('Gehwege sind für alle Fahrzeugarten unpassierbar', () => {
  /**
   * Gerader Weg x 10–30 bei y = 10, 3 m breit, alle Fahrzeugarten eingetragen.
   * AP-A bei (12 | 11,5), AP-B bei (27 | 11,5) ⇒ Handrechnung d = 27 − 12 = 15 m, sofern befahrbar.
   */
  it.each([
    ['pedestrian', INF],
    ['mixed', 15],
    ['vehicle', 15],
  ] as const)('Nutzung %s: Distanz je Fahrzeugart = %s', (usage, expected) => {
    for (const direction of ['both', 'forward'] as const) {
      const layout = emptyLayout(
        [
          {
            ...way(
              'G',
              { x: 10, y: 10 },
              { x: 30, y: 10 },
              { direction, allowedVehicleKinds: ALL },
            ),
            usage,
          },
        ],
        [apObject('AP-A', { x: 12, y: 11.5 }), apObject('AP-B', { x: 27, y: 11.5 })],
      );
      const g = buildWayGraph(layout);
      // Anbindung erfolgt unabhängig von der Nutzung (A-20)
      expect(g.accessPoints.get('AP-A')?.node).toBeDefined();
      expect(g.accessPoints.get('AP-B')?.node).toBeDefined();
      expect(g.edges.length).toBeGreaterThan(0);
      for (const e of g.edges) expect(e.allowed).toEqual(usage === 'pedestrian' ? [] : ALL);
      for (const kind of KINDS) {
        const rt = new RouteTable(g, kind);
        expect(rt.distance('AP-A', 'AP-B')).toBe(expected);
        expect(rt.distance('AP-B', 'AP-A')).toBe(
          direction === 'both' || usage === 'pedestrian' ? expected : INF,
        );
        if (expected === INF) expect(rt.path('AP-A', 'AP-B')).toBeUndefined();
        else expect(rt.path('AP-A', 'AP-B')).toHaveLength(1);
        // Am selben Andienpunkt ist kein Fahrweg nötig
        expect(rt.distance('AP-A', 'AP-A')).toBe(0);
      }
    }
  });

  /**
   * Beidseitiges Rechteck 20 × 10 m (Fahrwege, alle Fahrzeugarten) mit Querverbindung x = 20 als
   * Gehweg, der alle Fahrzeugarten einträgt. AP-N (20 | 8,5), AP-S (20 | 21,5).
   * Handrechnung: über den Gehweg 10 m (verboten), Umweg 10 + 10 + 10 = 30 m für jede Fahrzeugart.
   */
  it('Abkürzung über einen Gehweg wird von keiner Fahrzeugart genutzt', () => {
    const ways: TrafficWay[] = [
      way('N', { x: 10, y: 10 }, { x: 30, y: 10 }),
      way('E', { x: 30, y: 10 }, { x: 30, y: 20 }),
      way('S', { x: 30, y: 20 }, { x: 10, y: 20 }),
      way('W', { x: 10, y: 20 }, { x: 10, y: 10 }),
      { ...way('X', { x: 20, y: 10 }, { x: 20, y: 20 }, { widthM: 1 }), usage: 'pedestrian' },
    ];
    const layout = emptyLayout(ways, [
      apObject('AP-N', { x: 20, y: 8.5 }),
      apObject('AP-S', { x: 20, y: 21.5 }),
    ]);
    const g = buildWayGraph(layout);
    for (const kind of KINDS) {
      const rt = new RouteTable(g, kind);
      expect(rt.distance('AP-N', 'AP-S')).toBe(30);
      expect(rt.distance('AP-S', 'AP-N')).toBe(30);
      const path = rt.path('AP-N', 'AP-S') ?? [];
      expect(path.some((ei) => g.edges[ei]?.wayId === 'X')).toBe(false);
      expect(
        checkPath(
          layout.layout,
          g,
          kind,
          path,
          g.accessPoints.get('AP-N')?.node ?? -1,
          g.accessPoints.get('AP-S')?.node ?? -1,
          30,
        ),
      ).toEqual([]);
    }
    // Gegenprobe: dieselbe Querverbindung als Mischverkehrsweg wird genutzt (10 m)
    const mixed = buildWayGraph(
      emptyLayout(
        ways.map((w) => (w.id === 'X' ? { ...w, usage: 'mixed' as const } : w)),
        layout.layout.objects,
      ),
    );
    for (const kind of KINDS) expect(new RouteTable(mixed, kind).distance('AP-N', 'AP-S')).toBe(10);
  });

  /**
   * Gehweg kreuzt einen Fahrweg: Der Kreuzungsknoten entsteht, die Fahrt auf dem Fahrweg bleibt
   * unverändert (AP-A (5 | 11,5) → AP-B (25 | 11,5): 20 m), ein Abbiegen auf den Gehweg ist nicht
   * möglich (AP-G am Gehwegende (15 | 25) für alle Fahrzeugarten unerreichbar).
   */
  it('Kreuzung Fahrweg/Gehweg: Durchfahrt unverändert, Abbiegen auf den Gehweg gesperrt', () => {
    const layout = emptyLayout(
      [
        way('F', { x: 0, y: 10 }, { x: 30, y: 10 }),
        { ...way('G', { x: 15, y: 0 }, { x: 15, y: 25 }, { widthM: 1 }), usage: 'pedestrian' },
      ],
      [
        apObject('AP-A', { x: 5, y: 11.5 }),
        apObject('AP-B', { x: 25, y: 11.5 }),
        apObject('AP-G', { x: 15.5, y: 25 }),
      ],
    );
    const g = buildWayGraph(layout);
    expect(g.nodes.some((n) => n.pos.x === 15 && n.pos.y === 10)).toBe(true);
    for (const kind of KINDS) {
      const rt = new RouteTable(g, kind);
      expect(rt.distance('AP-A', 'AP-B')).toBe(20);
      expect(rt.distance('AP-A', 'AP-G')).toBe(INF);
      expect(rt.distance('AP-G', 'AP-B')).toBe(INF);
    }
  });
});

describe('Anbindung an den nächstgelegenen Weg unabhängig von der Nutzung (A-20)', () => {
  /**
   * Fahrweg F bei y = 10, paralleler Gehweg G bei y = 13 (1 m breit), beide x 0–30.
   * AP-Z bei (15 | 12): Abstand zu G 1 m, zu F 2 m ⇒ Anbindung an G (dokumentierte Folge von A-20:
   * für Fahrzeuge unerreichbar, Meldung durch die Regelprüfung US-207). AP-F bei (5 | 8,5) an F.
   */
  it('liegt ein Gehweg näher als der Fahrweg, ist der Andienpunkt für Fahrzeuge unerreichbar', () => {
    const layout = emptyLayout(
      [
        way('F', { x: 0, y: 10 }, { x: 30, y: 10 }),
        { ...way('G', { x: 0, y: 13 }, { x: 30, y: 13 }, { widthM: 1 }), usage: 'pedestrian' },
      ],
      [apObject('AP-Z', { x: 15, y: 12 }), apObject('AP-F', { x: 5, y: 8.5 })],
    );
    const g = buildWayGraph(layout);
    const z = g.accessPoints.get('AP-Z');
    expect(g.nodes[z?.node ?? -1]?.pos).toEqual({ x: 15, y: 13 });
    expect(z?.offsetM).toBe(1);
    for (const kind of KINDS) {
      const rt = new RouteTable(g, kind);
      expect(rt.distance('AP-F', 'AP-Z')).toBe(INF);
      expect(rt.distance('AP-Z', 'AP-F')).toBe(INF);
    }
  });

  /**
   * Zusammenspiel R-1/H-1: Gehweg G (zuerst angelegt, gewinnt den Gleichstand) und Fahrweg F liegen
   * kollinear übereinander (y = 10; G x 10–20, F x 0–30). AP-1 bei (15 | 11,5) hat zu beiden 1,5 m
   * Abstand und wird an G angebunden; der Projektionspunkt (15 | 10) liegt auch auf F und muss dort
   * Knoten sein. AP-2 bei (2 | 11,5) an F. Handrechnung: d(AP-2, AP-1) = d(AP-1, AP-2) = 13 m.
   */
  it('Projektionspunkt auf einem Gehweg, der kollinear auf einem Fahrweg liegt, ist erreichbar', () => {
    const layout = emptyLayout(
      [
        { ...way('G', { x: 10, y: 10 }, { x: 20, y: 10 }), usage: 'pedestrian' },
        way('F', { x: 0, y: 10 }, { x: 30, y: 10 }),
      ],
      [apObject('AP-1', { x: 15, y: 11.5 }), apObject('AP-2', { x: 2, y: 11.5 })],
    );
    const g = buildWayGraph(layout);
    expect(g.nodes[g.accessPoints.get('AP-1')?.node ?? -1]?.pos).toEqual({ x: 15, y: 10 });
    for (const kind of KINDS) {
      const rt = new RouteTable(g, kind);
      expect(rt.distance('AP-2', 'AP-1')).toBe(13);
      expect(rt.distance('AP-1', 'AP-2')).toBe(13);
      const path = rt.path('AP-2', 'AP-1') ?? [];
      expect(path.every((ei) => g.edges[ei]?.wayId === 'F')).toBe(true);
    }
  });
});

describe('Demo-Szenario', () => {
  it('enthält in v0 keine Gehwege; alle Wege sind Fahrwege nur für den Routenzug', () => {
    const demo = loadDemo();
    expect(demo.layout.ways.map((w) => [w.id, w.usage, w.allowedVehicleKinds])).toEqual([
      ['W-N', 'vehicle', ['tugger']],
      ['W-E', 'vehicle', ['tugger']],
      ['W-S', 'vehicle', ['tugger']],
      ['W-W', 'vehicle', ['tugger']],
    ]);
  });
});
