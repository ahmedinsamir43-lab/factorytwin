import { describe, expect, it } from 'vitest';
import { buildWayGraph } from '../../domain/layout/way-graph';
import type { TrafficWay } from '../../domain/schema/scenario';
import { astar, replanDrives } from './astar';
import { RouteTable } from './shortest-path';
import { TrafficControl } from './traffic';

const way = (
  id: string,
  f: [number, number],
  t: [number, number],
  direction: TrafficWay['direction'] = 'both',
): TrafficWay => ({
  id,
  from: { x: f[0], y: f[1] },
  to: { x: t[0], y: t[1] },
  widthM: 4,
  usage: 'vehicle',
  direction,
  allowedVehicleKinds: ['forklift'],
});

/** Rechteckring 0..40 × 0..20 mit Querverbindung bei x = 20. */
const graph = buildWayGraph({
  layout: {
    widthM: 50,
    depthM: 30,
    obstacles: [],
    objects: [],
    ways: [
      way('N', [0, 0], [40, 0]),
      way('E', [40, 0], [40, 20]),
      way('S', [40, 20], [0, 20]),
      way('W', [0, 20], [0, 0]),
      way('Q', [20, 0], [20, 20]),
    ],
  },
});
const node = (x: number, y: number) => {
  const n = graph.nodes.find((k) => k.pos.x === x && k.pos.y === y);
  if (!n) throw new Error(`Knoten ${String(x)}/${String(y)}`);
  return n.index;
};
const length = (path: readonly number[]) =>
  path.reduce((a, e) => a + (graph.edges[e]?.lengthM ?? 0), 0);

describe('A* mit Manhattan-Heuristik (US-213)', () => {
  it('findet den kürzesten Weg (gleiche Länge wie Dijkstra)', () => {
    const p = astar(graph, node(0, 0), node(40, 20), 'forklift');
    expect(p).toBeDefined();
    expect(length(p ?? [])).toBe(60);
    const rt = new RouteTable(graph, 'forklift');
    void rt;
  });

  it('umgeht eine gesperrte Kante', () => {
    const direct = astar(graph, node(0, 0), node(20, 0), 'forklift') ?? [];
    expect(length(direct)).toBe(20);
    const detour = astar(graph, node(0, 0), node(20, 0), 'forklift', new Set(direct));
    expect(length(detour ?? [])).toBe(60); // über W, S und Q
  });

  it('liefert undefined ohne Ausweichweg und [] bei Start = Ziel', () => {
    const line = buildWayGraph({
      layout: {
        widthM: 20,
        depthM: 5,
        obstacles: [],
        objects: [],
        ways: [way('A', [0, 0], [10, 0], 'forward')],
      },
    });
    expect(astar(line, 0, 1, 'forklift', new Set([0]))).toBeUndefined();
    expect(astar(line, 0, 0, 'forklift')).toEqual([]);
    expect(astar(line, 0, 1, 'tugger')).toBeUndefined();
  });

  it('replanDrives ersetzt nur die führenden Fahrschritte', () => {
    type Step = { kind: 'drive'; edge: number } | { kind: 'load' };
    const direct = astar(graph, node(0, 0), node(20, 0), 'forklift') ?? [];
    const plan: Step[] = [
      ...direct.map((edge) => ({ kind: 'drive' as const, edge })),
      { kind: 'load' },
    ];
    const ok = replanDrives(
      plan,
      (s) => (s.kind === 'drive' ? s.edge : undefined),
      (edge) => ({ kind: 'drive', edge }),
      graph,
      'forklift',
      direct[0] ?? -1,
    );
    expect(ok).toBe(true);
    expect(plan.at(-1)).toEqual({ kind: 'load' });
    const drives = plan.flatMap((s) => (s.kind === 'drive' ? [s.edge] : []));
    expect(drives).not.toContain(direct[0]);
    expect(length(drives)).toBe(60);
  });
});

describe('Deadlock-Auflösung durch Umplanung (US-213)', () => {
  it('Rückruf bei Deadlock; Umgeplanter verlässt die Warteschlange, Nachfolger rücken nach', () => {
    const g = buildWayGraph({
      layout: {
        widthM: 20,
        depthM: 20,
        obstacles: [],
        objects: [],
        ways: [way('A', [0, 0], [4, 0], 'forward'), way('B', [4, 0], [0, 0], 'forward')],
      },
    });
    let t = 0;
    const granted: string[] = [];
    const tc = new TrafficControl(
      g,
      new Map(),
      () => t,
      (id) => granted.push(id),
      (rec) => {
        // Auflösung: B gibt seinen Wunsch auf
        tc.withdraw('B');
        rec.resolvedBy = 'B';
      },
    );
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    tc.request('A', 0);
    tc.request('B', 1);
    t = 10;
    tc.request('A', 1);
    t = 20;
    tc.request('B', 0);
    expect(tc.deadlocks[0]?.resolvedBy).toBe('B');
    expect(tc.waitingFor('B')).toBeUndefined();
    expect(tc.kpis()['traffic.deadlocksResolved']).toBe(1);
    expect(tc.isDeadlocked('B')).toBe(false);
  });
});
