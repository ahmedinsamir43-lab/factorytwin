import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Scenario, TrafficWay } from '../schema/scenario';
import { buildWayGraph } from './way-graph';

const demo = JSON.parse(
  readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
) as Scenario;

const way = (
  id: string,
  from: [number, number],
  to: [number, number],
  direction: 'both' | 'forward' = 'both',
): TrafficWay => ({
  id,
  from: { x: from[0], y: from[1] },
  to: { x: to[0], y: to[1] },
  widthM: 3,
  usage: 'vehicle',
  direction,
  allowedVehicleKinds: ['tugger', 'forklift'],
});

describe('Wegegraph', () => {
  it('Demo: Einbahn-Rundkurs mit 140 m Länge, alle Andienpunkte angebunden', () => {
    const g = buildWayGraph(demo);
    const tugger = g.edges.filter((e) => e.allowed.includes('tugger'));
    const total = tugger.reduce((a, e) => a + e.lengthM, 0);
    expect(total).toBe(140);
    // Einbahn: genau eine Kante je Teilsegment
    expect(new Set(tugger.map((e) => `${String(e.from)}-${String(e.to)}`)).size).toBe(
      tugger.length,
    );
    for (const ap of g.accessPoints.values()) {
      expect(ap.node).toBeDefined();
      // Rundkurs 3 m breit (Abstand 1,5 m), Staplerring 4 m breit (Abstand 2 m)
      expect([1.5, 2]).toContain(ap.offsetM);
    }
  });

  it('Kreuzung zweier beidseitiger Wege wird zum gemeinsamen Knoten', () => {
    const g = buildWayGraph({
      layout: {
        widthM: 20,
        depthM: 20,
        objects: [],
        obstacles: [],
        ways: [way('A', [0, 5], [10, 5]), way('B', [5, 0], [5, 10])],
      },
    });
    expect(g.nodes).toHaveLength(5);
    expect(g.edges).toHaveLength(8);
    const center = g.nodes.find((n) => n.pos.x === 5 && n.pos.y === 5);
    expect(center).toBeDefined();
    expect(g.outgoing[center?.index ?? -1]).toHaveLength(4);
  });

  it('T-Stoß und Andienpunkt außer Reichweite', () => {
    const g = buildWayGraph({
      layout: {
        widthM: 30,
        depthM: 30,
        obstacles: [],
        ways: [way('A', [0, 5], [10, 5]), way('B', [5, 5], [5, 15], 'forward')],
        objects: [
          {
            id: 'O1',
            name: 'fern',
            type: 'parking',
            rotation: 0,
            rect: { x: 20, y: 20, w: 2, h: 2 },
            accessPoints: [{ id: 'AP-fern', local: { x: 1, y: 0 }, role: 'both' }],
          },
        ],
      },
    });
    expect(g.nodes.some((n) => n.pos.x === 5 && n.pos.y === 5)).toBe(true);
    expect(g.edges.filter((e) => e.wayId === 'B')).toHaveLength(1);
    expect(g.accessPoints.get('AP-fern')?.node).toBeUndefined();
  });
});

describe('Gehwege', () => {
  it('sind für Fahrzeuge gesperrt, auch wenn Fahrzeugarten eingetragen sind', () => {
    const g = buildWayGraph({
      layout: {
        widthM: 20,
        depthM: 20,
        objects: [],
        obstacles: [],
        ways: [{ ...way('G', [0, 5], [10, 5]), usage: 'pedestrian' }],
      },
    });
    expect(g.edges.every((e) => e.allowed.length === 0)).toBe(true);
  });
});
