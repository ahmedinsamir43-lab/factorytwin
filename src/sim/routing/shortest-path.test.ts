import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWayGraph } from '../../domain/layout/way-graph';
import type { Scenario } from '../../domain/schema/scenario';
import { RouteTable, dijkstra, pathTo } from './shortest-path';

const demo = JSON.parse(
  readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
) as Scenario;
const graph = buildWayGraph(demo);

describe('Kürzeste Wege (Dijkstra)', () => {
  const rt = new RouteTable(graph, 'tugger');

  it('Demo: Distanzen auf dem Einbahn-Rundkurs (Handrechnung)', () => {
    // Supermarkt (30 | 23,5) → Osten bis 70, Süden bis 33,5, Westen bis 53
    expect(rt.distance('AP-SM-1', 'AP-LR-060')).toBe(40 + 10 + 17);
    expect(rt.distance('AP-LR-060', 'AP-LR-050')).toBe(6);
    // Gegen die Fahrtrichtung muss der Rundkurs fast vollständig umfahren werden
    expect(rt.distance('AP-LR-050', 'AP-LR-060')).toBe(140 - 6);
    expect(rt.distance('AP-LR-010', 'AP-SM-1')).toBe(13 + 10 + 20);
    expect(rt.distance('AP-SM-1', 'AP-SM-1')).toBe(0);
  });

  it('Pfad ist eine zusammenhängende Kantenfolge mit der kürzesten Länge', () => {
    const p = rt.path('AP-SM-1', 'AP-LR-010') ?? [];
    let len = 0;
    for (let i = 0; i < p.length; i++) {
      const e = graph.edges[p[i] ?? -1];
      const next = graph.edges[p[i + 1] ?? -1];
      if (!e) throw new Error('Kante fehlt');
      len += e.lengthM;
      if (next) expect(next.from).toBe(e.to);
    }
    expect(len).toBe(rt.distance('AP-SM-1', 'AP-LR-010'));
    expect(rt.path('AP-SM-1', 'AP-SM-1')).toEqual([]);
  });

  it('nicht freigegebene Fahrzeugart findet keinen Weg', () => {
    const forklift = new RouteTable(graph, 'forklift');
    expect(forklift.distance('AP-SM-1', 'AP-LR-060')).toBe(Number.POSITIVE_INFINITY);
    expect(forklift.path('AP-SM-1', 'AP-LR-060')).toBeUndefined();
    const tree = dijkstra(graph, 0, 'forklift');
    expect(pathTo(graph, tree, 1)).toBeUndefined();
  });

  it('nicht angebundene Andienpunkte führen zu einer klaren Fehlermeldung', () => {
    expect(() => rt.distance('AP-UNBEKANNT', 'AP-SM-1')).toThrow(/nicht an das Wegenetz/);
  });
});

describe('Dijkstra gegen Bellman-Ford (Property-Test)', () => {
  it('liefert auf zufälligen Rasternetzen dieselben Distanzen', async () => {
    const fc = (await import('fast-check')).default;
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.boolean(),
            fc.integer({ min: 0, max: 5 }),
            fc.integer({ min: 0, max: 5 }),
            fc.integer({ min: 1, max: 5 }),
            fc.boolean(),
          ),
          {
            minLength: 1,
            maxLength: 25,
          },
        ),
        (specs) => {
          const ways = specs.map(([horizontal, a, b, len, oneWay], i) => ({
            id: `W${String(i)}`,
            from: { x: horizontal ? a : a * 2, y: horizontal ? b * 2 : b },
            to: horizontal ? { x: a + len, y: b * 2 } : { x: a * 2, y: b + len },
            widthM: 1,
            usage: 'vehicle' as const,
            direction: oneWay ? ('forward' as const) : ('both' as const),
            allowedVehicleKinds: ['agv' as const],
          }));
          const g = buildWayGraph({
            layout: { widthM: 20, depthM: 20, objects: [], obstacles: [], ways },
          });
          const n = g.nodes.length;
          for (let s = 0; s < n; s++) {
            const ref = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
            ref[s] = 0;
            for (let k = 0; k < n; k++) {
              for (const e of g.edges) {
                const via = (ref[e.from] ?? Number.POSITIVE_INFINITY) + e.lengthM;
                if (via < (ref[e.to] ?? Number.POSITIVE_INFINITY)) ref[e.to] = via;
              }
            }
            const tree = dijkstra(g, s, 'agv');
            expect(Array.from(tree.dist)).toEqual(ref);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
